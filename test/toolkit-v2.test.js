// M1/M2：CLI 目录 v2（分类/配置路径/变量名）与只读鉴权探针。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CATEGORY_ORDER, CLI_CATALOG, probeAuth, probeCli, clearToolkitCache, collectToolkit } from '../lib/toolkit.js'

function fakeRunner(handlers) {
  const calls = []
  const runner = async function (command, args, options) {
    calls.push({ command: command, args: args, options: options })
    for (const handler of handlers) {
      const result = handler(command, args)
      if (result !== undefined) return result
    }
    return { ok: false, code: 1, stdout: '', stderr: '', message: 'not found' }
  }
  runner.calls = calls
  return runner
}

test('目录 v2：至少 18 条，覆盖云厂商/基础设施/版本控制', () => {
  assert.ok(CLI_CATALOG.length >= 18, '当前 ' + CLI_CATALOG.length + ' 条')
  const ids = CLI_CATALOG.map((entry) => entry.id)
  for (const expected of ['aws', 'aliyun', 'tccli', 'az', 'gcloud', 'docker', 'kubectl', 'terraform', 'vercel', 'wrangler', 'glab']) {
    assert.ok(ids.includes(expected), '缺少厂商：' + expected)
  }
  assert.equal(new Set(ids).size, ids.length, 'id 不能重复')
})

test('目录 v2：分类合法、字段类型正确、不带任何值', () => {
  for (const entry of CLI_CATALOG) {
    assert.ok(CATEGORY_ORDER.includes(entry.category), entry.id + ' 分类非法：' + entry.category)
    assert.ok(entry.docs.startsWith('https://'), entry.id + ' 缺少 https 文档')
    assert.ok(entry.install.length > 0, entry.id + ' 缺少安装命令')
    assert.ok(entry.configPaths.every((path) => typeof path === 'string' && path.length > 0), entry.id + ' configPaths 非法')
    for (const key of entry.envKeys) {
      assert.match(key, /^[A-Z][A-Z0-9_]*$/, entry.id + ' 变量名不合法：' + key)
      assert.ok(!key.includes('='), entry.id + ' 变量名不能带值')
    }
    if (entry.authProbe !== null) {
      assert.ok(Array.isArray(entry.authProbe) && entry.authProbe.length > 0)
      for (const arg of entry.authProbe) assert.ok(typeof arg === 'string' && arg.length > 0)
      assert.ok(!entry.authProbe.some((arg) => /[<>]/.test(arg)), entry.id + ' authProbe 不能含占位符')
    }
  }
})

test('鉴权探针：成功 → authenticated，且不返回 stdout', async () => {
  const runner = fakeRunner([() => ({ ok: true, code: 0, stdout: 'arn:aws:iam::123456789012:user/x', stderr: '' })])
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const result = await probeAuth(entry, 'C:\\bin\\aws.exe', runner)
  assert.equal(result.status, 'authenticated')
  assert.equal(result.stdout, undefined, '探针结果不得带输出')
  assert.ok(result.elapsed_ms >= 0)
})

test('鉴权探针：未登录 → needs_login，带可读原因', async () => {
  const runner = fakeRunner([() => ({ ok: false, code: 253, stdout: '', stderr: 'Unable to locate credentials. You can configure credentials by running "aws configure".', message: 'exit 253' })])
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const result = await probeAuth(entry, 'C:\\bin\\aws.exe', runner)
  assert.equal(result.status, 'needs_login')
  assert.match(result.message, /未登录或凭据已过期/)
  assert.equal(result.stdout, undefined)
})

test('鉴权探针：没有探针的 CLI 返回 unknown', async () => {
  const entry = CLI_CATALOG.find((item) => item.id === 'kubectl')
  assert.equal(entry.authProbe, null)
  const result = await probeAuth(entry, 'C:\\bin\\kubectl.exe', fakeRunner([]))
  assert.equal(result.status, 'unknown')
})

test('probeCli：已装 + 有探针时依次跑定位、版本、鉴权', async () => {
  const runner = fakeRunner([
    (command, args) => (String(command).includes('where') && args[0] === 'aws' ? { ok: true, stdout: 'C:\\bin\\aws.exe\n', stderr: '' } : undefined),
    (command, args) => (args[0] === '--version' ? { ok: true, stdout: 'aws-cli/2.17.0', stderr: '' } : undefined),
    () => ({ ok: true, code: 0, stdout: '{"UserId":"x"}', stderr: '' }),
  ])
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const result = await probeCli(entry, runner)
  assert.equal(result.installed, true)
  assert.match(result.version, /2\.17\.0/)
  assert.equal(result.auth.status, 'authenticated')
  assert.equal(runner.calls.length, 3)
})

test('collectToolkit：返回分类元数据，CLI 条目带 auth 字段', async () => {
  clearToolkitCache()
  const runner = fakeRunner([
    () => ({ ok: false, code: 1, stdout: '', stderr: '', message: 'nope' }),
  ])
  const result = await collectToolkit({ runner, refresh: true })
  assert.deepEqual(result.categories.map((item) => item.id), CATEGORY_ORDER.slice())
  assert.ok(result.categories.every((item) => typeof item.label === 'string' && item.label.length > 0))
  assert.ok(result.cli.every((entry) => Object.prototype.hasOwnProperty.call(entry.detected, 'auth')))
  clearToolkitCache()
})
