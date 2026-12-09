// 状态机单测：迁移表、持久化、对账（超时 / 外部已完成 / token 过期）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StateStore, TRANSITIONS } from '../lib/state-machine.js'

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'hub-state-'))
  return { dir, store: new StateStore({ filePath: join(dir, 'state.json') }) }
}

test('初始状态：feishu = idle，revision 从 1 开始', () => {
  const { dir, store: s } = store()
  try {
    const snapshot = s.snapshot()
    assert.equal(snapshot.connectors.feishu.phase, 'idle')
    assert.equal(snapshot.revision, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('非法迁移被拒绝且不改状态', () => {
  const { dir, store: s } = store()
  try {
    const result = s.apply('feishu', 'authorize.confirmed')
    assert.equal(result.ok, false)
    assert.match(result.reason, /不接受/)
    assert.equal(s.get('feishu').phase, 'idle')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('完整闭环：创建 → 已创建 → 待授权 → 授权中 → 已授权 → 已连接', () => {
  const { dir, store: s } = store()
  try {
    const path = [
      ['create.start', 'creating'],
      ['create.confirmed', 'created'],
      ['redirect.acknowledged', 'awaiting_redirect'],
      ['authorize.start', 'authorizing'],
      ['authorize.confirmed', 'authorized'],
      ['connected', 'connected'],
    ]
    for (const [event, expected] of path) {
      const result = s.apply('feishu', event, { artifacts: { step: event } })
      assert.equal(result.ok, true, event + ' 应该成功')
      assert.equal(s.get('feishu').phase, expected)
    }
    const node = s.get('feishu')
    assert.equal(node.history.length, 6)
    assert.equal(node.attempts, 2, 'start 事件计入 attempts')
    assert.equal(node.artifacts.callback_path, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('失败与重置', () => {
  const { dir, store: s } = store()
  try {
    s.apply('feishu', 'create.start')
    const failed = s.apply('feishu', 'create.failed', { error: '扫码超时' })
    assert.equal(failed.ok, true)
    assert.equal(s.get('feishu').phase, 'error')
    assert.equal(s.get('feishu').last_error, '扫码超时')
    s.apply('feishu', 'reset')
    assert.equal(s.get('feishu').phase, 'idle')
    assert.equal(s.get('feishu').last_error, '')
    assert.equal(s.get('feishu').attempts, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('对账：等待超时 → error', () => {
  const { dir, store: s } = store()
  try {
    s.apply('feishu', 'create.start')
    // 把 since 改成 20 分钟前，模拟超时
    s.state.connectors.feishu.since = new Date(Date.now() - 20 * 60 * 1000).toISOString()
    const changes = s.reconcile({ feishu: {} })
    assert.deepEqual(changes, ['timeout'])
    assert.equal(s.get('feishu').phase, 'error')
    assert.match(s.get('feishu').last_error, /超时/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('对账：外部已完成授权（例如用户手动贴了 token）→ 自动推进', () => {
  const { dir, store: s } = store()
  try {
    s.apply('feishu', 'create.start')
    s.apply('feishu', 'create.confirmed')
    const changes = s.reconcile({ feishu: { configured: true, authorized: true } })
    assert.deepEqual(changes, ['authorize.confirmed'])
    assert.equal(s.get('feishu').phase, 'authorized')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('对账：token 过期 → expired', () => {
  const { dir, store: s } = store()
  try {
    s.apply('feishu', 'create.start')
    s.apply('feishu', 'create.confirmed')
    s.apply('feishu', 'authorize.start')
    s.apply('feishu', 'authorize.confirmed')
    const changes = s.reconcile({ feishu: { authorized: false, token_expired: true } })
    assert.deepEqual(changes, ['token.expired'])
    assert.equal(s.get('feishu').phase, 'expired')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('持久化：新实例读回同一状态与 revision', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-state-'))
  const file = join(dir, 'state.json')
  try {
    const first = new StateStore({ filePath: file })
    first.apply('feishu', 'create.start')
    first.apply('feishu', 'create.confirmed')
    const revision = first.snapshot().revision
    const second = new StateStore({ filePath: file })
    assert.equal(second.get('feishu').phase, 'created')
    assert.equal(second.snapshot().revision, revision)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('订阅：迁移后收到快照', () => {
  const { dir, store: s } = store()
  const events = []
  const off = s.subscribe(function (event, snapshot) { events.push({ event, phase: snapshot.connectors.feishu.phase }) })
  try {
    s.apply('feishu', 'create.start')
    assert.equal(events.length, 1)
    assert.equal(events[0].phase, 'creating')
    off()
    s.apply('feishu', 'create.confirmed')
    assert.equal(events.length, 1, '取消订阅后不再收到')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('迁移表：每个事件的目标状态都在 PHASES 内', () => {
  const phases = ['idle', 'creating', 'created', 'awaiting_redirect', 'authorizing', 'authorized', 'connected', 'expired', 'error']
  for (const [event, table] of Object.entries(TRANSITIONS)) {
    assert.ok(phases.includes(table.to), event + ' 的目标状态非法')
    for (const from of table.from) assert.ok(phases.includes(from), event + ' 的来源状态非法：' + from)
  }
})
