/**
 * Connector Hub — Host half of the `dsh-connector-hub` bundle.
 *
 * Responsibilities:
 *  1. Register every provider tool from `lib/registry.js` on `ctx.tools`.
 *  2. Serve the Web surface used by `client.js`:
 *       GET  /connector-hub/status       read-only provider status (never a secret)
 *       POST /connector-hub/credentials  write the credential file from the panel
 *
 * Security posture for the ONE write endpoint:
 *  - only allowlisted secret names (the union of every provider's requiredSecrets)
 *    may be written; values never come back out, only presence booleans do;
 *  - a mismatched `Origin`, a `sec-fetch-site` other than `same-origin`, or a
 *    non-JSON content type is refused — that is what keeps a cross-site page from
 *    writing through the loopback server;
 *  - the body is capped, control characters are rejected, the file is written
 *    atomically with 0600, and only the fixed credential path is ever touched;
 *  - a save also updates the in-memory secret table, so tools and status change
 *    immediately without a plugin reload.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { CUSTOM_SECRET_KEYS, SECRET_KEYS, loadConfig } from './lib/config.js'
import { createRegistry } from './lib/registry.js'
import { collectExperts, collectMcp, collectSkills, MCP_CLIENT_MODULE } from './lib/hub.js'
import { probeHttp, probeStdio } from './lib/mcp-probe.js'
import { probeProvider } from './lib/provider-probe.js'
import { DEP_CATALOG, collectDeps, planDepAction, verifyDep } from './lib/deps.js'
import { buildApplyPrompt, buildMcpPatch, findCatalogEntry } from './lib/mcp-patch.js'
import { SKILL_CATALOG, buildSkillInstallPrompt, findSkill } from './lib/skill-catalog.js'
import { collectVersionInfo, readAllLogs, rotateAuditLog } from './lib/ops.js'
import { appendHubEvent, EVENTS_FILE_DEFAULT } from './lib/event-log.js'
import { ENV_LABELS } from './lib/labels.js'
import { createLease, listLeases, returnLease, revokeLease } from './lib/leases.js'
import { createCredentialBroker } from './lib/credential-broker.js'
import { specFor } from './lib/credential-specs.js'
import { pollDeviceToken, startDeviceFlow } from './lib/github-device-flow.js'
import { buildPortableSchema, officeCatalog } from './lib/office-catalog.js'
import { validateFormula } from './lib/formula.js'
import { addRecord, addField, aggregateTable, backupStore, createTable, createView, deleteField, deleteRecord, deleteRecords, deleteTable, deleteView, exportStore, getTable, importCsv, importStore, listBackups, listTables, moveField, queryTable, restoreBackup, tableToCsv, updateField, updateRecord, updateView } from './lib/native-tables.js'
import { ALL_EXPERTS, EXPERT_LIBRARY, EXPERT_SOURCES, IMPORTED_EXPERTS, EXPERT_IMPORTED_AT, findExpert } from './lib/expert-library.js'
import { TAG_LABELS, labelAction, labelStatus, labelMcpRow } from './lib/labels.js'
import { randomUUID } from 'node:crypto'
import { collectToolkit } from './lib/toolkit.js'
import { AGENT_ADDONS, beginFeishuRegistration, pollFeishuRegistration, saveFeishuApp } from './lib/feishu-onboard.js'
import { beginFeishuUserAuthorization, completeFeishuUserAuthorization, readFeishuState } from './lib/feishu-oauth.js'
import { getStateStore } from './lib/state-machine.js'
import { discoverCredentials } from './lib/credential-discovery.js'
import { deleteProfile, deleteProfileKeys, listStoreMasked, loadStore, markRotated, upsertProfile } from './lib/credential-store.js'
import { COMMAND_TEMPLATES, issueGrant, runScoped } from './lib/scoped-exec.js'
import { collectIdentities } from './lib/vendor-identity.js'
import { collectVendorFlows } from './lib/vendor-flow.js'
import { PRODUCT_VENDORS } from './lib/products.js'
import { parseResources } from './lib/product-resources.js'
import { ACTIONS, listActions, runAction } from './lib/actions.js'
import { collectChannels, verifyChannel, sendTestMessage, resolveChannelValues, CHANNELS } from './lib/channels.js'
import { appendEvent, handleFeishu, readEvents, readSubs, startTelegramPolling, writeSubs } from './lib/channel-events.js'

export const inject = ['tools', 'webServer']

const ROUTE_PREFIX = '/connector-hub'
const STATUS_PATH = ROUTE_PREFIX + '/status'
const CREDENTIALS_PATH = ROUTE_PREFIX + '/credentials'
const EXPERTS_PATH = ROUTE_PREFIX + '/experts'
const EXPERTS_ACTIVATE_PATH = ROUTE_PREFIX + '/experts/activate'
const SKILLS_PATH = ROUTE_PREFIX + '/skills'
const SKILLS_INSTALL_PATH = ROUTE_PREFIX + '/skills/install'
const MCP_PATH = ROUTE_PREFIX + '/mcp'
const MCP_TEST_PATH = ROUTE_PREFIX + '/mcp/test'
const MCP_TOGGLE_PATH = ROUTE_PREFIX + '/mcp/toggle'
const MCP_PATCH_PATH = ROUTE_PREFIX + '/mcp/patch'
const MCP_APPLY_PATH = ROUTE_PREFIX + '/mcp/apply'
const PROVIDER_TEST_PATH = ROUTE_PREFIX + '/providers/test'
const DEPS_PATH = ROUTE_PREFIX + '/deps'
const DEPS_RUN_PATH = ROUTE_PREFIX + '/deps/run'
const DEPS_VERIFY_PATH = ROUTE_PREFIX + '/deps/verify'
const OPS_VERSIONS_PATH = ROUTE_PREFIX + '/ops/versions'
const OFFICE_PATH = ROUTE_PREFIX + '/office'
const OFFICE_SCHEMA_PATH = ROUTE_PREFIX + '/office/schema'
const OFFICE_NATIVE_PATH = ROUTE_PREFIX + '/office/native'
const OFFICE_NATIVE_TABLES_PATH = ROUTE_PREFIX + '/office/native/tables'
const OPS_LOGS_PATH = ROUTE_PREFIX + '/ops/logs'
const OPS_LOGS_CLEAR_PATH = ROUTE_PREFIX + '/ops/logs/clear'
const TOOLKIT_PATH = ROUTE_PREFIX + '/toolkit'
const FEISHU_START_PATH = ROUTE_PREFIX + '/feishu/create'
const FEISHU_POLL_PATH = ROUTE_PREFIX + '/feishu/create/poll'
const FEISHU_STATE_PATH = ROUTE_PREFIX + '/feishu/state'
const FEISHU_AUTHORIZE_PATH = ROUTE_PREFIX + '/feishu/authorize'
const FEISHU_CALLBACK_PATH = ROUTE_PREFIX + '/feishu/oauth/callback'
const STATE_PATH = ROUTE_PREFIX + '/state'
const STATE_EVENT_PATH = ROUTE_PREFIX + '/state/event'
const EVENTS_PATH = ROUTE_PREFIX + '/events'
const ENV_PATH = ROUTE_PREFIX + '/env'
const CRED_STORE_PATH = ROUTE_PREFIX + '/credentials/store'
const CRED_CUSTOM_PATH = ROUTE_PREFIX + '/credentials/custom'
const CREDENTIAL_REQUESTS_PATH = ROUTE_PREFIX + '/credential-requests'
const CREDENTIAL_SUBMIT_PATH = ROUTE_PREFIX + '/credential-requests/submit'
const CREDENTIAL_CANCEL_PATH = ROUTE_PREFIX + '/credential-requests/cancel'
const LEASES_PATH = ROUTE_PREFIX + '/credentials/leases'
const LEASE_REVOKE_PATH = ROUTE_PREFIX + '/credentials/leases/revoke'
const LEASE_RETURN_PATH = ROUTE_PREFIX + '/credentials/leases/return'
const CRED_PROFILE_PATH = ROUTE_PREFIX + '/credentials/profile'
const CRED_ROTATE_PATH = ROUTE_PREFIX + '/credentials/rotate'
const EXEC_TEMPLATES_PATH = ROUTE_PREFIX + '/exec/templates'
const EXEC_RUN_PATH = ROUTE_PREFIX + '/exec/run'
const EXEC_GRANT_PATH = ROUTE_PREFIX + '/exec/grant'
const AUDIT_FILE = join(homedir(), '.connector-hub', 'audit.jsonl')
const HUB_VERSION = (function () {
  try {
    return String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || 'unknown')
  } catch (error) {
    return 'unknown'
  }
})()
const VENDORS_IDENTITY_PATH = ROUTE_PREFIX + '/vendors/identity'
const VENDORS_FLOW_PATH = ROUTE_PREFIX + '/vendors/flow'
const PRODUCTS_PATH = ROUTE_PREFIX + '/products'
const PRODUCT_RESOURCES_PATH = ROUTE_PREFIX + '/products/resources'
const ACTIONS_PATH = ROUTE_PREFIX + '/actions'
const ACTIONS_RUN_PATH = ROUTE_PREFIX + '/actions/run'
const CHANNELS_PATH = ROUTE_PREFIX + '/channels'
const CHANNEL_VERIFY_PATH = ROUTE_PREFIX + '/channels/verify'
const CHANNEL_TEST_PATH = ROUTE_PREFIX + '/channels/test'
const CHANNEL_EVENTS_PATH = ROUTE_PREFIX + '/channels/events'
const CHANNEL_SUBSCRIBE_PATH = ROUTE_PREFIX + '/channels/subscribe'
const CHANNEL_EVENT_PREFIX = ROUTE_PREFIX + '/channels/event/'
const MAX_BODY_BYTES = 64 * 1024
const MAX_SECRET_LENGTH = 1024
const TOOL_NAME_PATTERN = /^connector_[a-z0-9_]+$/
const MAX_TOOL_NAME_LENGTH = 64

/** Output shape shared by every connector tool: free-form JSON, rendered as text. */
const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render(_args, value) {
    return [{ type: 'text', text: renderText(value) }]
  },
}

function renderText(value) {
  if (value === undefined) return '（工具没有返回内容）'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

/** Known secret-shaped strings, redacted from anything we return or log. */
const SECRET_PATTERNS = [
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bsl\.[A-Za-z0-9._-]{20,}\b/g,
]

/** Replace secret values and secret-shaped tokens with a placeholder. */
function redact(text, secrets) {
  let out = String(text)
  for (const value of Object.values(secrets ?? {})) {
    if (typeof value === 'string' && value.length >= 8) out = out.split(value).join('[redacted]')
  }
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '[redacted]')
  return out
}

/** Turn any thrown value into a readable, secret-free failure object. */
function failure(error, secrets) {
  const message = error !== null && error !== undefined && typeof error.message === 'string'
    ? error.message
    : String(error)
  return { ok: false, error: redact(message, secrets) }
}

// ------------------------------------------------------------------ tools

async function obtainGithubCredential(spec, broker, secrets) {
  const clientId = String(
    (process.env.GITHUB_OAUTH_CLIENT_ID || secrets.GITHUB_OAUTH_CLIENT_ID || ''),
  ).trim()
  if (clientId !== '') {
    try {
      const flow = await startDeviceFlow({
        clientId,
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : undefined,
      })
      const deviceSpec = Object.assign({}, spec, {
        fields: [],
        device: {
          user_code: flow.user_code,
          verification_uri: flow.verification_uri,
          expires_in: flow.expires_in,
        },
      })
      const pending = broker.requestWithId(deviceSpec, { timeoutMs: Math.min(900000, flow.expires_in * 1000) })
      if (!pending.error) {
        const controller = new AbortController()
        pending.promise.catch(function () { controller.abort() })
        pollDeviceToken({
          clientId: clientId,
          deviceCode: flow.device_code,
          interval: flow.interval,
          timeoutMs: flow.expires_in * 1000,
          signal: controller.signal,
        })
          .then(function (token) { broker.resolve(pending.id, { GITHUB_TOKEN: token }) })
          .catch(function () { broker.cancel(pending.id) })
        const values = await pending.promise
        if (values && typeof values.GITHUB_TOKEN === 'string' && values.GITHUB_TOKEN !== '') return values.GITHUB_TOKEN
      }
    } catch (error) {
      // Device Flow 不可用时回退到 PAT 弹窗。
    }
  }
  const values = await broker.request(spec)
  return typeof values.GITHUB_TOKEN === 'string' ? values.GITHUB_TOKEN : ''
}

export async function executeWithCredential(entry, secrets, broker, input, toolCtx) {
  const connector = entry.name.indexOf('connector_github_') === 0 ? 'github' : ''
  const spec = specFor(connector)
  const key = 'GITHUB_TOKEN'
  const callSecrets = Object.assign({}, secrets)
  const callCtx = Object.assign({}, toolCtx || {}, { secrets: callSecrets })
  function callHandler() { return entry.handler(input, callCtx) }
  let prompted = 0
  for (;;) {
    try {
      const value = await callHandler()
      return value === undefined ? { ok: true } : value
    } catch (error) {
      const message = String(error && error.message ? error.message : error)
      const invalid = spec !== null && spec.invalidPatterns.some(function (pattern) { return pattern.test(message) })
      if (spec === null || prompted >= 2 || !invalid) return failure(error, callSecrets)
      prompted += 1
      try {
        const values = await broker.request(spec)
        if (values && typeof values[key] === 'string' && values[key] !== '') callSecrets[key] = values[key]
      } catch (credentialError) {
        return {
          ok: false,
          error: String(credentialError && credentialError.message ? credentialError.message : '凭据输入失败'),
          code: String(credentialError && credentialError.code ? credentialError.code : 'CREDENTIAL_ERROR'),
        }
      }
    }
  }
}

function toDefinition(entry, secrets, credentialBroker, toolCtx) {
  return {
    name: entry.name,
    description: entry.description,
    parameters: entry.inputSchema ?? { type: 'object', properties: {}, additionalProperties: false },
    output: OUTPUT,
    async execute(args) {
      const input = args !== null && typeof args === 'object' ? args : {}
      if (credentialBroker !== undefined && entry.name.indexOf('connector_github_') === 0) {
        try {
          const value = await executeWithCredential(entry, secrets, credentialBroker, input, toolCtx)
          return value
        } catch (error) {
          return failure(error, secrets)
        }
      }
      try {
        const value = await entry.handler(input)
        return value === undefined ? { ok: true } : value
      } catch (error) {
        // Tool failures are data for the model, not Host exceptions.
        return failure(error, secrets)
      }
    },
  }
}

function isRegisterableTool(entry) {
  return entry !== null && typeof entry === 'object' &&
    typeof entry.name === 'string' && entry.name.length <= MAX_TOOL_NAME_LENGTH &&
    TOOL_NAME_PATTERN.test(entry.name) &&
    typeof entry.description === 'string' && entry.description.length > 0 &&
    typeof entry.handler === 'function'
}

function fallbackStatusDefinition(error, secrets) {
  const detail = failure(error, secrets)
  return {
    name: 'connector_status',
    description: '聚合 Connector Hub 四家 provider（GitHub / Gitee / Tailscale / Dropbox）的配置状态。' +
      '返回 loaded=false 与错误原因，说明连接器组件没有成功加载，此时不要假设任何账号已连接。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: OUTPUT,
    async execute() {
      return {
        ok: false,
        loaded: false,
        error: detail.error,
        providers: [],
        hint: 'Connector Hub 的 provider 库加载失败；请检查插件安装是否完整，或查看 Harness 的插件诊断。',
      }
    },
  }
}

// --------------------------------------------------------------- plumbing

function sendJson(response, statusCode, value) {
  if (response.headersSent) {
    response.end()
    return
  }
  response.statusCode = statusCode
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  response.end(JSON.stringify(value))
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体超过 8 KiB 上限'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function resolveCredentialsPath(explicit) {
  if (typeof explicit === 'string' && explicit.trim() !== '') return explicit.trim()
  const fromEnv = process.env.CONNECTOR_HUB_CONFIG
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.connector-hub', 'credentials.json')
}

function readCredentialsFile(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch (error) {
    void error
  }
  return {}
}

/** Atomic write: temp file beside the target, mode 0600, then rename over it. */
function writeCredentialsFile(path, values) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tempPath = path + '.tmp-' + String(process.pid)
  writeFileSync(tempPath, JSON.stringify(values, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(tempPath, path)
  try {
    chmodSync(path, 0o600)
  } catch (error) {
    void error
  }
}

/** One anonymous public read proving the GitHub path has network access. */
async function probeGithubAnonymous(registry, secrets) {
  const entry = typeof registry.findTool === 'function'
    ? registry.findTool('connector_github_list_repos')
    : null
  if (entry === null || entry === undefined) {
    return { ok: false, error: 'GitHub 工具没有注册成功' }
  }
  const startedAt = Date.now()
  try {
    const value = await entry.handler({ owner: 'octocat', per_page: 1 })
    const first = Array.isArray(value?.items) && value.items.length > 0 ? value.items[0] : null
    return {
      ok: true,
      elapsed_ms: Date.now() - startedAt,
      mode: value?.mode ?? null,
      sample: first === null ? null : first.full_name,
      rate_limit: value?.rate_limit ?? null,
    }
  } catch (error) {
    return { ok: false, elapsed_ms: Date.now() - startedAt, error: failure(error, secrets).error }
  }
}

// ------------------------------------------------------------- the routes

function createRouteHandler(options) {
  const registry = options.registry
  const configPath = options.configPath
  const expectedOrigin = options.expectedOrigin
  const hubCtx = options.hubCtx
  const secrets = registry.ctx.secrets
  const store = options.store || getStateStore()
  const sessionController = options.sessionController
  const credentialBroker = options.credentialBroker
  let mcpTestInFlight = false

  /** 从配置编辑器里按 rowId 找 MCP 入口（只认 DSH 的 mcp-client 行）。 */
  function findMcpEntry(rowId) {
    const editor = typeof registry.ctx.get === 'function' ? registry.ctx.get('configEditor') : undefined
    if (editor === undefined || editor === null || typeof editor.entries !== 'function') return null
    for (const entry of editor.entries()) {
      const optsForEntry = entry && entry.options
      if (optsForEntry === undefined || optsForEntry === null) continue
      if (optsForEntry.name !== MCP_CLIENT_MODULE) continue
      if (String(optsForEntry.id) !== String(rowId)) continue
      return entry
    }
    return null
  }

  /** 测试 MCP 连接：真实执行 initialize + tools/list（stdio）或 HTTP initialize。 */
  async function handleMcpTest(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const entry = findMcpEntry(String(payload.rowId || ''))
    if (entry === null) {
      sendJson(response, 404, { ok: false, error: '未知 MCP 行：' + String(payload.rowId || '') })
      return
    }
    if (mcpTestInFlight === true) {
      sendJson(response, 429, { ok: false, error: '已有 MCP 测试在执行，请稍后再试' })
      return
    }
    const cfg = entry.options.config !== null && typeof entry.options.config === 'object' ? entry.options.config : {}
    mcpTestInFlight = true
    try {
      let result
      if (typeof cfg.command === 'string' && cfg.command !== '') {
        result = await probeStdio({
          command: cfg.command,
          args: Array.isArray(cfg.args) ? cfg.args : [],
          env: cfg.env,
          cwd: typeof cfg.cwd === 'string' ? cfg.cwd : undefined,
        })
      } else if (typeof cfg.url === 'string' && cfg.url !== '') {
        result = await probeHttp({ url: cfg.url, headers: cfg.headers })
      } else {
        result = { ok: false, error: '该行没有 command 或 url', tools: [], stderr: '' }
      }
      appendHubEvent({
        kind: 'mcp.test',
        level: result.ok === true ? 'info' : 'error',
        message: String(payload.rowId || '') + (result.ok === true ? ' 连接通过' : ' 连接失败'),
        detail: String(result.error || result.stderr || ''),
      })
      sendJson(response, 200, Object.assign({
        ok: result.ok === true,
        row_id: String(payload.rowId || ''),
        server_name: String(cfg.serverName || payload.rowId || ''),
        transport: String(cfg.transport || ''),
      }, result))
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    } finally {
      mcpTestInFlight = false
    }
  }

  /** 启用/停用 MCP 行：走 pluginManager 的持久化开关。 */
  async function handleMcpToggle(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true || typeof payload.enabled !== 'boolean') {
      sendJson(response, 400, { ok: false, error: '需要 confirm:true 与 enabled 布尔值' })
      return
    }
    const entry = findMcpEntry(String(payload.rowId || ''))
    if (entry === null) {
      sendJson(response, 404, { ok: false, error: '未知 MCP 行：' + String(payload.rowId || '') })
      return
    }
    const manager = typeof registry.ctx.get === 'function' ? registry.ctx.get('pluginManager') : undefined
    if (manager === undefined || manager === null || typeof manager.setPluginEnabled !== 'function') {
      sendJson(response, 501, { ok: false, error: '当前 Host 未提供 pluginManager.setPluginEnabled' })
      return
    }
    try {
      const result = await manager.setPluginEnabled(entry.options.id, payload.enabled)
      appendHubEvent({
        kind: 'mcp.toggle',
        level: payload.enabled === true ? 'info' : 'warn',
        message: String(payload.rowId || '') + (payload.enabled === true ? ' 启用' : ' 停用'),
        detail: result && result.application ? String(result.application) : '',
      })
      sendJson(response, 200, {
        ok: true,
        row_id: String(payload.rowId || ''),
        enabled: payload.enabled,
        changed: result && result.changed === true,
        application: result && result.application ? String(result.application) : '',
        restart_required: Boolean(result && result.application === 'restart-required'),
        error: result && result.error ? String(result.error.diagnostic || result.error.code || '') : '',
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  const sseClients = new Set()

  function broadcast(event, snapshot) {
    const payload = 'data: ' + JSON.stringify({ event: event, snapshot: snapshot }) + '\n\n'
    for (const client of sseClients) {
      try { client.write(payload) } catch (error) { sseClients.delete(client) }
    }
  }
  const unsubscribe = typeof store.subscribe === 'function' ? store.subscribe(broadcast) : null
  const pollers = new Map()
  let subs = readSubs()

  function telegramToken() {
    try {
      const channel = CHANNELS.find(function (item) { return item.id === 'telegram' })
      if (channel === undefined) return ''
      const resolved = resolveChannelValues(channel, configPath, {})
      return typeof resolved.values.TELEGRAM_BOT_TOKEN === 'string' ? resolved.values.TELEGRAM_BOT_TOKEN : ''
    } catch (error) {
      return ''
    }
  }

  function ensureTelegramPoller() {
    if (subs.telegram !== true || pollers.has('telegram')) return
    const stop = startTelegramPolling({
      getToken: async function () { return telegramToken() },
      intervalMs: 20_000,
    })
    pollers.set('telegram', stop)
  }

  function stopPoller(id) {
    const stop = pollers.get(id)
    if (stop !== undefined) { try { stop() } catch (error) { void error } pollers.delete(id) }
  }

  ensureTelegramPoller()

  function disposeRoutes() {
    if (typeof unsubscribe === 'function') unsubscribe()
    for (const [id, stop] of pollers) {
      try { stop() } catch (error) { void error }
      pollers.delete(id)
    }
    for (const client of sseClients) {
      try { client.end() } catch (error) { void error }
    }
    sseClients.clear()
  }

  async function handleStatus(request, response, probe) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD')
      sendJson(response, 405, { ok: false, error: '状态接口只读：GET /connector-hub/status' })
      return
    }
    const extra = {}
    try {
      const status = await registry.status()
      if (probe === 'github') extra.github_probe = await probeGithubAnonymous(registry, secrets)
      sendJson(response, 200, { ...status, ...extra, generated_at: new Date().toISOString() })
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        error: failure(error, secrets).error,
        generated_at: new Date().toISOString(),
      })
    }
  }

  /** 凭据弹窗请求：列表（不含值）。 */
  function handleCredentialRequests(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '凭据请求列表只读' })
      return
    }
    if (credentialBroker === undefined) {
      sendJson(response, 503, { ok: false, requests: [] })
      return
    }
    sendJson(response, 200, { ok: true, requests: credentialBroker.list() })
  }

  async function handleCredentialSubmit(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    if (credentialBroker === undefined) {
      sendJson(response, 503, { ok: false, error: '凭据 Broker 不可用' })
      return
    }
    const values = payload.values !== null && typeof payload.values === 'object' && !Array.isArray(payload.values)
      ? payload.values
      : {}
    const result = credentialBroker.submit(payload.id, values)
    sendJson(response, result.ok ? 200 : 400, result)
  }

  async function handleCredentialCancel(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    if (credentialBroker === undefined) {
      sendJson(response, 503, { ok: false, error: '凭据 Broker 不可用' })
      return
    }
    const result = credentialBroker.cancel(payload.id)
    sendJson(response, result.ok ? 200 : 400, result)
  }

  /** 凭据领用：列表（不含值）。 */
  function handleLeases(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '领用列表只读' })
      return
    }
    sendJson(response, 200, { ok: true, leases: listLeases() })
  }

  async function readLeaseBody(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return null
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return null
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return null
    }
    return payload
  }

  /** 创建领用：返回一次明文值，并记录 agent / purpose。 */
  async function handleLeaseCreate(request, response) {
    const payload = await readLeaseBody(request, response)
    if (payload === null) return
    const keys = Array.isArray(payload.keys) ? payload.keys.map(String) : []
    const allowed = new Set([...SECRET_KEYS, ...CUSTOM_SECRET_KEYS])
    for (const provider of registry.providers) for (const key of provider.requiredSecrets) allowed.add(key)
    for (const key of keys) {
      if (!allowed.has(key)) {
        sendJson(response, 400, { ok: false, error: '不认识的凭据名：' + key })
        return
      }
    }
    const result = createLease({ keys, agent: payload.agent, purpose: payload.purpose, ttl_seconds: payload.ttl_seconds, secrets })
    if (result.ok === true) {
      appendHubEvent({ kind: 'credential.lease', level: 'warn', message: String(payload.agent || '') + ' 领取 ' + keys.join(','), detail: String(payload.purpose || '') })
    }
    sendJson(response, result.ok === true ? 200 : 400, result)
  }

  async function handleLeaseRevoke(request, response) {
    const payload = await readLeaseBody(request, response)
    if (payload === null) return
    const result = revokeLease(payload.id)
    if (result.ok === true) appendHubEvent({ kind: 'credential.revoke', level: 'warn', message: '撤销领用 ' + String(payload.id), detail: '' })
    sendJson(response, result.ok ? 200 : 400, result)
  }

  async function handleLeaseReturn(request, response) {
    const payload = await readLeaseBody(request, response)
    if (payload === null) return
    const result = returnLease(payload.id)
    sendJson(response, result.ok ? 200 : 400, result)
  }

  /** 自定义凭据：只返回 presence，不回显值。 */
  function handleCustomCredentials(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '自定义凭据状态只读' })
      return
    }
    sendJson(response, 200, {
      ok: true,
      keys: CUSTOM_SECRET_KEYS.map(function (key) {
        return { key: key, label: ENV_LABELS[key] || key, present: typeof secrets[key] === 'string' && secrets[key] !== '' }
      }),
    })
  }

  async function handleCredentials(request, response) {
    if (String(request?.method ?? '').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '写入接口只接受 POST /connector-hub/credentials' })
      return
    }

    const origin = request.headers?.origin
    if (origin !== undefined && expectedOrigin !== '' && String(origin) !== expectedOrigin) {
      sendJson(response, 403, { ok: false, error: '拒绝跨源写入（Origin 不匹配）' })
      return
    }
    const site = request.headers?.['sec-fetch-site']
    if (site !== undefined && String(site) !== 'same-origin') {
      sendJson(response, 403, { ok: false, error: '拒绝跨站写入（Sec-Fetch-Site）' })
      return
    }
    const contentType = String(request.headers?.['content-type'] ?? '').toLowerCase()
    if (!contentType.startsWith('application/json')) {
      sendJson(response, 415, { ok: false, error: '写入接口要求 content-type: application/json' })
      return
    }

    let payload
    try {
      payload = JSON.parse(await readRequestBody(request))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON：' + failure(error, secrets).error })
      return
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      sendJson(response, 400, { ok: false, error: '请求体必须是 JSON 对象' })
      return
    }

    const allowed = new Set()
    for (const provider of registry.providers) {
      for (const key of provider.requiredSecrets) allowed.add(key)
    }
    for (const key of CUSTOM_SECRET_KEYS) allowed.add(key)

    const entries = payload.entries !== null && typeof payload.entries === 'object' && !Array.isArray(payload.entries)
      ? payload.entries
      : { [payload.key]: payload.value }

    const current = readCredentialsFile(configPath)
    const updated = []
    for (const [key, rawValue] of Object.entries(entries)) {
      if (typeof key !== 'string' || !allowed.has(key)) {
        sendJson(response, 400, { ok: false, error: '不认识的凭据名：' + String(key) })
        return
      }
      const value = rawValue === null || rawValue === undefined ? '' : String(rawValue)
      if (value.length > MAX_SECRET_LENGTH) {
        sendJson(response, 400, { ok: false, error: key + ' 超过 ' + String(MAX_SECRET_LENGTH) + ' 字符上限' })
        return
      }
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
        sendJson(response, 400, { ok: false, error: key + ' 含不可接受的控制字符' })
        return
      }
      const trimmed = value.trim()
      if (trimmed === '') delete current[key]
      else current[key] = trimmed
      updated.push(key)
    }

    try {
      writeCredentialsFile(configPath, current)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: '写入凭据文件失败：' + failure(error, secrets).error })
      return
    }

    for (const key of updated) {
      const value = current[key]
      if (typeof value === 'string' && value !== '') secrets[key] = value
      else delete secrets[key]
    }

    sendJson(response, 200, {
      ok: true,
      updated,
      config_path: configPath,
      note: '已写入且立即生效；接口不回显任何值。',
    })
  }

  /** 同源 JSON POST 的三道校验；返回错误文案或 null。 */
  function rejectedWrite(request) {
    if (String(request?.method ?? '').toUpperCase() !== 'POST') return { status: 405, error: '该接口只接受 POST', allow: 'POST' }
    const origin = request.headers?.origin
    if (origin !== undefined && expectedOrigin !== '' && String(origin) !== expectedOrigin) {
      return { status: 403, error: '拒绝跨源请求（Origin 不匹配）' }
    }
    const site = request.headers?.['sec-fetch-site']
    if (site !== undefined && String(site) !== 'same-origin') {
      return { status: 403, error: '拒绝跨站请求（Sec-Fetch-Site）' }
    }
    const contentType = String(request.headers?.['content-type'] ?? '').toLowerCase()
    if (!contentType.startsWith('application/json')) {
      return { status: 415, error: '要求 content-type: application/json' }
    }
    return null
  }

  async function readJsonBody(request) {
    const raw = await readRequestBody(request)
    if (raw.trim() === '') return {}
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  }

  /**
   * 飞书「一键创建智能体应用」：start 拿设备码 + 落地页，poll 轮询扫码结果。
   * 成功后**只**把 App ID/Secret 写进 dsh-feishu 的 0600 配置，响应里绝不回显 secret。
   */
  async function handleFeishuCreate(request, response, phase) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON：' + failure(error, secrets).error })
      return
    }

    try {
      if (phase === 'start') {
        const started = await beginFeishuRegistration({
          addons: AGENT_ADDONS,
          appName: typeof payload.appName === 'string' && payload.appName.trim() !== '' ? payload.appName.trim().slice(0, 40) : 'DSH 助手',
          appDesc: 'DeepSeek Harness 连接器中枢创建',
          createOnly: true,
          source: 'dsh-connector-hub',
          host: typeof payload.host === 'string' ? payload.host : undefined,
        })
        sendJson(response, 200, {
          ok: true,
          phase: 'start',
          verification_url: started.verification_url,
          user_code: started.user_code,
          expires_in: started.expires_in,
          interval: started.interval,
          device_code: started.device_code,
          note: '在浏览器打开链接，或在手机飞书里扫码；页面会让人直接「新建应用」，权限与机器人能力已预置。',
        })
        try {
          store.apply('feishu', 'create.start', {
            artifacts: {
              verification_url: started.verification_url,
              user_code: started.user_code,
              expires_at: new Date(Date.now() + started.expires_in * 1000).toISOString(),
            },
          })
        } catch (error) { void error }
        return
      }

      const result = await pollFeishuRegistration(payload.device_code, {
        host: typeof payload.host === 'string' ? payload.host : undefined,
      })
      if (result.status !== 'success') {
        if (result.status === 'denied' || result.status === 'expired' || result.status === 'error') {
          try {
            store.apply('feishu', 'create.failed', { error: result.error || result.status })
          } catch (error) { void error }
        }
        sendJson(response, 200, { ok: true, phase: 'poll', status: result.status, slow_down: result.slow_down === true, interval: result.interval, error: result.error || '' })
        return
      }
      const saved = saveFeishuApp({ appId: result.app_id, appSecret: result.app_secret })
      try {
        store.apply('feishu', 'create.confirmed', {
          artifacts: {
            app_id_masked: String(result.app_id).length > 12
              ? String(result.app_id).slice(0, 8) + '…' + String(result.app_id).slice(-4)
              : String(result.app_id),
          },
        })
      } catch (error) { void error }
      sendJson(response, 200, {
        ok: true,
        phase: 'poll',
        status: 'success',
        app_id: result.app_id,
        config_path: saved.config_path,
        user_info: result.user_info === null ? null : { open_id: typeof result.user_info.open_id === 'string' ? result.user_info.open_id : undefined, tenant_brand: typeof result.user_info.tenant_brand === 'string' ? result.user_info.tenant_brand : undefined },
        note: '应用已创建，App ID/Secret 已写入 dsh-feishu 配置（0600）。刷新后 feishu_status 应显示已配置。',
      })
    } catch (error) {
      sendJson(response, 502, { ok: false, error: failure(error, secrets).error })
    }
  }

  function currentOrigin(request) {
    if (expectedOrigin !== '') return expectedOrigin
    const host = String(request?.headers?.host ?? '')
    return host === '' ? '' : 'http://' + host
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }

  function sendHtml(response, statusCode, html) {
    if (response.headersSent) { response.end(); return }
    response.statusCode = statusCode
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.setHeader('cache-control', 'no-store')
    response.setHeader('x-content-type-options', 'nosniff')
    response.end(html)
  }

  /** 面板状态回收：创建了没、授权了没、回调地址是什么。只回掩码。 */
  async function handleFeishuState(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '状态接口只读' })
      return
    }
    const origin = currentOrigin(request)
    const state = readFeishuState()
    sendJson(response, 200, {
      ok: true,
      ...state,
      redirect_uri: origin === '' ? '' : origin + FEISHU_CALLBACK_PATH,
      callback_path: FEISHU_CALLBACK_PATH,
      next_step: state.authorized ? 'done' : (state.configured ? 'authorize' : 'create'),
    })
  }

  /** 发起用户身份授权（第一步已创建应用后才能用）。 */
  async function handleFeishuAuthorize(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    try {
      await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const origin = currentOrigin(request)
    if (origin === '') {
      sendJson(response, 400, { ok: false, error: '无法确定回调地址（缺少 Origin）' })
      return
    }
    const redirectUri = origin + FEISHU_CALLBACK_PATH
    try {
      const started = beginFeishuUserAuthorization({ redirectUri })
      try {
        store.apply('feishu', 'authorize.start', {
          artifacts: { authorize_url: started.authorize_url, redirect_uri: redirectUri, scope: started.scope },
        })
      } catch (error) { void error }
      sendJson(response, 200, {
        ok: true,
        authorize_url: started.authorize_url,
        redirect_uri: redirectUri,
        scope: started.scope,
        note: '在飞书完成授权后回到面板，状态会自动刷新。',
      })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 飞书回调：校验 state → 换 token → 写回 dsh-feishu 配置，返回一张结果页。 */
  async function handleFeishuCallback(request, response, url) {
    const code = url.searchParams.get('code') ?? ''
    const state = url.searchParams.get('state') ?? ''
    let result
    try {
      result = await completeFeishuUserAuthorization({ code, state })
    } catch (error) {
      result = { ok: false, message: failure(error, secrets).error }
    }
    const title = result.ok ? '飞书授权完成' : '飞书授权未完成'
    if (result.ok === true) {
      try { store.apply('feishu', 'authorize.confirmed') } catch (error) { void error }
      // 不在这里直接标 connected：凭据已就绪，但 dsh-feishu 插件需要重启才会读取配置并真正连上。
    } else {
      try { store.apply('feishu', 'authorize.failed', { error: result.message }) } catch (error) { void error }
    }
    const color = result.ok ? '#17915e' : '#d33b3b'
    const detail = result.ok
      ? '已写入 dsh-feishu 配置，可以关闭本页回到 DSH。'
      : String(result.message || '请回到 DSH 重新发起')
    sendHtml(response, result.ok ? 200 : 400,
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + escapeHtml(title) + '</title><style>'
      + 'body{margin:0;padding:56px 24px;font:14px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#f6f6f7;color:#18181b;text-align:center}'
      + 'h1{font-size:18px;margin:0 0 8px;color:' + color + '}p{margin:0;color:#71717a}'
      + '</style></head><body><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(detail) + '</p></body></html>')
  }

  async function buildSnapshot() {
    const machine = store.snapshot()
    const live = readFeishuState()
    let providers = []
    try {
      const status = await registry.status()
      providers = (status.providers || []).map(function (provider) {
        return {
          id: provider.id,
          title: provider.title,
          phase: provider.configured === true ? 'connected' : 'idle',
          configured: provider.configured === true,
          detail: provider.detail,
        }
      })
    } catch (error) { void error }
    let mcpRows = []
    try {
      const collected = await collectMcp(hubCtx)
      mcpRows = (collected.items || []).map(function (row) {
        return {
          rowId: row.rowId,
          serverName: row.serverName,
          transport: row.transport,
          enabled: row.enabled,
          phase: row.enabled === false ? 'parked' : (row.fiberPhase === 'active' ? 'connected' : 'pending'),
        }
      })
    } catch (error) { void error }
    const node = machine.connectors.feishu
    const cliPhases = {}
    for (const [name, value] of Object.entries(machine.connectors)) {
      if (!name.startsWith('cli:')) continue
      cliPhases[name.slice(4)] = { phase: value.phase, checked_at: value.checked_at || value.since, version: value.version || '' }
    }
    return {
      ok: true,
      revision: machine.revision,
      updated_at: machine.updated_at,
      machine: machine,
      cli_phases: cliPhases,
      feishu: {
        phase: node.phase,
        since: node.since,
        last_error: node.last_error,
        attempts: node.attempts,
        artifacts: node.artifacts,
        history: node.history.slice(-8),
        live: live,
        redirect_uri: expectedOrigin === '' ? '' : expectedOrigin + FEISHU_CALLBACK_PATH,
        callback_path: FEISHU_CALLBACK_PATH,
      },
      providers: providers,
      mcp: mcpRows,
      counts: {
        providers: providers.length,
        connected: providers.filter(function (item) { return item.phase === 'connected' }).length,
        mcp: mcpRows.length,
        parked: mcpRows.filter(function (item) { return item.phase === 'parked' }).length,
      },
    }
  }

  async function handleState(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '状态只读' })
      return
    }
    try {
      sendJson(response, 200, await buildSnapshot())
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 客户端触发状态迁移：只允许「确认回调已添加」与「重置」这类无副作用事件。 */
  async function handleStateEvent(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const event = String(payload.event || '')
    if (event === 'cli.check') {
      try {
        await syncCliState(store, { refresh: true, withReach: true })
      } catch (error) {
        sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
        return
      }
      sendJson(response, 200, await buildSnapshot())
      return
    }
    const allowed = ['redirect.acknowledged', 'reset']
    if (!allowed.includes(event)) {
      sendJson(response, 400, { ok: false, error: '不允许从面板触发的事件：' + event })
      return
    }
    const result = store.apply('feishu', event, {})
    if (!result.ok) {
      sendJson(response, 409, { ok: false, error: result.reason, state: await buildSnapshot() })
      return
    }
    sendJson(response, 200, await buildSnapshot())
  }

  async function handleEvents(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '事件流只读' })
      return
    }
    if (typeof response.writeHead !== 'function') {
      sendJson(response, 501, { ok: false, error: '当前载体不支持 SSE' })
      return
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    })
    response.write('retry: 3000\n\n')
    sseClients.add(response)
    try {
      response.write('data: ' + JSON.stringify({ event: { reason: 'snapshot' }, snapshot: await buildSnapshot() }) + '\n\n')
    } catch (error) { void error }
    const heartbeat = setInterval(function () {
      try { response.write(': ping\n\n') } catch (error) { void error }
    }, 15_000)
    request.on('close', function () {
      clearInterval(heartbeat)
      sseClients.delete(response)
    })
  }

  /** 凭据发现（只读）：文件存在性 / profile 名 / 环境变量名，永不返回值。 */
  async function handleEnv(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '发现接口只读' })
      return
    }
    try {
      sendJson(response, 200, await discoverCredentials())
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 凭据档案（v2）：列表只回掩码；写入需要同源 JSON + 显式 profile。 */
  async function handleCredentialStore(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '档案列表只读' })
      return
    }
    try {
      sendJson(response, 200, await listStoreMasked(configPath))
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleCredentialProfile(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const action = String(payload.action || '')
    try {
      if (action === 'save') {
        upsertProfile(configPath, { profile: payload.profile, values: payload.values })
      } else if (action === 'delete') {
        deleteProfile(configPath, payload.profile)
      } else if (action === 'clear_keys') {
        deleteProfileKeys(configPath, payload.profile, payload.keys)
      } else {
        sendJson(response, 400, { ok: false, error: '未知动作：' + action })
        return
      }
      sendJson(response, 200, Object.assign({ ok: true, action: action }, await listStoreMasked(configPath)))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleCredentialRotate(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    try {
      markRotated(configPath, payload.profile)
      sendJson(response, 200, Object.assign({ ok: true }, await listStoreMasked(configPath)))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 执行层（M5）：只读模板列表 / 运行 / 写命令 grant。 */
  async function handleExecTemplates(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '模板列表只读' })
      return
    }
    sendJson(response, 200, {
      ok: true,
      templates: Object.keys(COMMAND_TEMPLATES).map(function (vendor) {
        return { vendor: vendor, commands: COMMAND_TEMPLATES[vendor] }
      }),
      note: '只读模板默认放行；写模板需要一次性 grant（当前未开放写模板）。',
    })
  }

  async function handleExecRun(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    try {
      const result = await runScoped({
        storeFile: configPath,
        auditFile: AUDIT_FILE,
        vendor: String(payload.vendor || ''),
        templateId: String(payload.templateId || ''),
        profile: typeof payload.profile === 'string' ? payload.profile : '',
        grantId: typeof payload.grantId === 'string' ? payload.grantId : '',
      })
      sendJson(response, result.ok ? 200 : 400, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleExecGrant(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    try {
      sendJson(response, 200, issueGrant(String(payload.vendor || ''), String(payload.templateId || '')))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 厂商身份看板（M6）：只读身份，配额未接入。 */
  async function handleVendorsIdentity(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '身份接口只读' })
      return
    }
    try {
      const result = await collectIdentities({
        storeFile: configPath,
        auditFile: AUDIT_FILE,
        refresh: url.searchParams.get('refresh') === '1',
      })
      sendJson(response, 200, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 通讯通道（M7）：就绪度 + 只读连通性验证。 */
  async function handleChannels(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '通道列表只读' })
      return
    }
    try {
      const snapshot = collectChannels(configPath)
      snapshot.telegram_running = pollers.has('telegram')
      snapshot.telegram_enabled = subs.telegram === true
      snapshot.events = readEvents().events.length
      snapshot.event_url = expectedOrigin === '' ? CHANNEL_EVENT_PREFIX : expectedOrigin + CHANNEL_EVENT_PREFIX
      sendJson(response, 200, snapshot)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleChannelVerify(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const id = String(payload.id || '')
    try {
      const result = await verifyChannel(id, configPath, { force: true })
      sendJson(response, result.ok ? 200 : 400, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 通道：发送固定测试消息 / 事件收件箱 / Telegram 订阅 / 入站 webhook。 */
  async function handleChannelTest(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    try {
      const result = await sendTestMessage(String(payload.id || ''), configPath, { auditFile: AUDIT_FILE })
      sendJson(response, result.ok ? 200 : 400, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleChannelEvents(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '事件列表只读' })
      return
    }
    const data = readEvents()
    sendJson(response, 200, {
      ok: true,
      events: data.events.slice().reverse(),
      telegram_running: pollers.has('telegram'),
      telegram_enabled: subs.telegram === true,
    })
  }

  async function handleChannelSubscribe(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const id = String(payload.id || '')
    const action = String(payload.action || '')
    if (id !== 'telegram') {
      sendJson(response, 400, { ok: false, error: '当前只支持 Telegram 长轮询订阅；飞书请把事件地址配到开放平台' })
      return
    }
    if (action !== 'start' && action !== 'stop') {
      sendJson(response, 400, { ok: false, error: 'action 必须是 start / stop' })
      return
    }
    subs = { telegram: action === 'start' }
    writeSubs(subs)
    if (subs.telegram === true) {
      if (telegramToken() === '') {
        subs = { telegram: false }
        writeSubs(subs)
        sendJson(response, 400, { ok: false, error: '缺少 TELEGRAM_BOT_TOKEN，请在凭据档案或环境变量里配置' })
        return
      }
      ensureTelegramPoller()
    } else {
      stopPoller('telegram')
    }
    sendJson(response, 200, { ok: true, telegram_enabled: subs.telegram, telegram_running: pollers.has('telegram') })
  }

  async function handleChannelWebhook(request, response, url) {
    if (String(request?.method ?? 'POST').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '入站事件只接受 POST' })
      return
    }
    const id = url.pathname.slice(CHANNEL_EVENT_PREFIX.length)
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (id === 'feishu') {
      let verificationToken = ''
      try {
        const channel = CHANNELS.find(function (item) { return item.id === 'feishu' })
        const resolved = resolveChannelValues(channel, configPath, {})
        verificationToken = typeof resolved.values.FEISHU_VERIFICATION_TOKEN === 'string' ? resolved.values.FEISHU_VERIFICATION_TOKEN : ''
      } catch (error) { void error }
      const result = handleFeishu(body, { verificationToken: verificationToken })
      if (result.event !== undefined) appendEvent(result.event)
      sendJson(response, result.status, result.body)
      return
    }
    appendEvent({ channel: id.slice(0, 40), kind: 'webhook', text: '收到 webhook（未校验签名）', sender: '', chat_id: '' })
    sendJson(response, 200, { ok: true, note: '已记录；该通道的签名/解密校验尚未实现' })
  }

  /** 云厂商闭环（M8）：安装 → 登录 → 验证 → 档案 → 就绪。 */
  /** 产品目录：厂商 → 产品（CLI 状态 / 控制台 / 可查询模板）。只读。 */
  async function handleProducts(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '产品目录只读' })
      return
    }
    try {
      const toolkit = await collectToolkit({ refresh: String(url.searchParams.get('refresh') || '') === '1' })
      const store = loadStore(configPath)
      const cliById = new Map((Array.isArray(toolkit.cli) ? toolkit.cli : []).map(function (entry) { return [entry.id, entry] }))
      let count = 0
      const vendors = PRODUCT_VENDORS.map(function (vendor) {
        return Object.assign({}, vendor, {
          products: vendor.products.map(function (product) {
            const cli = cliById.get(product.cliBin)
            const detected = cli && cli.detected ? cli.detected : {}
            const installed = detected.installed === true
            const authStatus = detected.auth && detected.auth.status ? detected.auth.status : 'unknown'
            const vendorId = product.query ? product.query.vendor : product.cliBin
            const profileId = vendorId + ':default'
            const profile = store.profiles[profileId]
            const profileReady = profile !== undefined && Object.keys(profile).length > 0
            const actionVendor = ACTIONS[vendorId + ':install'] !== undefined || ACTIONS[vendorId + ':login'] !== undefined ? vendorId : product.cliBin
            const state = installed === false ? 'cli_absent' : (authStatus === 'needs_login' && !profileReady ? 'needs_login' : 'ready')
            count += 1
            return Object.assign({}, product, {
              state: state,
              cli: {
                bin: product.cliBin,
                name: cli ? cli.name : product.cliBin,
                name_zh: cli ? cli.name_zh : '',
                installed: installed,
                version: detected.version ? String(detected.version) : '',
                auth: authStatus,
                envKeys: cli && Array.isArray(cli.envKeys) ? cli.envKeys.slice() : [],
                action_vendor: actionVendor,
                actions: {
                  install: ACTIONS[actionVendor + ':install'] !== undefined,
                  login: ACTIONS[actionVendor + ':login'] !== undefined,
                },
              },
              profile: { id: profileId, ready: profileReady },
              query: product.query ? Object.assign({}, product.query, {
                available: installed && (authStatus !== 'needs_login' || profileReady),
              }) : null,
            })
          }),
        })
      })
      sendJson(response, 200, { ok: true, count: count, vendors: vendors })
    } catch (error) {
      sendJson(response, 200, { ok: false, count: 0, vendors: [], error: failure(error, secrets).error })
    }
  }

  /** 产品资源查询：执行只读模板并把输出解析成结构化卡片。 */
  async function handleProductResources(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const productId = String(payload.productId || '')
    let found = null
    for (const vendor of PRODUCT_VENDORS) {
      const product = vendor.products.find(function (item) { return item.id === productId })
      if (product !== undefined) { found = product; break }
    }
    if (found === null) {
      sendJson(response, 404, { ok: false, error: '未知产品：' + productId })
      return
    }
    if (found.query === undefined) {
      sendJson(response, 400, { ok: false, error: '该产品没有只读资源查询' })
      return
    }
    try {
      let profile = typeof payload.profile === 'string' ? payload.profile : ''
      if (profile === '') {
        const store = loadStore(configPath)
        const preferred = found.query.vendor + ':default'
        if (store.profiles[preferred] !== undefined) profile = preferred
        else {
          const fallback = Object.keys(store.profiles).find(function (key) { return key.indexOf(found.query.vendor + ':') === 0 })
          if (fallback !== undefined) profile = fallback
        }
      }
      const result = await runScoped({
        storeFile: configPath,
        auditFile: AUDIT_FILE,
        vendor: found.query.vendor,
        templateId: found.query.templateId,
        profile: profile,
      })
      if (result.ok !== true) {
        sendJson(response, 400, result)
        return
      }
      const structured = parseResources(found.query.templateId, result.stdout)
      sendJson(response, 200, {
        ok: true,
        product_id: productId,
        template: found.query.templateId,
        structured: structured,
        raw: { exit_code: result.exit_code, elapsed_ms: result.elapsed_ms, stderr: result.stderr || '' },
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 测试 SaaS 连接器：只读 whoami，不写数据。 */
  async function handleProviderTest(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const id = String(payload.id || '')
    if (['github', 'gitee', 'tailscale', 'dropbox', 'baidu'].indexOf(id) === -1) {
      sendJson(response, 400, { ok: false, error: '未知连接器：' + id })
      return
    }
    try {
      const result = await probeProvider(id, secrets)
      appendHubEvent({
        kind: 'provider.test',
        level: result.ok === true ? 'info' : 'error',
        message: String(id) + (result.ok === true ? ' 测试通过' : ' 测试失败'),
        detail: String(result.error || ''),
      })
      sendJson(response, 200, Object.assign({ provider: id }, result))
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 环境依赖盘点（M1 只读）：版本 / 路径 / 状态 / 是否受管。 */
  async function handleDeps(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '依赖盘点只读' })
      return
    }
    try {
      const result = await collectDeps({ refresh: String(url.searchParams.get('refresh') || '') === '1' })
      sendJson(response, 200, result)
    } catch (error) {
      sendJson(response, 200, { ok: false, items: [], error: failure(error, secrets).error })
    }
  }

  /** 依赖安装/升级：只允许目录内、非受管依赖，走 M9 动作执行器。 */
  async function handleDepsRun(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const id = String(payload.id || '')
    const kind = String(payload.kind || '')
    const plan = planDepAction(id, kind)
    if (plan.ok !== true) {
      sendJson(response, 400, { ok: false, error: plan.error })
      return
    }
    try {
      const deps = await collectDeps({})
      const item = (deps.items || []).find(function (entry) { return entry.id === id })
      if (item === undefined) {
        sendJson(response, 404, { ok: false, error: '未知依赖：' + id })
        return
      }
      if (item.managed === true) {
        sendJson(response, 400, { ok: false, error: '受管运行时只读，不允许安装/升级：' + id })
        return
      }
      const result = runAction({ vendor: plan.vendor, kind: plan.kind, auditFile: AUDIT_FILE })
      sendJson(response, result.ok ? 200 : 400, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 依赖 smoke 验证：单个或全部（只读命令）。 */
  async function handleDepsVerify(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    try {
      const id = String(payload.id || '')
      if (id !== '') {
        const result = await verifyDep(id)
        appendHubEvent({
          kind: 'deps.verify',
          level: result.ok === true ? 'info' : 'error',
          message: id + (result.ok === true ? ' 验证通过' : ' 验证失败'),
          detail: String(result.error || result.output || ''),
        })
        sendJson(response, 200, { ok: result.ok, results: [result] })
        return
      }
      const results = []
      for (const spec of DEP_CATALOG) results.push(await verifyDep(spec.id))
      appendHubEvent({
        kind: 'deps.verify',
        level: results.every(function (item) { return item.ok }) ? 'info' : 'warn',
        message: '验证全部：' + String(results.filter(function (item) { return item.ok }).length) + '/' + String(results.length) + ' 通过',
        detail: '',
      })
      sendJson(response, 200, { ok: results.every(function (item) { return item.ok }), results: results })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 推荐 MCP 目录：生成补丁（只读文本）。 */
  async function handleMcpPatch(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '补丁生成只读' })
      return
    }
    const entry = findCatalogEntry(String(url.searchParams.get('entryId') || ''))
    if (entry === null) {
      sendJson(response, 404, { ok: false, error: '未知 MCP 条目' })
      return
    }
    try {
      const patch = buildMcpPatch(entry, { secrets })
      sendJson(response, patch.ok ? 200 : 400, patch)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 推荐 MCP 目录：创建会话，让 agent 应用补丁。 */
  async function handleMcpApply(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const entry = findCatalogEntry(String(payload.entryId || ''))
    if (entry === null) {
      sendJson(response, 404, { ok: false, error: '未知 MCP 条目' })
      return
    }
    let patch
    try {
      patch = buildMcpPatch(entry, { secrets })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
      return
    }
    if (patch.ok !== true) {
      sendJson(response, 400, patch)
      return
    }
    if (sessionController === undefined || typeof sessionController.create !== 'function' || typeof sessionController.prompt !== 'function') {
      sendJson(response, 501, { ok: false, error: '当前 Host 未提供 sessionController，无法创建会话' })
      return
    }
    try {
      const created = await sessionController.create({})
      const sessionId = String(created && created.sessionId !== undefined ? created.sessionId : '')
      if (sessionId === '') throw new Error('创建会话失败：未返回 sessionId')
      await sessionController.prompt({
        requestId: randomUUID(),
        sessionId: sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: buildApplyPrompt(entry, patch.patch) }],
      })
      appendHubEvent({
        kind: 'mcp.apply',
        level: 'info',
        message: String(entry.id) + ' 已创建应用会话',
        detail: sessionId,
      })
      sendJson(response, 200, {
        ok: true,
        session_id: sessionId,
        entry_id: entry.id,
        note: '已创建会话并注入 patch；在左侧会话里确认执行。',
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 推荐技能：创建会话，让 agent 按指引安装（不直接执行安装脚本）。 */
  async function handleSkillInstall(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const skill = findSkill(payload.skillId)
    if (skill === null) {
      sendJson(response, 404, { ok: false, error: '未知技能：' + String(payload.skillId || '') })
      return
    }
    if (sessionController === undefined || typeof sessionController.create !== 'function' || typeof sessionController.prompt !== 'function') {
      sendJson(response, 501, { ok: false, error: '当前 Host 未提供 sessionController，无法创建会话' })
      return
    }
    try {
      const created = await sessionController.create({})
      const sessionId = String(created && created.sessionId !== undefined ? created.sessionId : '')
      if (sessionId === '') throw new Error('创建会话失败：未返回 sessionId')
      await sessionController.prompt({
        requestId: randomUUID(),
        sessionId: sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: buildSkillInstallPrompt(skill) }],
      })
      appendHubEvent({
        kind: 'skill.install',
        level: 'info',
        message: String(skill.id) + ' 已创建安装会话',
        detail: sessionId,
      })
      sendJson(response, 200, {
        ok: true,
        session_id: sessionId,
        skill_id: skill.id,
        note: '已创建会话；在左侧会话里确认安装步骤。',
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function readOfficeWrite(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return null
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return null
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return null
    }
    return payload
  }

  /** 原生智能表：公式校验（只读）。 */
  async function handleNativeFormula(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '公式校验只接受 POST' })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const result = validateFormula(String(payload.expression || ''))
    sendJson(response, 200, { ok: true, valid: result.ok === true, error: result.ok === true ? '' : result.error })
  }

  /** 原生智能表：批量删除记录。 */
  async function handleNativeBulk(request, response, tableId) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'DELETE') {
      response.setHeader('allow', 'DELETE')
      sendJson(response, 405, { ok: false, error: '批量删除只接受 DELETE' })
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      const table = deleteRecords(undefined, tableId, payload.ids)
      appendHubEvent({ kind: 'office.native.record.bulkDelete', level: 'warn', message: '批量删除记录', detail: tableId })
      sendJson(response, 200, { ok: true, table: table })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：字段上下移动。 */
  async function handleNativeFieldMove(request, response, tableId, fieldKey) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '字段移动只接受 POST' })
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      sendJson(response, 200, { ok: true, table: moveField(undefined, tableId, fieldKey, payload.dir) })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：备份/恢复/JSON 导出导入。 */
  async function handleNativeMaintenance(request, response, action) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    try {
      if (action === 'export' && method === 'GET') {
        sendJson(response, 200, { ok: true, data: exportStore() })
        return
      }
      if (action === 'backups' && method === 'GET') {
        sendJson(response, 200, { ok: true, backups: listBackups() })
        return
      }
      if (method !== 'POST') {
        response.setHeader('allow', action === 'export' || action === 'backups' ? 'GET' : 'POST')
        sendJson(response, 405, { ok: false, error: '不支持的方法' })
        return
      }
      const payload = await readOfficeWrite(request, response)
      if (payload === null) return
      if (action === 'backup') {
        const result = backupStore()
        appendHubEvent({ kind: 'office.native.backup', level: 'info', message: '备份 ' + result.name, detail: '' })
        sendJson(response, 200, { ok: true, backup: result })
        return
      }
      if (action === 'restore') {
        const result = restoreBackup(undefined, payload.name)
        appendHubEvent({ kind: 'office.native.restore', level: 'warn', message: '恢复备份 ' + String(payload.name), detail: '' })
        sendJson(response, 200, result)
        return
      }
      if (action === 'import-json') {
        const result = importStore(undefined, payload.data)
        appendHubEvent({ kind: 'office.native.importJson', level: 'warn', message: '导入整库 JSON', detail: String(result.imported) })
        sendJson(response, 200, result)
        return
      }
      sendJson(response, 404, { ok: false, error: '未知操作' })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：列表/建表。 */
  async function handleNativeTables(request, response) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method === 'GET') {
      try {
        sendJson(response, 200, { ok: true, tables: listTables() })
      } catch (error) {
        sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
      }
      return
    }
    if (method !== 'POST') {
      response.setHeader('allow', 'GET, POST')
      sendJson(response, 405, { ok: false, error: '不支持的方法' })
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      const table = createTable({ templateId: payload.templateId, name: payload.name })
      appendHubEvent({ kind: 'office.native.create', level: 'info', message: '建表 ' + table.name, detail: table.id })
      sendJson(response, 200, { ok: true, table: table })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：单表/记录操作。 */
  async function handleNativeTable(request, response, tableId, recordId) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method === 'GET') {
      try {
        sendJson(response, 200, { ok: true, table: getTable(undefined, tableId) })
      } catch (error) {
        sendJson(response, 404, { ok: false, error: failure(error, secrets).error })
      }
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      if (method === 'POST' && recordId === undefined) {
        const table = addRecord(undefined, tableId, payload.values)
        appendHubEvent({ kind: 'office.native.record.create', level: 'info', message: '新增记录', detail: tableId })
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      if (method === 'PATCH' && recordId !== undefined) {
        const table = updateRecord(undefined, tableId, recordId, payload.values)
        appendHubEvent({ kind: 'office.native.record.update', level: 'info', message: '更新记录 ' + recordId, detail: tableId })
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      if (method === 'DELETE' && recordId !== undefined) {
        const table = deleteRecord(undefined, tableId, recordId)
        appendHubEvent({ kind: 'office.native.record.delete', level: 'warn', message: '删除记录 ' + recordId, detail: tableId })
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      if (method === 'DELETE' && recordId === undefined) {
        deleteTable(undefined, tableId)
        appendHubEvent({ kind: 'office.native.drop', level: 'warn', message: '删除表 ' + tableId, detail: '' })
        sendJson(response, 200, { ok: true, id: tableId })
        return
      }
      response.setHeader('allow', 'GET, POST, PATCH, DELETE')
      sendJson(response, 405, { ok: false, error: '不支持的方法' })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：字段 CRUD。 */
  async function handleNativeField(request, response, tableId, fieldKey) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      if (method === 'POST' && fieldKey === undefined) {
        const table = addField(undefined, tableId, payload)
        appendHubEvent({ kind: 'office.native.field.create', level: 'info', message: '新增字段', detail: tableId })
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      if (method === 'PATCH' && fieldKey !== undefined) {
        const table = updateField(undefined, tableId, fieldKey, payload)
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      if (method === 'DELETE' && fieldKey !== undefined) {
        const table = deleteField(undefined, tableId, fieldKey)
        appendHubEvent({ kind: 'office.native.field.delete', level: 'warn', message: '删除字段 ' + fieldKey, detail: tableId })
        sendJson(response, 200, { ok: true, table: table })
        return
      }
      response.setHeader('allow', 'POST, PATCH, DELETE')
      sendJson(response, 405, { ok: false, error: '不支持的方法' })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：视图筛选/排序。 */
  async function handleNativeView(request, response, tableId, viewName) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'PATCH') {
      response.setHeader('allow', 'PATCH')
      sendJson(response, 405, { ok: false, error: '视图更新只接受 PATCH' })
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      const table = updateView(undefined, tableId, viewName, { filters: payload.filters, sort: payload.sort })
      sendJson(response, 200, { ok: true, table: table })
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：服务端查询（只读）。 */
  async function handleNativeQuery(request, response, tableId, mode) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '查询只接受 POST' })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    try {
      if (mode === 'aggregate') sendJson(response, 200, Object.assign({ ok: true }, aggregateTable(undefined, tableId, { groupBy: payload.groupBy, metrics: payload.metrics })))
      else sendJson(response, 200, Object.assign({ ok: true }, queryTable(undefined, tableId, { filters: payload.filters, sort: payload.sort, page: payload.page, pageSize: payload.pageSize })))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：视图新建/删除。 */
  async function handleNativeViews(request, response, tableId, viewName) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method === 'POST' && viewName === undefined) {
      const payload = await readOfficeWrite(request, response)
      if (payload === null) return
      try {
        sendJson(response, 200, { ok: true, table: createView(undefined, tableId, payload) })
      } catch (error) {
        sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
      }
      return
    }
    if (method === 'DELETE' && viewName !== undefined) {
      const payload = await readOfficeWrite(request, response)
      if (payload === null) return
      try {
        sendJson(response, 200, { ok: true, table: deleteView(undefined, tableId, viewName) })
      } catch (error) {
        sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
      }
      return
    }
    response.setHeader('allow', 'POST, DELETE, PATCH')
    sendJson(response, 405, { ok: false, error: '不支持的方法' })
  }

  /** 原生智能表：CSV 导入。 */
  async function handleNativeImport(request, response, tableId) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'POST') {
      response.setHeader('allow', 'POST')
      sendJson(response, 405, { ok: false, error: '导入只接受 POST' })
      return
    }
    const payload = await readOfficeWrite(request, response)
    if (payload === null) return
    try {
      const result = importCsv(undefined, tableId, payload.csv, { mapping: payload.mapping })
      appendHubEvent({ kind: 'office.native.import', level: 'info', message: '导入 ' + String(result.imported) + ' 行', detail: tableId })
      sendJson(response, 200, Object.assign({ ok: true }, result))
    } catch (error) {
      sendJson(response, 400, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 原生智能表：CSV 导出。 */
  function handleNativeExport(request, response, tableId) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '导出只读' })
      return
    }
    try {
      const table = getTable(undefined, tableId)
      response.statusCode = 200
      response.setHeader('content-type', 'text/csv; charset=utf-8')
      response.setHeader('content-disposition', 'attachment; filename="' + encodeURIComponent(table.name) + '.csv"')
      response.end('\uFEFF' + tableToCsv(table))
    } catch (error) {
      sendJson(response, 404, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 办公管理：智能表引擎目录。 */
  function handleOffice(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '智能表目录只读' })
      return
    }
    sendJson(response, 200, officeCatalog())
  }

  /** 办公管理：生成可复制的通用 schema。 */
  function handleOfficeSchema(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: 'schema 生成只读' })
      return
    }
    const result = buildPortableSchema(
      String(url.searchParams.get('templateId') || ''),
      String(url.searchParams.get('engineId') || ''),
    )
    sendJson(response, result.ok ? 200 : 400, result)
  }

  /** 运维：版本清单。 */
  async function handleOpsVersions(request, response) {
    try {
      const info = await collectVersionInfo({ hubVersion: HUB_VERSION })
      sendJson(response, 200, info)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 运维：审计 + 操作事件 + 通道事件统一日志流。 */
  function handleOpsLogs(request, response, url) {
    try {
      const result = readAllLogs({
        auditFile: AUDIT_FILE,
        eventsFile: EVENTS_FILE_DEFAULT,
        source: url.searchParams.get('source'),
        limit: url.searchParams.get('limit'),
        query: url.searchParams.get('query'),
        status: url.searchParams.get('status'),
      })
      sendJson(response, 200, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 运维：清理审计日志（轮转，不删除）。 */
  async function handleOpsLogsClear(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    const result = rotateAuditLog(AUDIT_FILE, { confirm: payload.confirm === true })
    sendJson(response, result.ok ? 200 : 400, result)
  }

  async function handleVendorsFlow(request, response, url) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '闭环接口只读' })
      return
    }
    try {
      const data = await collectVendorFlows({
        storeFile: configPath,
        auditFile: AUDIT_FILE,
        refresh: url.searchParams.get('refresh') === '1',
      })
      sendJson(response, 200, data)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 动作执行器（M9）：安装/登录，白名单 + 显式确认 + 后台任务。 */
  async function handleActions(request, response) {
    if (String(request?.method ?? 'GET').toUpperCase() !== 'GET') {
      response.setHeader('allow', 'GET')
      sendJson(response, 405, { ok: false, error: '动作列表只读' })
      return
    }
    sendJson(response, 200, {
      ok: true,
      actions: listActions().map(function (action) {
        return Object.assign({}, action, {
          status_label: labelStatus(action.status),
          kind_label: labelAction(action.kind),
        })
      }),
    })
  }

  async function handleActionRun(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    try {
      const result = runAction({
        vendor: String(payload.vendor || ''),
        kind: String(payload.kind || ''),
        auditFile: AUDIT_FILE,
      })
      sendJson(response, result.ok ? 200 : 400, result)
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  /** 激活专家：创建新会话并注入该专家的 Prompt（仅限库内 id）。 */
  async function handleExpertActivate(request, response) {
    const rejected = rejectedWrite(request)
    if (rejected !== null) {
      if (rejected.allow !== undefined) response.setHeader('allow', rejected.allow)
      sendJson(response, rejected.status, { ok: false, error: rejected.error })
      return
    }
    let payload
    try {
      payload = await readJsonBody(request)
    } catch (error) {
      sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' })
      return
    }
    if (payload.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '需要显式确认（confirm:true）' })
      return
    }
    const expert = findExpert(payload.expertId)
    if (expert === null) {
      sendJson(response, 400, { ok: false, error: '未知专家：' + String(payload.expertId || '') })
      return
    }
    if (sessionController === undefined || typeof sessionController.create !== 'function' || typeof sessionController.prompt !== 'function') {
      sendJson(response, 501, { ok: false, error: '当前 Host 未提供 sessionController，无法创建会话' })
      return
    }
    try {
      const created = await sessionController.create({})
      const sessionId = String(created && created.sessionId !== undefined ? created.sessionId : '')
      if (sessionId === '') throw new Error('创建会话失败：未返回 sessionId')
      await sessionController.prompt({
        requestId: randomUUID(),
        sessionId: sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: expert.prompt }],
      })
      sendJson(response, 200, {
        ok: true,
        expert: { id: expert.id, name: expert.name },
        session_id: sessionId,
        note: '已创建会话并注入 Prompt；在左侧会话列表打开即可。',
      })
    } catch (error) {
      sendJson(response, 500, { ok: false, error: failure(error, secrets).error })
    }
  }

  async function handleLibrary(request, response, pathname) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD')
      sendJson(response, 405, { ok: false, error: '这三条是只读接口：GET ' + pathname })
      return
    }
    try {
      let result
      if (pathname === EXPERTS_PATH) {
        result = await collectExperts(hubCtx)
        result.recommended = ALL_EXPERTS.map(function (expert) {
          return Object.assign({}, expert, {
            tags_display: expert.tags.map(function (tag) {
              const label = TAG_LABELS[tag]
              return label === undefined ? tag : tag + '（' + label + '）'
            }),
          })
        })
        result.sources = EXPERT_SOURCES
        result.builtin_count = EXPERT_LIBRARY.length
        result.imported_count = IMPORTED_EXPERTS.length
        result.imported_at = EXPERT_IMPORTED_AT
      } else if (pathname === SKILLS_PATH) {
        // 不传 cwd：面板要的是「全部可用技能」，不绑定某个项目目录。
        result = await collectSkills(hubCtx)
        result.recommended = SKILL_CATALOG
      } else {
        result = await collectMcp(hubCtx)
        result.items = (Array.isArray(result.items) ? result.items : []).map(function (item) {
          return Object.assign({}, item, { name_zh: labelMcpRow(item.serverName) })
        })
      }
      sendJson(response, 200, { ...result, generated_at: new Date().toISOString() })
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        available: false,
        items: [],
        note: failure(error, secrets).error,
        generated_at: new Date().toISOString(),
      })
    }
  }

  async function handleToolkit(request, response, url) {
    const method = String(request?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD')
      sendJson(response, 405, { ok: false, error: '工具集接口只读：GET ' + TOOLKIT_PATH })
      return
    }
    try {
      const result = await collectToolkit({ refresh: url.searchParams.get('refresh') === '1' })
      sendJson(response, 200, { ...result, generated_at: new Date().toISOString() })
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        cli: [],
        mcp: [],
        note: failure(error, secrets).error,
        generated_at: new Date().toISOString(),
      })
    }
  }

  return async function handleConnectorHub(request, response) {
    let url
    try {
      url = new URL(String(request?.url ?? '/'), 'http://127.0.0.1')
    } catch {
      sendJson(response, 400, { ok: false, error: '请求 URL 不合法' })
      return
    }
    if (url.pathname === STATUS_PATH) {
      await handleStatus(request, response, url.searchParams.get('probe'))
      return
    }
    if (url.pathname === TOOLKIT_PATH) {
      await handleToolkit(request, response, url)
      return
    }
    if (url.pathname === CREDENTIAL_REQUESTS_PATH) {
      handleCredentialRequests(request, response)
      return
    }
    if (url.pathname === CREDENTIAL_SUBMIT_PATH) {
      await handleCredentialSubmit(request, response)
      return
    }
    if (url.pathname === CREDENTIAL_CANCEL_PATH) {
      await handleCredentialCancel(request, response)
      return
    }
    if (url.pathname === LEASES_PATH) {
      if (String(request?.method ?? 'GET').toUpperCase() === 'POST') await handleLeaseCreate(request, response)
      else handleLeases(request, response)
      return
    }
    if (url.pathname === LEASE_REVOKE_PATH) {
      await handleLeaseRevoke(request, response)
      return
    }
    if (url.pathname === LEASE_RETURN_PATH) {
      await handleLeaseReturn(request, response)
      return
    }
    if (url.pathname === CRED_CUSTOM_PATH) {
      handleCustomCredentials(request, response)
      return
    }
    if (url.pathname === CREDENTIALS_PATH) {
      await handleCredentials(request, response)
      return
    }
    if (url.pathname === FEISHU_START_PATH) {
      await handleFeishuCreate(request, response, 'start')
      return
    }
    if (url.pathname === FEISHU_POLL_PATH) {
      await handleFeishuCreate(request, response, 'poll')
      return
    }
    if (url.pathname === FEISHU_STATE_PATH) {
      await handleFeishuState(request, response)
      return
    }
    if (url.pathname === FEISHU_AUTHORIZE_PATH) {
      await handleFeishuAuthorize(request, response)
      return
    }
    if (url.pathname === FEISHU_CALLBACK_PATH) {
      await handleFeishuCallback(request, response, url)
      return
    }
    if (url.pathname === STATE_PATH) {
      await handleState(request, response)
      return
    }
    if (url.pathname === STATE_EVENT_PATH) {
      await handleStateEvent(request, response)
      return
    }
    if (url.pathname === EVENTS_PATH) {
      await handleEvents(request, response)
      return
    }
    if (url.pathname === ENV_PATH) {
      await handleEnv(request, response)
      return
    }
    if (url.pathname === CRED_STORE_PATH) {
      await handleCredentialStore(request, response)
      return
    }
    if (url.pathname === CRED_PROFILE_PATH) {
      await handleCredentialProfile(request, response)
      return
    }
    if (url.pathname === CRED_ROTATE_PATH) {
      await handleCredentialRotate(request, response)
      return
    }
    if (url.pathname === EXEC_TEMPLATES_PATH) {
      await handleExecTemplates(request, response)
      return
    }
    if (url.pathname === EXEC_RUN_PATH) {
      await handleExecRun(request, response)
      return
    }
    if (url.pathname === EXEC_GRANT_PATH) {
      await handleExecGrant(request, response)
      return
    }
    if (url.pathname === VENDORS_IDENTITY_PATH) {
      await handleVendorsIdentity(request, response, url)
      return
    }
    if (url.pathname === PRODUCT_RESOURCES_PATH) {
      await handleProductResources(request, response)
      return
    }
    if (url.pathname === PRODUCTS_PATH) {
      await handleProducts(request, response, url)
      return
    }
    if (url.pathname === VENDORS_FLOW_PATH) {
      await handleVendorsFlow(request, response, url)
      return
    }
    if (url.pathname === ACTIONS_PATH) {
      await handleActions(request, response)
      return
    }
    if (url.pathname === ACTIONS_RUN_PATH) {
      await handleActionRun(request, response)
      return
    }
    if (url.pathname === CHANNELS_PATH) {
      await handleChannels(request, response)
      return
    }
    if (url.pathname === CHANNEL_VERIFY_PATH) {
      await handleChannelVerify(request, response)
      return
    }
    if (url.pathname === CHANNEL_TEST_PATH) {
      await handleChannelTest(request, response)
      return
    }
    if (url.pathname === CHANNEL_EVENTS_PATH) {
      await handleChannelEvents(request, response)
      return
    }
    if (url.pathname === CHANNEL_SUBSCRIBE_PATH) {
      await handleChannelSubscribe(request, response)
      return
    }
    if (url.pathname.startsWith(CHANNEL_EVENT_PREFIX)) {
      await handleChannelWebhook(request, response, url)
      return
    }
    if (url.pathname === EXPERTS_ACTIVATE_PATH) {
      await handleExpertActivate(request, response)
      return
    }
    if (url.pathname.indexOf(OFFICE_NATIVE_PATH + '/') === 0) {
      const maintenance = /^\/(export|backup|backups|restore|import-json)$/.exec(url.pathname.slice(OFFICE_NATIVE_PATH.length))
      if (maintenance !== null) {
        await handleNativeMaintenance(request, response, maintenance[1])
        return
      }
    }
    if (url.pathname === OFFICE_NATIVE_PATH + '/validate-formula') {
      await handleNativeFormula(request, response)
      return
    }
    if (url.pathname === OFFICE_NATIVE_PATH) {
      await handleNativeTables(request, response)
      return
    }
    if (url.pathname.indexOf(OFFICE_NATIVE_TABLES_PATH + '/') === 0) {
      const rest = url.pathname.slice((OFFICE_NATIVE_TABLES_PATH + '/').length)
      const fieldMatch = /^([^/]+)\/fields(?:\/([^/]+))?$/.exec(rest)
      if (fieldMatch !== null) {
        await handleNativeField(request, response, decodeURIComponent(fieldMatch[1]), fieldMatch[2] === undefined ? undefined : decodeURIComponent(fieldMatch[2]))
        return
      }
      const viewMatch = /^([^/]+)\/views(?:\/([^/]+))?$/.exec(rest)
      if (viewMatch !== null) {
        const viewName = viewMatch[2] === undefined ? undefined : decodeURIComponent(viewMatch[2])
        if (String(request?.method ?? 'GET').toUpperCase() === 'PATCH' && viewName !== undefined) {
          await handleNativeView(request, response, decodeURIComponent(viewMatch[1]), viewName)
        } else {
          await handleNativeViews(request, response, decodeURIComponent(viewMatch[1]), viewName)
        }
        return
      }
      const queryMatch = /^([^/]+)\/(query|aggregate)$/.exec(rest)
      if (queryMatch !== null) {
        await handleNativeQuery(request, response, decodeURIComponent(queryMatch[1]), queryMatch[2])
        return
      }
      const importMatch = /^([^/]+)\/import$/.exec(rest)
      if (importMatch !== null) {
        await handleNativeImport(request, response, decodeURIComponent(importMatch[1]))
        return
      }
      const exportMatch = /^([^/]+)\/export\.csv$/.exec(rest)
      if (exportMatch !== null) {
        handleNativeExport(request, response, decodeURIComponent(exportMatch[1]))
        return
      }
      const bulkMatch = /^([^/]+)\/records$/.exec(rest)
      if (bulkMatch !== null) {
        await handleNativeBulk(request, response, decodeURIComponent(bulkMatch[1]))
        return
      }
      const moveMatch = /^([^/]+)\/fields\/([^/]+)\/move$/.exec(rest)
      if (moveMatch !== null) {
        await handleNativeFieldMove(request, response, decodeURIComponent(moveMatch[1]), decodeURIComponent(moveMatch[2]))
        return
      }
      const match = /^([^/]+)(?:\/records\/([^/]+))?$/.exec(rest)
      if (match !== null) {
        await handleNativeTable(request, response, decodeURIComponent(match[1]), match[2] === undefined ? undefined : decodeURIComponent(match[2]))
        return
      }
    }
    if (url.pathname === OFFICE_PATH) {
      handleOffice(request, response)
      return
    }
    if (url.pathname === OFFICE_SCHEMA_PATH) {
      handleOfficeSchema(request, response, url)
      return
    }
    if (url.pathname === OPS_VERSIONS_PATH) {
      await handleOpsVersions(request, response)
      return
    }
    if (url.pathname === OPS_LOGS_PATH) {
      handleOpsLogs(request, response, url)
      return
    }
    if (url.pathname === OPS_LOGS_CLEAR_PATH) {
      await handleOpsLogsClear(request, response)
      return
    }
    if (url.pathname === DEPS_VERIFY_PATH) {
      await handleDepsVerify(request, response)
      return
    }
    if (url.pathname === DEPS_RUN_PATH) {
      await handleDepsRun(request, response)
      return
    }
    if (url.pathname === DEPS_PATH) {
      await handleDeps(request, response, url)
      return
    }
    if (url.pathname === PROVIDER_TEST_PATH) {
      await handleProviderTest(request, response)
      return
    }
    if (url.pathname === MCP_PATCH_PATH) {
      await handleMcpPatch(request, response, url)
      return
    }
    if (url.pathname === MCP_APPLY_PATH) {
      await handleMcpApply(request, response)
      return
    }
    if (url.pathname === MCP_TEST_PATH) {
      await handleMcpTest(request, response)
      return
    }
    if (url.pathname === MCP_TOGGLE_PATH) {
      await handleMcpToggle(request, response)
      return
    }
    if (url.pathname === SKILLS_INSTALL_PATH) {
      await handleSkillInstall(request, response)
      return
    }
    if (url.pathname === EXPERTS_PATH || url.pathname === SKILLS_PATH || url.pathname === MCP_PATH) {
      await handleLibrary(request, response, url.pathname)
      return
    }
    sendJson(response, 404, { ok: false, error: '未知接口：' + url.pathname })
  }
  handleConnectorHub.dispose = disposeRoutes
  return handleConnectorHub
}

/** 把 CLI 探针结果写进状态机（派生节点，60 秒对账一次；显式检查时带 reach 探针）。 */
async function syncCliState(store, options = {}) {
  const toolkit = await collectToolkit({ refresh: options.refresh === true, withReach: options.withReach === true })
  const checkedAt = new Date().toISOString()
  let changed = 0
  for (const entry of toolkit.cli) {
    try {
      const result = store.setDerived('cli:' + entry.id, {
        phase: typeof entry.phase === 'string' ? entry.phase : 'absent',
        checked_at: checkedAt,
        version: entry.detected && typeof entry.detected.version === 'string' ? entry.detected.version : '',
      })
      if (result.changed === true) changed += 1
    } catch (error) { void error }
  }
  return { toolkit: toolkit, changed: changed }
}

/** 模型侧的通用工具集工具：CLI 探测 + 推荐 MCP 目录（只读）。 */
function toolkitDefinition() {
  return {
    name: 'connector_toolkit',
    description: '查看本机通用工具的接入现状：飞书官方 CLI（lark-cli）、企业微信官方 CLI（wecom-cli）、' +
      'GitHub CLI、Git 是否已安装及版本，以及推荐的飞书/企业微信 MCP 服务器目录与安装目标。' +
      '只做「定位可执行文件 + --version」探测，不安装、不登录、不改任何配置。',
    parameters: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'true 时重新探测（默认复用 60 秒缓存）' },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args) {
      try {
        const result = await collectToolkit({ refresh: args !== null && typeof args === 'object' && args.refresh === true })
        return {
          ok: true,
          cli: result.cli.map(function (entry) {
            return {
              id: entry.id,
              name: entry.name,
              bin: entry.bin,
              installed: entry.detected.installed === true,
              version: entry.detected.version,
              path: entry.detected.path,
              install: entry.install,
              authHint: entry.authHint,
              docs: entry.docs,
            }
          }),
          mcp: result.mcp.map(function (entry) {
            return {
              id: entry.id,
              name: entry.name,
              kind: entry.kind,
              trust: entry.trust,
              installTarget: entry.installTarget,
              envKeys: entry.envKeys,
              docs: entry.docs,
            }
          }),
          note: result.note,
        }
      } catch (error) {
        return failure(error, {})
      }
    },
  }
}

// ------------------------------------------------------------------- apply

function registerConnectorTools(ctx, config) {
  const credentialsFile = config !== null && config !== undefined && typeof config.credentialsFile === 'string' &&
    config.credentialsFile.trim() !== ''
    ? config.credentialsFile.trim()
    : undefined

  let loaded
  try {
    loaded = loadConfig({ credentialsFile })
  } catch (error) {
    loaded = { path: resolveCredentialsPath(credentialsFile), exists: false, source: 'none', secrets: {}, config: {} }
    ctx.effect(() => ctx.tools.register(fallbackStatusDefinition(error, {})), 'connector-hub: connector_status')
    return
  }

  const configPath = typeof loaded.path === 'string' && loaded.path !== ''
    ? loaded.path
    : resolveCredentialsPath(credentialsFile)

  let registry
  try {
    registry = createRegistry({
      secrets: loaded.secrets ?? {},
      config: loaded.config ?? {},
      configPath,
    })
  } catch (error) {
    ctx.effect(
      () => ctx.tools.register(fallbackStatusDefinition(error, loaded.secrets ?? {})),
      'connector-hub: connector_status',
    )
    return
  }

  // One authoritative secret table: the registry context. Mutating it keeps tool
  // handlers, provider status() and the redactor in sync after a panel save.
  const secrets = registry.ctx.secrets
  const credentialBroker = createCredentialBroker({
    timeoutMs: 120000,
    onEvent: function (kind, info) {
      appendHubEvent({
        kind: 'credential.' + kind,
        level: kind === 'cancelled' || kind === 'timeout' ? 'warn' : 'info',
        message: String((info && info.spec && info.spec.connectorId) || 'connector') + ' 凭据请求 ' + kind,
        detail: 'request ' + String((info && info.id) || ''),
      })
    },
  })
  ctx.effect(() => () => credentialBroker.dispose(), 'connector-hub: credential broker')

  const entries = Array.isArray(registry.tools) ? registry.tools : []
  let registered = 0
  for (const entry of entries) {
    if (!isRegisterableTool(entry)) continue
    const definition = toDefinition(entry, secrets, credentialBroker, registry.ctx)
    try {
      ctx.effect(() => ctx.tools.register(definition), 'connector-hub: tool ' + definition.name)
      registered += 1
    } catch (error) {
      // Duplicate names (for example a stale HMR generation) must not block the
      // remaining tools; the first registrant keeps the name.
      void error
    }
  }

  if (registered === 0) {
    ctx.effect(() => ctx.tools.register(fallbackStatusDefinition(
      new Error('Connector Hub 没有注册到任何工具：provider 库返回了空工具列表。'),
      secrets,
    )), 'connector-hub: connector_status')
  }

  // 通用工具集：CLI 探测 + 推荐 MCP 目录（与 provider 工具并列，单独一个工具）。
  try {
    ctx.effect(function registerToolkitTool() {
      return ctx.tools.register(toolkitDefinition())
    }, 'connector-hub: tool connector_toolkit')
  } catch (error) {
    void error
  }

  // 凭据领用工具：智能体必须填 agent + purpose；返回一次值并写日志。
  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_credential_lease',
      description: '从 Connector Hub 领取凭据（返回一次值），必须填写 agent 与 purpose（去干嘛了）；' +
        '每次领取都会写入领用日志，可撤销/归还。只允许 Hub 已保存的凭据名。',
      parameters: {
        type: 'object',
        properties: {
          keys: { type: 'array', items: { type: 'string' }, description: '凭据名列表，例如 FLOWERCLAW_MCP_KEY' },
          agent: { type: 'string', description: '领取方标识（哪个智能体/会话）' },
          purpose: { type: 'string', description: '用途备注（去干嘛了，至少 3 个字符）' },
          ttl_seconds: { type: 'integer', minimum: 60, maximum: 86400, description: '有效期秒数，默认 3600' },
          confirm: { type: 'boolean', description: '必须为 true' },
        },
        required: ['keys', 'agent', 'purpose', 'confirm'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        if (input.confirm !== true) return { ok: false, error: '需要显式确认（confirm:true）' }
        const keys = Array.isArray(input.keys) ? input.keys.map(String) : []
        const allowed = new Set([...SECRET_KEYS, ...CUSTOM_SECRET_KEYS])
        for (const provider of registry.providers) for (const key of provider.requiredSecrets) allowed.add(key)
        for (const key of keys) {
          if (!allowed.has(key)) return { ok: false, error: '不认识的凭据名：' + key }
        }
        const result = createLease({ keys, agent: input.agent, purpose: input.purpose, ttl_seconds: input.ttl_seconds, secrets })
        if (result.ok === true) {
          appendHubEvent({ kind: 'credential.lease', level: 'warn', message: String(input.agent || '') + ' 领取 ' + keys.join(','), detail: String(input.purpose || '') })
        }
        return result
      },
    }), 'connector-hub: tool connector_credential_lease')
  } catch (error) {
    void error
  }

  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_credential_return',
      description: '归还/撤销一次凭据领用（清空租约里缓存的值）。只允许撤销 active 状态的租约。',
      parameters: {
        type: 'object',
        properties: {
          lease_id: { type: 'string', description: '领用时返回的 lease_id' },
          confirm: { type: 'boolean', description: '必须为 true' },
        },
        required: ['lease_id', 'confirm'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        if (input.confirm !== true) return { ok: false, error: '需要显式确认（confirm:true）' }
        return returnLease(input.lease_id)
      },
    }), 'connector-hub: tool connector_credential_return')
  } catch (error) {
    void error
  }

  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_office_catalog',
      description: '查看办公管理的智能表引擎目录：许可证、部署方式、API/MCP 状态、能力（视图/公式/关联/自动化）与 4 个 schema 模板。只读。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: OUTPUT,
      async execute() {
        return officeCatalog()
      },
    }), 'connector-hub: tool connector_office_catalog')
  } catch (error) {
    void error
  }

  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_office_schema',
      description: '为办公管理生成一张智能表的通用 schema（字段/视图/公式/引擎映射提示），可复制给 APITable/Grist/Teable/Baserow/NocoDB 建表。只读，不写外部表。',
      parameters: {
        type: 'object',
        properties: {
          templateId: { type: 'string', description: '模板 id：project-tasks / crm-followup / content-calendar / inventory' },
          engineId: { type: 'string', description: '目标引擎 id（可选）：apitable / grist / teable / baserow / nocodb；省略为通用 schema' },
        },
        required: ['templateId'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        return buildPortableSchema(String(input.templateId || ''), String(input.engineId || ''))
      },
    }), 'connector-hub: tool connector_office_schema')
  } catch (error) {
    void error
  }

  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_office_tables',
      description: '办公管理原生智能表：list/get/create/delete。create 从模板建表，delete 删表；写操作必须 confirm:true。数据保存在本机。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'create', 'delete'] },
          tableId: { type: 'string', description: '表 id（get/delete 必填）' },
          templateId: { type: 'string', description: 'create 的模板：project-tasks / crm-followup / content-calendar / inventory' },
          name: { type: 'string', description: 'create 的表名（可选）' },
          confirm: { type: 'boolean', description: 'create/delete 必须 true' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        try {
          if (input.action === 'list') return { ok: true, tables: listTables() }
          if (input.action === 'get') return { ok: true, table: getTable(undefined, input.tableId) }
          if (input.action === 'create') {
            if (input.confirm !== true) return { ok: false, error: '需要 confirm:true' }
            return { ok: true, table: createTable({ templateId: input.templateId, name: input.name }) }
          }
          if (input.action === 'delete') {
            if (input.confirm !== true) return { ok: false, error: '需要 confirm:true' }
            return deleteTable(undefined, input.tableId)
          }
          return { ok: false, error: '未知 action' }
        } catch (error) {
          return { ok: false, error: String(error && error.message ? error.message : error) }
        }
      },
    }), 'connector-hub: tool connector_office_tables')
  } catch (error) {
    void error
  }

  try {
    ctx.effect(() => ctx.tools.register({
      name: 'connector_office_records',
      description: '办公管理原生智能表记录：add/update/delete/import。写操作必须 confirm:true；import 接受 CSV 文本。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'update', 'delete', 'import'] },
          tableId: { type: 'string', description: '表 id' },
          recordId: { type: 'string', description: 'update/delete 的记录 id' },
          values: { type: 'object', description: '字段 key → 值' },
          csv: { type: 'string', description: 'import 的 CSV 文本（首行表头）' },
          confirm: { type: 'boolean', description: '所有写操作必须 true' },
        },
        required: ['action', 'tableId'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args) {
        const input = args !== null && typeof args === 'object' ? args : {}
        if (input.confirm !== true) return { ok: false, error: '需要 confirm:true' }
        try {
          if (input.action === 'add') return { ok: true, table: addRecord(undefined, input.tableId, input.values) }
          if (input.action === 'update') return { ok: true, table: updateRecord(undefined, input.tableId, input.recordId, input.values) }
          if (input.action === 'delete') return { ok: true, table: deleteRecord(undefined, input.tableId, input.recordId) }
          if (input.action === 'import') return Object.assign({ ok: true }, importCsv(undefined, input.tableId, input.csv))
          return { ok: false, error: '未知 action' }
        } catch (error) {
          return { ok: false, error: String(error && error.message ? error.message : error) }
        }
      },
    }), 'connector-hub: tool connector_office_records')
  } catch (error) {
    void error
  }

  try {
    if (ctx !== null && ctx !== undefined && typeof ctx.webServer?.register === 'function') {
      let expectedOrigin = ''
      try {
        expectedOrigin = typeof ctx.webServer.getOrigin === 'function' ? String(ctx.webServer.getOrigin()) : ''
      } catch (error) {
        void error
      }
      const handler = createRouteHandler({ registry, configPath, expectedOrigin, hubCtx: ctx, credentialBroker, sessionController: typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined })
      ctx.effect(function registerWebRoutes() {
        const disposeHttp = ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler })
        return function disposeWebRoutes() {
          try { disposeHttp() } catch (error) { void error }
          if (typeof handler.dispose === 'function') handler.dispose()
        }
      }, 'connector-hub: web routes')
    }
  } catch (error) {
    void error
  }

  // 持续状态机：定时对账（超时、外部已完成、token 过期），面板靠 SSE 自动更新。
  try {
    ctx.effect(function registerReconciler() {
      const store = getStateStore()
      const timer = setInterval(function () {
        try {
          const live = readFeishuState()
          const expired = live.token_expires_at !== '' && Date.parse(live.token_expires_at) < Date.now()
          store.reconcile({ feishu: { configured: live.configured, authorized: live.authorized, token_expired: expired } })
        } catch (error) { void error }
      }, 5000)
      if (typeof timer.unref === 'function') timer.unref()
      const cliTimer = setInterval(function () {
        syncCliState(store, {}).catch(function () { /* 下一轮再试 */ })
      }, 60_000)
      if (typeof cliTimer.unref === 'function') cliTimer.unref()
      return function disposeReconciler() {
        clearInterval(timer)
        clearInterval(cliTimer)
      }
    }, 'connector-hub: state reconciler')
  } catch (error) {
    void error
  }
}

export function apply(ctx, config) {
  registerConnectorTools(ctx, config)
}
