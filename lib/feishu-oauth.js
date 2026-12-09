/**
 * 飞书用户身份授权（OAuth 2.0 授权码 + state 防 CSRF）——把「创建应用」之后的
 * 「给这个应用授权用户身份」也收进面板，形成闭环。
 *
 * 与 dsh-feishu 插件同协议：
 *   authorize: {domain}/open-apis/authen/v1/authorize?client_id=&response_type=code
 *              &redirect_uri=&scope=&state=&prompt=consent
 *   token:     {domain}/open-apis/authen/v2/oauth/token  (JSON, grant_type=authorization_code)
 * 成功后把 userAccessToken / userRefreshToken / 过期时间写回 ~/.dsh/dsh-feishu.json（0600），
 * 与插件共用同一份配置，面板状态与插件状态一致。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { FEISHU_CONFIG_FILE } from './feishu-onboard.js'

const FEISHU_DOMAIN = 'https://open.feishu.cn'
const LARK_DOMAIN = 'https://open.larksuite.com'
const STATE_TTL_MS = 10 * 60 * 1000
const MAX_PENDING = 20

/** 内存中的待完成授权：state → {createdAt, redirectUri}；不落盘。 */
const pending = new Map()

function nowMs() {
  return Date.now()
}

function prune() {
  const cutoff = nowMs() - STATE_TTL_MS
  for (const [state, record] of pending) {
    if (record.createdAt < cutoff) pending.delete(state)
  }
  while (pending.size > MAX_PENDING) {
    const first = pending.keys().next().value
    if (first === undefined) break
    pending.delete(first)
  }
}

function baseUrl(domain) {
  return domain === LARK_DOMAIN ? LARK_DOMAIN : FEISHU_DOMAIN
}

function readConfig(configFile) {
  const target = configFile || FEISHU_CONFIG_FILE
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    return {}
  }
}

function writeConfig(configFile, next) {
  const target = configFile || FEISHU_CONFIG_FILE
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const temp = target + '.tmp-' + String(process.pid)
  writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, target)
  try {
    chmodSync(target, 0o600)
  } catch (error) {
    void error
  }
  return target
}

/** 面板用的状态：只回布尔与掩码，绝不回 token。 */
export function readFeishuState(options = {}) {
  const cfg = readConfig(options.configFile)
  const appId = typeof cfg.appId === 'string' ? cfg.appId : ''
  const hasSecret = typeof cfg.appSecret === 'string' && cfg.appSecret !== ''
  const hasUserToken = typeof cfg.userAccessToken === 'string' && cfg.userAccessToken !== ''
  const expiresAt = typeof cfg.userTokenExpiresAt === 'number' ? cfg.userTokenExpiresAt : 0
  const expired = hasUserToken && expiresAt > 0 && expiresAt < nowMs()
  return {
    configured: appId !== '' && hasSecret,
    app_id: appId,
    app_id_masked: appId === '' ? '' : appId.slice(0, 8) + '…' + appId.slice(-4),
    has_secret: hasSecret,
    authorized: hasUserToken && !expired,
    token_expires_at: expiresAt > 0 ? new Date(expiresAt).toISOString() : '',
    token_updated_at: typeof cfg.tokenUpdatedAt === 'string' ? cfg.tokenUpdatedAt : '',
    scope: typeof cfg.scope === 'string' ? cfg.scope : '',
    domain: typeof cfg.domain === 'string' && cfg.domain !== '' ? cfg.domain : FEISHU_DOMAIN,
  }
}

/** 生成授权 URL 并登记 state（10 分钟内有效、一次性）。 */
export function beginFeishuUserAuthorization(options = {}) {
  const cfg = readConfig(options.configFile)
  const appId = typeof cfg.appId === 'string' ? cfg.appId.trim() : ''
  if (appId === '') throw new Error('还没有 App ID：请先完成第一步「创建应用」')
  const redirectUri = String(options.redirectUri || '')
  if (!/^https?:\/\//.test(redirectUri)) throw new Error('redirect_uri 不合法')
  const scope = String(options.scope || '').trim() !== ''
    ? String(options.scope).trim()
    : (typeof cfg.scope === 'string' && cfg.scope.trim() !== '' ? cfg.scope.trim() : 'offline_access')

  prune()
  const state = randomBytes(16).toString('hex')
  pending.set(state, { createdAt: nowMs(), redirectUri })

  const url = new URL(baseUrl(cfg.domain) + '/open-apis/authen/v1/authorize')
  url.searchParams.set('client_id', appId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', scope)
  url.searchParams.set('state', state)
  url.searchParams.set('prompt', 'consent')
  return { authorize_url: url.toString(), state, redirect_uri: redirectUri, scope }
}

/**
 * 回调：校验 state → 换 token → 写回 dsh-feishu 配置。
 * 返回 {ok, message}；任何一步失败都带可读原因。
 */
export async function completeFeishuUserAuthorization(options = {}) {
  const code = String(options.code || '').trim()
  const state = String(options.state || '').trim()
  if (code === '') return { ok: false, message: '回调缺少 code' }
  const record = pending.get(state)
  if (record === undefined) return { ok: false, message: 'state 无效或已过期：请重新发起授权' }
  if (record.createdAt < nowMs() - STATE_TTL_MS) {
    pending.delete(state)
    return { ok: false, message: '授权已过期：请重新发起' }
  }
  pending.delete(state)

  const cfg = readConfig(options.configFile)
  const appId = typeof cfg.appId === 'string' ? cfg.appId.trim() : ''
  const appSecret = typeof cfg.appSecret === 'string' ? cfg.appSecret.trim() : ''
  if (appId === '' || appSecret === '') return { ok: false, message: '缺少 App ID / App Secret：请先完成创建应用' }

  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  let data
  try {
    const response = await fetchImpl(baseUrl(cfg.domain) + '/open-apis/authen/v2/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: appId,
        client_secret: appSecret,
        code,
        redirect_uri: record.redirectUri,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    })
    data = await response.json()
  } catch (error) {
    return { ok: false, message: '换取 token 失败：' + (error && error.message ? error.message : '网络错误') }
  }
  const record2 = data !== null && typeof data === 'object' ? data : {}
  if ((typeof record2.code === 'number' ? record2.code : -1) !== 0 || typeof record2.access_token !== 'string' || record2.access_token === '') {
    return { ok: false, message: '飞书返回失败：' + String(record2.error_description || record2.msg || record2.code || '未知错误') }
  }

  const issuedAt = nowMs()
  const expiresIn = typeof record2.expires_in === 'number' ? record2.expires_in : 0
  const refreshExpiresIn = typeof record2.refresh_token_expires_in === 'number' ? record2.refresh_token_expires_in : 0
  const next = Object.assign({}, cfg, {
    userAccessToken: record2.access_token,
    userRefreshToken: typeof record2.refresh_token === 'string' ? record2.refresh_token : '',
    userTokenExpiresAt: expiresIn > 0 ? issuedAt + expiresIn * 1000 : 0,
    userRefreshExpiresAt: refreshExpiresIn > 0 ? issuedAt + refreshExpiresIn * 1000 : 0,
    scope: typeof record2.scope === 'string' ? record2.scope : '',
    tokenUpdatedAt: new Date(issuedAt).toISOString(),
  })
  const configPath = writeConfig(options.configFile, next)
  return { ok: true, message: '授权完成', config_path: configPath, expires_in: expiresIn }
}

/** 供测试清理内存 state。 */
export function clearFeishuAuthPending() {
  pending.clear()
}

export { STATE_TTL_MS }
