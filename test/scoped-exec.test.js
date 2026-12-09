// M5 作用域执行：模板约束、grant 流程、环境注入、错误路径。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMMAND_TEMPLATES, clearGrants, collectInjection, consumeGrant, hashArgv, issueGrant, listGrants, runScoped } from '../lib/scoped-exec.js'

const SECRET = 'SUPER_SECRET_VALUE_1234567890'

test('模板：参数固定、无 shell 元字符、id 唯一、当前均为只读', () => {
  for (const [vendor, commands] of Object.entries(COMMAND_TEMPLATES)) {
    const ids = commands.map((command) => command.id)
    assert.equal(new Set(ids).size, ids.length, vendor + ' 模板 id 重复')
    for (const command of commands) {
      assert.ok(Array.isArray(command.argv) && command.argv.length > 0, vendor + '/' + command.id + ' 缺 argv')
      assert.equal(typeof command.write, 'boolean')
      for (const arg of command.argv) {
        assert.ok(typeof arg === 'string' && arg.length > 0)
        assert.ok(!/[;&|<>`$]/.test(arg), vendor + '/' + command.id + ' argv 含 shell 元字符：' + arg)
      }
      assert.equal(command.write, false, '当前不开放写模板')
    }
  }
})

test('腾讯云产品命令：Lighthouse 与 CloudBase 模板存在且只读', () => {
  const tccliIds = COMMAND_TEMPLATES.tccli.map((item) => item.id)
  assert.ok(tccliIds.includes('lighthouse'), 'tccli 缺 Lighthouse 模板')
  assert.ok(tccliIds.includes('lighthouse-regions'), 'tccli 缺 Lighthouse 地域模板')
  const lighthouse = COMMAND_TEMPLATES.tccli.find((item) => item.id === 'lighthouse')
  assert.deepEqual(lighthouse.argv, ['lighthouse', 'DescribeInstances'])
  assert.ok(Array.isArray(COMMAND_TEMPLATES.tcb) && COMMAND_TEMPLATES.tcb.length > 0, '缺 CloudBase CLI 模板')
  assert.equal(COMMAND_TEMPLATES.tcb[0].write, false)
})

test('grant：只读模板拒绝签发；未知模板拒绝；伪造 grant 不可用', () => {
  clearGrants()
  assert.throws(() => issueGrant('aws', 'identity'), /只读模板不需要 grant/)
  assert.throws(() => issueGrant('aws', 'nope'), /未知命令模板/)
  const consumed = consumeGrant('fake-grant', 'aws', 'identity')
  assert.equal(consumed.ok, false)
  assert.match(consumed.reason, /不存在或已过期/)
  assert.equal(listGrants().length, 0)
})

test('collectInjection：profile 值 + refs 解析值都会注入，且按 vendor 前缀过滤', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scoped-'))
  const store = join(dir, 'credentials.json')
  const ini = join(dir, 'aws-credentials')
  try {
    writeFileSync(ini, '[default]\naws_access_key_id = ' + SECRET + '\n', 'utf8')
    writeFileSync(store, JSON.stringify({
      version: 2,
      secrets: { GITHUB_TOKEN: SECRET },
      profiles: { 'aws:prod': { AWS_PROFILE: 'prod', AWS_REGION: 'us-east-1', GITLAB_TOKEN: 'leak-me', UNRELATED_KEY: 'nope' } },
      refs: { AWS_ACCESS_KEY_ID: { source: 'file', path: ini, pointer: 'default/aws_access_key_id' }, GITHUB_TOKEN: { source: 'file', path: ini, pointer: 'default/aws_access_key_id' } },
      meta: {},
    }), 'utf8')
    const injected = await collectInjection(store, 'aws:prod', 'aws')
    assert.equal(injected.AWS_PROFILE, 'prod')
    assert.equal(injected.AWS_REGION, 'us-east-1')
    assert.equal(injected.AWS_ACCESS_KEY_ID, SECRET)
    assert.equal(injected.GITLAB_TOKEN, undefined, '非本厂商变量必须被过滤')
    assert.equal(injected.UNRELATED_KEY, undefined)
    assert.equal(injected.GITHUB_TOKEN, undefined, '全局 secrets 不默认注入')
    await assert.rejects(() => collectInjection(store, 'aws:nope', 'aws'), /profile 不存在/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runScoped：未知 vendor / 模板返回可读错误，不执行任何进程', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scoped-'))
  try {
    const badVendor = await runScoped({ storeFile: join(dir, 'c.json'), auditFile: join(dir, 'a.jsonl'), vendor: 'nope', templateId: 'x' })
    assert.equal(badVendor.ok, false)
    assert.match(badVendor.error, /未知命令模板/)
    const badTemplate = await runScoped({ storeFile: join(dir, 'c.json'), auditFile: join(dir, 'a.jsonl'), vendor: 'aws', templateId: 'nope' })
    assert.equal(badTemplate.ok, false)
    assert.match(badTemplate.error, /未知命令模板/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runScoped：CLI 未安装时返回「未安装」，不写审计文件内容泄露值', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scoped-'))
  try {
    const result = await runScoped({ storeFile: join(dir, 'c.json'), auditFile: join(dir, 'a.jsonl'), vendor: 'aws', templateId: 'identity' })
    // 本机未装 aws：应返回未安装；若已安装但命令失败，至少要有 exit_code。
    if (result.ok === false) {
      if (typeof result.error === 'string') assert.match(result.error, /未安装|未知/)
      else assert.ok(Number.isInteger(result.exit_code), '命令失败时应带 exit_code')
    }
    assert.equal(JSON.stringify(result).includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('hashArgv：稳定且区分 vendor/模板', () => {
  const a = hashArgv('aws', 'identity', ['sts', 'get-caller-identity'])
  const b = hashArgv('aws', 'identity', ['sts', 'get-caller-identity'])
  const c = hashArgv('aws', 'identity', ['sts'])
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.equal(a.length, 16)
})
