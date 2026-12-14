// 依赖盘点：版本解析、比较、受管路径、catalog 与探测状态。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEP_CATALOG, DEP_ACTION_SPECS, DEP_SMOKE, planDepAction, parseVersion, compareVersion, isManagedPath, collectDeps, verifyDep, clearDepsCache } from '../lib/deps.js'

test('版本解析：取第一个 x.y[.z]', () => {
  assert.deepEqual(parseVersion('v24.21.0'), [24, 21, 0])
  assert.deepEqual(parseVersion('git version 2.56.0.windows.4'), [2, 56, 0])
  assert.deepEqual(parseVersion('1.29.380'), [1, 29, 380])
  assert.equal(parseVersion('no version'), null)
})

test('版本比较：低于/等于/高于', () => {
  assert.equal(compareVersion([3, 10, 0], [3, 12, 0]), -1)
  assert.equal(compareVersion([3, 12, 10], [3, 12, 0]), 1)
  assert.equal(compareVersion([1, 0, 0], [1, 0, 0]), 0)
})

test('受管路径：只有 .dsh/dsh-runtimes 命中', () => {
  assert.equal(isManagedPath('C:\\Users\\YOUR_USERNAME\\.dsh\\dsh-runtimes\\x\\node.exe'), true)
  assert.equal(isManagedPath('/home/u/.dsh/dsh-runtimes/x/python'), true)
  assert.equal(isManagedPath('C:\\Users\\YOUR_USERNAME\\opt\\node\\node.exe'), false)
})

test('目录：id 唯一、安装命令只来自白名单管理器', () => {
  const ids = DEP_CATALOG.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const item of DEP_CATALOG) {
    assert.ok(item.name_zh.length > 0, item.id + ' 缺中文名')
    if (item.install !== '') {
      assert.match(item.install, /^(winget|npm|python)\s/, item.id + ' 安装命令不在白名单')
    }
  }
})

test('依赖动作：白名单、受管拒绝、未知依赖拒绝', () => {
  const uv = planDepAction('uv', 'install')
  assert.equal(uv.ok, true)
  assert.equal(uv.vendor, 'dep-uv')
  assert.equal(uv.argv[0], 'winget')
  assert.equal(planDepAction('uv', 'upgrade').ok, true)
  assert.equal(planDepAction('nope', 'install').ok, false)
  assert.equal(planDepAction('uv', 'remove').ok, false)
  for (const [id, spec] of Object.entries(DEP_ACTION_SPECS)) {
    for (const kind of ['install', 'upgrade']) {
      assert.ok(['winget', 'npm', 'python'].includes(spec[kind][0]), id + ' ' + kind + ' 安装器不在白名单')
    }
  }
})

test('smoke 验证：成功、失败、未知依赖', async () => {
  for (const item of DEP_CATALOG) assert.ok(DEP_SMOKE[item.id] !== undefined, item.id + ' 缺 smoke 命令')
  const ok = await verifyDep('node', { runner: async () => ({ ok: true, stdout: 'ok', stderr: '', code: 0, error: '' }) })
  assert.equal(ok.ok, true)
  assert.equal(ok.output, 'ok')
  assert.ok(ok.latency_ms >= 0)
  const fail = await verifyDep('docker', { runner: async () => ({ ok: false, stdout: '', stderr: '', code: 1, error: 'missing' }) })
  assert.equal(fail.ok, false)
  assert.match(fail.error, /missing/)
  assert.equal((await verifyDep('nope', {})).ok, false)
})

test('探测：缺失/受管/可用三种状态', async () => {
  clearDepsCache()
  const runner = async (command, args) => {
    if (command === 'where.exe') {
      if (args[0] === 'python') return { ok: true, stdout: 'C:\\Users\\YOUR_USERNAME\\.dsh\\dsh-runtimes\\python\\python.exe\n', stderr: '', error: '' }
      if (args[0] === 'net') return { ok: false, stdout: '', stderr: '', error: '' }
      return { ok: true, stdout: 'C:\\bin\\' + args[0] + '.exe\n', stderr: '', error: '' }
    }
    if (command === 'node') return { ok: true, stdout: 'v24.21.0\n', stderr: '', error: '' }
    if (command === 'python') return { ok: true, stdout: 'Python 3.12.10\n', stderr: '', error: '' }
    if (command === 'net') return { ok: false, stdout: '', stderr: '', error: 'denied' }
    return { ok: false, stdout: '', stderr: '', error: 'missing' }
  }
  const data = await collectDeps({ runner, refresh: true })
  const node = data.items.find((item) => item.id === 'node')
  const python = data.items.find((item) => item.id === 'python')
  const docker = data.items.find((item) => item.id === 'docker')
  assert.equal(node.status, 'ok')
  assert.equal(node.version, '24.21.0')
  assert.equal(python.status, 'managed')
  assert.equal(python.managed, true)
  assert.equal(docker.status, 'absent')
  assert.ok(data.counts.managed >= 1)
  assert.ok(data.counts.absent >= 1)
})
