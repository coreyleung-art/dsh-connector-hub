/**
 * 飞书「一键创建智能体应用」——OAuth 2.0 Device Authorization Grant（RFC 8628）实现。
 *
 * 这是飞书官方 SDK `lark.registerApp()` 用的同一套协议（官方文档：
 * open.feishu.cn/document/mcp_open_tools/integrating-agents-with-feishu/overview）。
 * 我们零依赖自己实现，不引入 node-sdk：
 *
 *   begin  → POST https://accounts.feishu.cn/oauth/v1/app/registration
 *            form: action=begin&archetype=PersonalAgent&auth_method=client_secret&request_user_info=open_id
 *            ← { device_code, user_code, verification_uri_complete, expires_in, interval }
 *   poll   → 同一端点 form: action=poll&device_code=...
 *            ← { client_id, client_secret } 或 { error: authorization_pending|slow_down|access_denied|expired_token }
 *
 * 落地页由 `verification_uri_complete` 加参数拼成：from/source/tp 标注来源，
 * createOnly=true 让页面**只允许新建应用**（隐藏“选择已有应用”，避免覆盖已有配置），
 * addons 预置机器人能力 + 权限 + 事件 + 回调，用户扫码确认一次即可拿到 App ID/Secret。
 *
 * 安全：只访问 accounts.feishu.cn / accounts.larksuite.com 两个常量域名；不写日志、不回显 secret；
 * 拿到的凭据只写进 dsh-feishu 插件自己的配置文件（0600，原子写）。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { gzipSync } from 'node:zlib'

const REGISTRATION_PATH = '/oauth/v1/app/registration'
const FEISHU_HOST = 'accounts.feishu.cn'
const LARK_HOST = 'accounts.larksuite.com'
const ALLOWED_HOSTS = Object.freeze([FEISHU_HOST, LARK_HOST])
const MAX_EXPIRES_IN = 3600
const MAX_DEVICE_CODE_CHARS = 8192
const DEFAULT_FEISHU_CONFIG = join(homedir(), '.dsh', 'dsh-feishu.json')
const USER_AGENT = 'dsh-connector-hub/2.5 (+feishu-onboarding)'

/**
 * 智能体应用的默认增量配置（官方“智能体应用配置清单”里最常用的一批）：
 * 机器人收发消息 + 群/单聊读取 + 文档评论 + 基础通讯录；用户身份只申请 offline_access。
 */
export const AGENT_ADDONS = Object.freeze({
  scopes: {
    tenant: Object.freeze([
      'im:message:send_as_bot',
      'im:message:readonly',
      'im:message.p2p_msg:readonly',
      'im:message.group_at_msg:readonly',
      'im:message.group_at_msg.include_bot:readonly',
      'im:chat:read',
      'im:chat:create',
      'im:chat:update',
      'im:chat.members:bot_access',
      'im:resource',
      'contact:contact.base:readonly',
      'application:bot.basic_info:read',
      'application:application:self_manage',
      'docs:document.comment:read',
      'docs:document.comment:create',
      'docx:document:readonly',
      'drive:drive.metadata:readonly',
      'wiki:node:read',
    ]),
    user: Object.freeze(['offline_access']),
  },
  events: Object.freeze({
    items: Object.freeze({
      tenant: Object.freeze([
        'im.message.receive_v1',
        'im.chat.member.bot.added_v1',
        'im.chat.member.bot.deleted_v1',
      ]),
    }),
  }),
  callbacks: Object.freeze({ items: Object.freeze(['card.action.trigger']) }),
})

/** addons 的线上编码：JSON → gzip → base64url（与官方 SDK 完全一致）。 */
export function encodeAddons(addons) {
  const json = JSON.stringify(addons)
  return gzipSync(Buffer.from(json, 'utf8'))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function assertHost(host) {
  const value = host === undefined || host === null || host === '' ? FEISHU_HOST : String(host)
  if (!ALLOWED_HOSTS.includes(value)) {
    throw new Error('只允许飞书官方域名：' + ALLOWED_HOSTS.join(' / '))
  }
  return value
}

async function postRegistration(host, fields, fetchImpl) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  if (typeof doFetch !== 'function') throw new Error('当前运行时不支持 fetch')
  const body = new URLSearchParams(fields).toString()
  const response = await doFetch('https://' + host + REGISTRATION_PATH, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': USER_AGENT,
    },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  })
  let data
  try {
    data = await response.json()
  } catch (error) {
    throw new Error('飞书授权服务返回了非 JSON 响应（HTTP ' + String(response.status) + '）')
  }
  return { status: response.status, data: data !== null && typeof data === 'object' ? data : {} }
}

/** 在 verification_uri_complete 上补来源、createOnly、应用预设与 addons。 */
export function buildLauncherUrl(uriComplete, options = {}) {
  const url = new URL(String(uriComplete))
  if (url.protocol !== 'https:') throw new Error('授权链接必须是 https')
  url.searchParams.set('from', 'sdk')
  url.searchParams.set('source', String(options.source || 'dsh-connector-hub'))
  url.searchParams.set('tp', 'sdk')
  if (options.createOnly !== false) url.searchParams.set('createOnly', 'true')
  if (typeof options.appName === 'string' && options.appName !== '') url.searchParams.set('name', options.appName)
  if (typeof options.appDesc === 'string' && options.appDesc !== '') url.searchParams.set('desc', options.appDesc)
  if (options.addons !== undefined && options.addons !== null) {
    url.searchParams.set('addons', encodeAddons(options.addons))
  }
  return url.toString()
}

/** 发起一次创建：拿设备码并拼好落地页链接。 */
export async function beginFeishuRegistration(options = {}) {
  const host = assertHost(options.host)
  const { status, data } = await postRegistration(host, {
    action: 'begin',
    archetype: 'PersonalAgent',
    auth_method: 'client_secret',
    request_user_info: 'open_id',
  }, options.fetchImpl)
  if (status !== 200 || typeof data.device_code !== 'string' || typeof data.verification_uri_complete !== 'string') {
    const detail = typeof data.error_description === 'string' ? data.error_description : JSON.stringify(data).slice(0, 200)
    throw new Error('飞书授权服务没有返回设备码（HTTP ' + String(status) + '）：' + detail)
  }
  return {
    host,
    device_code: data.device_code,
    user_code: typeof data.user_code === 'string' ? data.user_code : '',
    verification_url: buildLauncherUrl(data.verification_uri_complete, {
      addons: options.addons === undefined ? AGENT_ADDONS : options.addons,
      appName: options.appName,
      appDesc: options.appDesc,
      createOnly: options.createOnly,
      source: options.source,
    }),
    expires_in: Math.min(Number(data.expires_in) || 300, MAX_EXPIRES_IN),
    interval: Math.min(Math.max(Number(data.interval) || 5, 2), 30),
  }
}

/** 轮询一次结果。成功时返回 App 凭据（调用方负责落盘，绝不回显给浏览器）。 */
export async function pollFeishuRegistration(deviceCode, options = {}) {
  const host = assertHost(options.host)
  const code = String(deviceCode || '')
  if (code === '' || code.length > MAX_DEVICE_CODE_CHARS) throw new Error('device_code 不合法')
  const { status, data } = await postRegistration(host, { action: 'poll', device_code: code }, options.fetchImpl)

  if (typeof data.client_id === 'string' && typeof data.client_secret === 'string') {
    return {
      status: 'success',
      app_id: data.client_id,
      app_secret: data.client_secret,
      user_info: data.user_info !== null && typeof data.user_info === 'object' ? data.user_info : null,
    }
  }
  const error = typeof data.error === 'string' ? data.error : ''
  if (error === 'authorization_pending' || status === 400) {
    if (error === 'slow_down') {
      return { status: 'pending', slow_down: true, interval: Math.min(Math.max(Number(data.interval) || 5, 2) + 5, 30) }
    }
    if (error === '' || error === 'authorization_pending') return { status: 'pending', slow_down: false }
  }
  if (error === 'access_denied') return { status: 'denied', error: '用户取消了授权' }
  if (error === 'expired_token') return { status: 'expired', error: '链接已过期，请重新发起' }
  return {
    status: 'error',
    error: typeof data.error_description === 'string' ? data.error_description : (error || '未知错误'),
  }
}

/**
 * 把刚创建的应用凭据写进 dsh-feishu 插件自己的配置（~/.dsh/dsh-feishu.json，0600）。
 * 保留文件里已有的其它键（scope / domain / userAccessToken 等），只更新 appId / appSecret。
 */
export function saveFeishuApp(credentials, options = {}) {
  const appId = String(credentials && credentials.appId ? credentials.appId : '')
  const appSecret = String(credentials && credentials.appSecret ? credentials.appSecret : '')
  if (!/^cli_[A-Za-z0-9]+$/.test(appId)) throw new Error('App ID 不合法（应以 cli_ 开头）')
  if (appSecret.length < 16) throw new Error('App Secret 不合法')
  const target = typeof options.configFile === 'string' && options.configFile !== ''
    ? options.configFile
    : DEFAULT_FEISHU_CONFIG

  let current = {}
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed
  } catch (error) {
    void error
  }
  const next = Object.assign({}, current, { appId, appSecret })
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const temp = target + '.tmp-' + String(process.pid)
  writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, target)
  try {
    chmodSync(target, 0o600)
  } catch (error) {
    void error
  }
  return { config_path: target }
}

export const FEISHU_CONFIG_FILE = DEFAULT_FEISHU_CONFIG
