// M9 动作执行器：白名单解析、脱敏、拒绝未知动作。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS, planAction, runAction, sanitize, clearActionRecords, extractPercent, detectPhase } from '../lib/actions.js'

test('白名单：安装/登录命令固定，无 shell 元字符', () => {
  for (const [key, spec] of Object.entries(ACTIONS)) {
    assert.ok(Array.isArray(spec.argv) && spec.argv.length > 0, key + ' 缺 argv')
    for (const arg of spec.argv) {
      assert.ok(typeof arg === 'string' && arg.length > 0)
      assert.ok(!/^[;&|<>`$]/.test(arg), key + ' argv 不能以 shell 元字符开头')
    }
    assert.ok(['install', 'login', 'upgrade'].includes(spec.kind), key + ' kind 非法')
  }
})

test('planAction：已知动作返回命令与 hash，未知动作拒绝', () => {
  const install = planAction('aws', 'install')
  assert.equal(install.ok, true)
  assert.equal(install.argv[0], 'winget')
  assert.equal(install.argv_hash.length, 16)

  const login = planAction('az', 'login')
  assert.equal(login.ok, true)
  assert.equal(login.mode, 'browser')

  const unknown = planAction('nope', 'install')
  assert.equal(unknown.ok, false)
  assert.match(unknown.error, /未开放该动作/)
})

test('sanitize：脱敏 token / Bearer 并截断', () => {
  const out = sanitize('Authorization: Bearer abcdefgh12345678\nghp_abcdefghijklmnop\n' + 'x'.repeat(20000))
  assert.equal(out.includes('abcdefgh12345678'), false)
  assert.equal(out.includes('ghp_abcdefghijklmnop'), false)
  assert.ok(out.length <= 8000)
})

test('进度：百分比取最后一次，阶段按日志推导', () => {
  assert.equal(extractPercent('Downloading 40%\nInstalling 65%'), 65)
  assert.equal(extractPercent('no numbers here'), null)
  assert.equal(extractPercent('120%'), null)
  assert.equal(detectPhase('Downloading installer', 'running'), '下载中')
  assert.equal(detectPhase('Installing packages', 'running'), '安装中')
  assert.equal(detectPhase('added 3 packages', 'running'), '收尾')
  assert.equal(detectPhase('', 'ok'), '完成')
  assert.equal(detectPhase('', 'failed'), '失败')
})

test('runAction：未知动作直接返回错误，不启动进程', () => {
  clearActionRecords()
  const result = runAction({ vendor: 'nope', kind: 'install', auditFile: '' })
  assert.equal(result.ok, false)
  assert.match(result.error, /未开放该动作/)
})
