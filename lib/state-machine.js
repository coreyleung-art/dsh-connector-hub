/**
 * Connector Hub 状态机：把「创建 → 配置回调 → 授权 → 已连接」做成持久、可对账、可推送的状态，
 * 而不是一串页面跳转。
 *
 * - 状态落盘到 ~/.connector-hub/state.json（0600），重启后继续；
 * - 每次迁移写入 history（上限 40 条）与 revision；
 * - reconcile() 由 Host 定时调用：超时、token 过期、外部已完成（用户手动配好）都能自动推进；
 * - subscribe() 供 SSE 推送，面板不再需要手动刷新。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const PHASES = Object.freeze([
  'idle', 'creating', 'created', 'awaiting_redirect', 'authorizing', 'authorized', 'connected', 'expired', 'error',
])

/** CLI 节点的阶段（由探针结果写入，不走事件表）。 */
export const CLI_PHASES = Object.freeze(['absent', 'installed', 'needs_login', 'authenticated', 'reachable'])

const ACTIVE_TIMEOUT_MS = 10 * 60 * 1000
const MAX_HISTORY = 40
const STATE_FILE_DEFAULT = join(homedir(), '.connector-hub', 'state.json')

/** 迁移表：event → 允许的来源状态与目标状态。 */
const TRANSITIONS = Object.freeze({
  'create.start': { from: ['idle', 'error', 'expired'], to: 'creating' },
  'create.confirmed': { from: ['creating'], to: 'created' },
  'create.failed': { from: ['creating'], to: 'error' },
  'redirect.acknowledged': { from: ['created', 'awaiting_redirect', 'error'], to: 'awaiting_redirect' },
  'authorize.start': { from: ['idle', 'created', 'awaiting_redirect', 'authorized', 'connected', 'expired', 'error'], to: 'authorizing' },
  'authorize.confirmed': { from: ['authorizing', 'authorized', 'created', 'awaiting_redirect'], to: 'authorized' },
  'authorize.failed': { from: ['authorizing'], to: 'error' },
  'connected': { from: ['authorized'], to: 'connected' },
  'token.expired': { from: ['authorized', 'connected'], to: 'expired' },
  'timeout': { from: ['creating', 'authorizing'], to: 'error' },
  'reset': { from: PHASES.slice(), to: 'idle' },
})

function nowIso() {
  return new Date().toISOString()
}

function emptyConnector(phase) {
  return {
    phase: phase || 'idle',
    since: nowIso(),
    attempts: 0,
    last_error: '',
    artifacts: {},
    history: [],
  }
}

function emptyState() {
  return { revision: 1, updated_at: nowIso(), connectors: { feishu: emptyConnector('idle') } }
}

function readFileState(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const connectors = parsed.connectors !== null && typeof parsed.connectors === 'object' && !Array.isArray(parsed.connectors)
        ? parsed.connectors
        : {}
      for (const name of Object.keys({ feishu: true, ...connectors })) {
        if (connectors[name] === undefined) connectors[name] = emptyConnector('idle')
        if (!Array.isArray(connectors[name].history)) connectors[name].history = []
      }
      return {
        revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
        updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : nowIso(),
        connectors,
      }
    }
  } catch (error) {
    void error
  }
  return null
}

/**
 * StateStore：读写 + 迁移 + 订阅。测试可注入 filePath 与 now。
 */
export class StateStore {
  constructor(options = {}) {
    this.file = typeof options.filePath === 'string' && options.filePath !== '' ? options.filePath : STATE_FILE_DEFAULT
    const loaded = readFileState(this.file)
    this.state = loaded === null ? emptyState() : loaded
    this.listeners = new Set()
  }

  write() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const temp = this.file + '.tmp-' + String(process.pid)
    writeFileSync(temp, JSON.stringify(this.state, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(temp, this.file)
    try { chmodSync(this.file, 0o600) } catch (error) { void error }
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.state))
  }

  get(connector) {
    return this.state.connectors[connector] || emptyConnector('idle')
  }

  /** 应用一次迁移；失败返回 {ok:false, reason} 且不改状态。 */
  apply(connector, event, payload = {}) {
    const table = TRANSITIONS[event]
    if (table === undefined) return { ok: false, reason: '未知事件：' + String(event) }
    const current = this.get(connector)
    if (!table.from.includes(current.phase)) {
      return { ok: false, reason: '当前状态「' + current.phase + '」不接受事件「' + event + '」' }
    }
    const next = Object.assign({}, current, {
      phase: table.to,
      since: nowIso(),
      last_error: event.endsWith('.failed') || event === 'timeout'
        ? String(payload.error || '操作失败')
        : (event === 'reset' ? '' : current.last_error),
      artifacts: Object.assign({}, current.artifacts, payload.artifacts || {}),
      attempts: event.endsWith('.start') ? current.attempts + 1 : current.attempts,
      history: current.history.concat([{ at: nowIso(), from: current.phase, event, to: table.to }]).slice(-MAX_HISTORY),
    })
    if (event === 'reset') {
      next.attempts = 0
      next.artifacts = {}
    }
    this.state.connectors[connector] = next
    this.state.revision += 1
    this.state.updated_at = nowIso()
    this.write()
    this.emit({ reason: 'transition', connector, event, phase: next.phase })
    return { ok: true, connector: next }
  }

  /**
   * 对账：根据外部事实推进状态（不依赖用户点击）。
   * @param {{ feishu?: { configured?: boolean, authorized?: boolean, token_expired?: boolean } }} facts
   */
  reconcile(facts = {}) {
    const changes = []
    const feishu = this.get('feishu')
    const info = facts.feishu || null
    if (info !== null) {
      if ((feishu.phase === 'creating' || feishu.phase === 'authorizing') &&
        Date.now() - Date.parse(feishu.since) > ACTIVE_TIMEOUT_MS) {
        const result = this.apply('feishu', 'timeout', { error: '等待超过 10 分钟，已超时' })
        if (result.ok) changes.push('timeout')
      }
      const phase = this.get('feishu').phase
      if ((phase === 'created' || phase === 'awaiting_redirect') && info.authorized === true) {
        const result = this.apply('feishu', 'authorize.confirmed', { artifacts: { authorized_at: nowIso() } })
        if (result.ok) changes.push('authorize.confirmed')
      }
      if ((this.get('feishu').phase === 'authorized' || this.get('feishu').phase === 'connected') && info.token_expired === true) {
        const result = this.apply('feishu', 'token.expired', { artifacts: { token_expires_at: '' } })
        if (result.ok) changes.push('token.expired')
      }
      if (this.get('feishu').phase === 'authorized' && info.connected === true) {
        const result = this.apply('feishu', 'connected')
        if (result.ok) changes.push('connected')
      }
    }
    return changes
  }

  /**
   * 写入派生节点（CLI 探针结果）：不经事件表，只校验阶段白名单。
   * 阶段变化才 +revision 并广播；同一阶段只更新 checked_at（5 分钟内不重复落盘）。
   */
  setDerived(name, patch = {}) {
    const phase = patch.phase
    if (!CLI_PHASES.includes(phase)) throw new Error('非法 CLI 阶段：' + String(phase))
    const prev = this.state.connectors[name] || emptyConnector('absent')
    const changed = prev.phase !== phase
    const lastChecked = typeof prev.checked_at === 'string' ? Date.parse(prev.checked_at) : 0
    const stale = !Number.isFinite(lastChecked) || Date.now() - lastChecked > 5 * 60 * 1000
    const next = Object.assign({}, prev, patch, {
      since: changed ? nowIso() : prev.since,
      history: changed
        ? prev.history.concat([{ at: nowIso(), from: prev.phase, event: 'probe', to: phase }]).slice(-MAX_HISTORY)
        : prev.history,
    })
    this.state.connectors[name] = next
    if (changed) {
      this.state.revision += 1
      this.state.updated_at = nowIso()
      this.write()
      this.emit({ reason: 'probe', connector: name, phase: phase })
    } else if (stale) {
      this.write()
    }
    return { ok: true, changed: changed, phase: phase }
  }

  subscribe(listener) {    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(event) {
    const snapshot = this.snapshot()
    for (const listener of this.listeners) {
      try { listener(event, snapshot) } catch (error) { void error }
    }
  }
}

/** 管理器：同一进程只用一个 store（Host 插件内）。 */
let singleton = null
export function getStateStore(options = {}) {
  if (singleton === null) singleton = new StateStore(options)
  return singleton
}

export function resetStateStoreForTests() {
  singleton = null
}

export { STATE_FILE_DEFAULT, TRANSITIONS, ACTIVE_TIMEOUT_MS }
