// M2 下半：可达探针、阶段推导、CLI 节点写入状态机。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLI_CATALOG, cliPhase, probeCli, probeReach } from '../lib/toolkit.js'
import { StateStore } from '../lib/state-machine.js'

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

test('cliPhase：五种阶段映射正确', () => {
  assert.equal(cliPhase(null), 'absent')
  assert.equal(cliPhase({ installed: false }), 'absent')
  assert.equal(cliPhase({ installed: true }), 'installed')
  assert.equal(cliPhase({ installed: true, auth: { status: 'needs_login' } }), 'needs_login')
  assert.equal(cliPhase({ installed: true, auth: { status: 'authenticated' } }), 'authenticated')
  assert.equal(cliPhase({ installed: true, auth: { status: 'authenticated' }, reach: { status: 'reachable' } }), 'reachable')
})

test('probeReach：成功/失败都只看退出码，不返回 stdout', async () => {
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const ok = await probeReach(entry, 'C:\\bin\\aws.exe', fakeRunner([() => ({ ok: true, code: 0, stdout: 'bucket-secret-name', stderr: '' })]))
  assert.equal(ok.status, 'reachable')
  assert.equal(ok.stdout, undefined)

  const bad = await probeReach(entry, 'C:\\bin\\aws.exe', fakeRunner([() => ({ ok: false, code: 1, stdout: '', stderr: 'Could not connect to the endpoint URL', message: 'exit 1' })]))
  assert.equal(bad.status, 'unreachable')
  assert.match(bad.message, /Could not connect/)
})

test('probeReach：没有可达探针时返回 unknown', async () => {
  const entry = CLI_CATALOG.find((item) => item.id === 'terraform')
  assert.equal(entry.reachProbe, null)
  const result = await probeReach(entry, 'C:\\bin\\terraform.exe', fakeRunner([]))
  assert.equal(result.status, 'unknown')
})

test('probeCli withReach：登录成功后才跑可达探针（共 4 条命令）', async () => {
  const runner = fakeRunner([
    (command, args) => (String(command).includes('where') ? { ok: true, stdout: 'C:\\bin\\aws.exe\n', stderr: '' } : undefined),
    (command, args) => (args[0] === '--version' ? { ok: true, stdout: 'aws-cli/2.17.0', stderr: '' } : undefined),
    (command, args) => (args[0] === 'sts' ? { ok: true, code: 0, stdout: '{}', stderr: '' } : undefined),
    (command, args) => (args[0] === 's3' ? { ok: true, code: 0, stdout: '', stderr: '' } : undefined),
  ])
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const result = await probeCli(entry, runner, { withReach: true })
  assert.equal(result.auth.status, 'authenticated')
  assert.equal(result.reach.status, 'reachable')
  assert.equal(runner.calls.length, 4)
  assert.equal(cliPhase(result), 'reachable')
})

test('probeCli：未登录时不跑可达探针（避免无谓网络）', async () => {
  const runner = fakeRunner([
    (command) => (String(command).includes('where') ? { ok: true, stdout: 'C:\\bin\\aws.exe\n', stderr: '' } : undefined),
    () => ({ ok: false, code: 253, stdout: '', stderr: 'Unable to locate credentials', message: 'exit 253' }),
  ])
  const entry = CLI_CATALOG.find((item) => item.id === 'aws')
  const result = await probeCli(entry, runner, { withReach: true })
  assert.equal(result.auth.status, 'needs_login')
  assert.equal(result.reach, null)
})

test('setDerived：阶段变化才 +revision 并写 history；非法阶段拒绝', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-state-'))
  const store = new StateStore({ filePath: join(dir, 'state.json') })
  try {
    const before = store.snapshot().revision
    const first = store.setDerived('cli:aws', { phase: 'installed', checked_at: new Date().toISOString(), version: '2.17.0' })
    assert.equal(first.changed, true)
    assert.equal(store.snapshot().revision, before + 1)
    assert.equal(store.get('cli:aws').phase, 'installed')
    assert.equal(store.get('cli:aws').history.length, 1)

    const same = store.setDerived('cli:aws', { phase: 'installed', checked_at: new Date().toISOString() })
    assert.equal(same.changed, false)
    assert.equal(store.snapshot().revision, before + 1, '同阶段不涨 revision')

    const up = store.setDerived('cli:aws', { phase: 'needs_login' })
    assert.equal(up.changed, true)
    assert.equal(store.get('cli:aws').history.length, 2)

    assert.throws(() => store.setDerived('cli:aws', { phase: 'creating' }), /非法 CLI 阶段/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('setDerived：重启后从文件恢复 CLI 阶段', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-state-'))
  const file = join(dir, 'state.json')
  try {
    const first = new StateStore({ filePath: file })
    first.setDerived('cli:gh', { phase: 'authenticated', checked_at: new Date().toISOString() })
    const second = new StateStore({ filePath: file })
    assert.equal(second.get('cli:gh').phase, 'authenticated')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
