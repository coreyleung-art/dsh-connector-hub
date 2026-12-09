/**
 * 通讯通道（M7）：飞书 / 企业微信 / 钉钉 / Slack / Telegram / Discord 的统一就绪度与连通性验证。
 *
 * 边界：
 *  - 只做「配置是否齐全 + 凭据能否换到身份」的只读验证；
 *  - 不代发消息（发消息是真实外部动作，应由 agent 通过 MCP/CLI 并走审批）；
 *  - 验证结果只回「成功/失败 + 机器人名/团队名」，绝不回显 token。
 */
import { readFileSync, appendFileSync, chmodSync, mkdirSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { dirname } from 'node:path'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadStore } from './credential-store.js'
import { labelEnv } from './labels.js'

export const CHANNELS = Object.freeze([
  {
    id: 'feishu', name: '飞书', kind: '自建应用（机器人 + 用户授权）', admin_url: 'https://open.feishu.cn/app',
    env_keys: ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'], config_file: '~/.dsh/dsh-feishu.json',
    note: '面板里的飞书三步闭环会直接写这份配置；连通性验证走 tenant_access_token。',
  },
  {
    id: 'wecom', name: '企业微信', kind: '自建应用', admin_url: 'https://work.weixin.qq.com/wework_admin/frame',
    env_keys: ['WECOM_CORP_ID', 'WECOM_SECRET', 'WECOM_AGENT_ID'], config_file: '',
    note: '需要 corpid + 应用 secret（+ agentid 才能发消息）；一键创建只对服务商开放。',
  },
  {
    id: 'dingtalk', name: '钉钉', kind: '自建应用', admin_url: 'https://open.dingtalk.com/',
    env_keys: ['DINGTALK_APP_KEY', 'DINGTALK_APP_SECRET'], config_file: '',
    note: 'AppKey/AppSecret 换 access_token；机器人还需在钉钉后台配置。',
  },
  {
    id: 'slack', name: 'Slack', kind: 'Bot Token（机器人令牌）', admin_url: 'https://api.slack.com/apps',
    env_keys: ['SLACK_BOT_TOKEN'], config_file: '',
    note: 'xoxb- token；auth.test 验证。',
  },
  {
    id: 'telegram', name: 'Telegram', kind: 'Bot Token（机器人令牌）', admin_url: 'https://t.me/BotFather',
    env_keys: ['TELEGRAM_BOT_TOKEN'], config_file: '',
    note: 'BotFather 拿 token；getMe 验证。',
  },
  {
    id: 'discord', name: 'Discord', kind: 'Bot Token（机器人令牌）', admin_url: 'https://discord.com/developers/applications',
    env_keys: ['DISCORD_BOT_TOKEN'], config_file: '',
    note: 'Bot token；users/@me 验证。',
  },
])

/** 发送测试消息需要的「目标」变量（只用于发固定测试文案）。 */
const TARGET_KEYS = Object.freeze({
  feishu: [
    { key: 'FEISHU_RECEIVE_ID', label: '接收方 chat_id / open_id' },
    { key: 'FEISHU_RECEIVE_ID_TYPE', label: '类型（chat_id/open_id/email，默认 chat_id）', optional: true },
  ],
  wecom: [
    { key: 'WECOM_TOUSER', label: '接收人 userid 或 @all', optional: true },
  ],
  dingtalk: [
    { key: 'DINGTALK_WEBHOOK', label: '群机器人 webhook（含 access_token）' },
    { key: 'DINGTALK_SECRET', label: '加签密钥（可选）', optional: true },
  ],
  slack: [{ key: 'SLACK_CHANNEL_ID', label: '频道 ID（如 C012345）' }],
  telegram: [{ key: 'TELEGRAM_CHAT_ID', label: 'chat_id（先给 bot 发一条 /start）' }],
  discord: [{ key: 'DISCORD_CHANNEL_ID', label: '频道 ID' }],
})

const SEND_COOLDOWN_MS = 10_000
const sendAt = new Map()

const VERIFY_TIMEOUT_MS = 8000
const CACHE_TTL_MS = 5 * 60 * 1000
const verifyCache = new Map()

function expandHome(path) {
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

function readFeishuConfig() {
  try {
    const parsed = JSON.parse(readFileSync(expandHome('~/.dsh/dsh-feishu.json'), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return {
      appId: typeof parsed.appId === 'string' ? parsed.appId : '',
      appSecret: typeof parsed.appSecret === 'string' ? parsed.appSecret : '',
      userAccessToken: typeof parsed.userAccessToken === 'string' ? parsed.userAccessToken : '',
    }
  } catch (error) {
    return {}
  }
}

/** 收集某通道的凭据值（只在内存）；返回 {values, sources}，values 不出口。 */
export function resolveChannelValues(channel, storeFile, feishuCfg) {
  const store = loadStore(storeFile)
  const profile = store.profiles[channel.id + ':default'] || {}
  const values = {}
  const sources = {}
  const targetKeys = (TARGET_KEYS[channel.id] || []).map(function (spec) { return spec.key })
  const keys = channel.env_keys.concat(targetKeys)
  for (const key of keys) {
    if (typeof store.secrets[key] === 'string') { values[key] = store.secrets[key]; sources[key] = 'store'; continue }
    if (typeof profile[key] === 'string') { values[key] = profile[key]; sources[key] = 'profile'; continue }
  }
  if (channel.id === 'feishu') {
    if (values.FEISHU_APP_ID === undefined && feishuCfg.appId !== '') { values.FEISHU_APP_ID = feishuCfg.appId; sources.FEISHU_APP_ID = 'dsh-feishu' }
    if (values.FEISHU_APP_SECRET === undefined && feishuCfg.appSecret !== '') { values.FEISHU_APP_SECRET = feishuCfg.appSecret; sources.FEISHU_APP_SECRET = 'dsh-feishu' }
  }
  return { values, sources }
}

/** 目标就绪度：缺哪些目标变量（只回名字）。 */
export function resolveTargets(channelId, values) {
  const specs = TARGET_KEYS[channelId] || []
  const missing = specs.filter(function (spec) { return spec.optional !== true && values[spec.key] === undefined }).map(function (spec) { return spec.key })
  return {
    ready: missing.length === 0,
    missing: missing,
    keys: specs.map(function (spec) {
      return { key: spec.key, label: spec.label, optional: spec.optional === true, present: values[spec.key] !== undefined }
    }),
  }
}
/** 就绪度：配置是否齐全 + 来源（只回变量名与来源，不回值）。 */
export function collectChannels(storeFile, options = {}) {
  const feishuCfg = options.feishuConfig !== undefined ? options.feishuConfig : readFeishuConfig()
  const channels = CHANNELS.map(function (channel) {
    const resolved = resolveChannelValues(channel, storeFile, feishuCfg)
    const present = Object.keys(resolved.values)
    const missing = channel.env_keys.filter(function (key) { return resolved.values[key] === undefined })
    const target = resolveTargets(channel.id, resolved.values)
    return {
      id: channel.id,
      name: channel.name,
      kind: channel.kind,
      admin_url: channel.admin_url,
      note: channel.note,
      configured: missing.length === 0,
      missing: missing,
      sources: resolved.sources,
      target_ready: target.ready,
      target_keys: target.keys,
      target_missing: target.missing,
      keys: channel.env_keys.map(function (key) {
        return { key: key, label: labelEnv(key), present: resolved.values[key] !== undefined, source: resolved.sources[key] || '' }
      }),
      phase: missing.length === 0 ? 'configured' : (present.length > 0 ? 'partial' : 'absent'),
      identity: '',
      verified: false,
      checked_at: '',
      error: '',
    }
  })
  return {
    ok: true,
    channels: channels,
    counts: { total: channels.length, configured: channels.filter(function (item) { return item.configured }).length },
    note: '只验证连通性（换 token / 查身份）；发送消息请让 agent 走 MCP/CLI。',
  }
}

function maskMiddle(text) {
  const value = String(text || '')
  return value.length <= 6 ? value : value.slice(0, 3) + '…' + value.slice(-3)
}

async function jsonFetch(fetchImpl, url, init) {
  const response = await fetchImpl(url, Object.assign({ signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) }, init || {}))
  const data = await response.json().catch(function () { return {} })
  return { ok: response.ok, status: response.status, data: data }
}

/** 只读验证：各通道拿一次身份/token，成功只回机器人名/团队名。 */
export async function verifyChannel(channelId, storeFile, options = {}) {
  const channel = CHANNELS.find(function (item) { return item.id === channelId })
  if (channel === undefined) return { ok: false, error: '未知通道' }
  const cacheKey = channelId + ':' + String(options.force === true)
  const cached = verifyCache.get(channelId)
  if (options.force !== true && cached !== undefined && Date.now() - cached.at < CACHE_TTL_MS) return cached.result

  const feishuCfg = options.feishuConfig !== undefined ? options.feishuConfig : readFeishuConfig()
  const resolved = resolveChannelValues(channel, storeFile, feishuCfg)
  const missing = channel.env_keys.filter(function (key) { return resolved.values[key] === undefined })
  if (missing.length > 0) {
    const result = { ok: false, error: '缺少配置：' + missing.join(', '), channel: channelId }
    verifyCache.set(channelId, { at: Date.now(), result: result })
    return result
  }
  const values = resolved.values
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  let result
  try {
    if (channelId === 'feishu') {
      const token = await jsonFetch(fetchImpl, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app_id: values.FEISHU_APP_ID, app_secret: values.FEISHU_APP_SECRET }),
      })
      if (token.data.code !== 0 || typeof token.data.tenant_access_token !== 'string') throw new Error('tenant_access_token 获取失败')
      const bot = await jsonFetch(fetchImpl, 'https://open.feishu.cn/open-apis/bot/v3/info', {
        headers: { authorization: 'Bearer ' + token.data.tenant_access_token },
      })
      result = { ok: true, identity: maskMiddle(bot.data.bot ? bot.data.bot.app_name : ''), channel: channelId }
    } else if (channelId === 'wecom') {
      const token = await jsonFetch(fetchImpl, 'https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=' + encodeURIComponent(values.WECOM_CORP_ID) + '&corpsecret=' + encodeURIComponent(values.WECOM_SECRET), { method: 'GET' })
      if (typeof token.data.access_token !== 'string') throw new Error(String(token.data.errmsg || 'gettoken 失败'))
      result = { ok: true, identity: '企业 ' + maskMiddle(values.WECOM_CORP_ID), channel: channelId }
    } else if (channelId === 'dingtalk') {
      const token = await jsonFetch(fetchImpl, 'https://oapi.dingtalk.com/gettoken?appkey=' + encodeURIComponent(values.DINGTALK_APP_KEY) + '&appsecret=' + encodeURIComponent(values.DINGTALK_APP_SECRET), { method: 'GET' })
      if (typeof token.data.access_token !== 'string') throw new Error(String(token.data.errmsg || 'gettoken 失败'))
      result = { ok: true, identity: '钉钉应用 ' + maskMiddle(values.DINGTALK_APP_KEY), channel: channelId }
    } else if (channelId === 'slack') {
      const auth = await jsonFetch(fetchImpl, 'https://slack.com/api/auth.test', { method: 'POST', headers: { authorization: 'Bearer ' + values.SLACK_BOT_TOKEN } })
      if (auth.data.ok !== true) throw new Error(String(auth.data.error || 'auth.test 失败'))
      result = { ok: true, identity: String(auth.data.team || auth.data.user || ''), channel: channelId }
    } else if (channelId === 'telegram') {
      const me = await jsonFetch(fetchImpl, 'https://api.telegram.org/bot' + values.TELEGRAM_BOT_TOKEN + '/getMe', { method: 'GET' })
      if (me.data.ok !== true) throw new Error('getMe 失败')
      result = { ok: true, identity: '@' + String(me.data.result.username || ''), channel: channelId }
    } else if (channelId === 'discord') {
      const me = await jsonFetch(fetchImpl, 'https://discord.com/api/v10/users/@me', { headers: { authorization: 'Bot ' + values.DISCORD_BOT_TOKEN } })
      if (!me.ok || typeof me.data.username !== 'string') throw new Error('users/@me 失败')
      result = { ok: true, identity: String(me.data.username), channel: channelId }
    }
  } catch (error) {
    result = { ok: false, error: String(error && error.message ? error.message : '验证失败'), channel: channelId }
  }
  verifyCache.set(channelId, { at: Date.now(), result: result })
  return result
}

export function clearVerifyCache() {
  verifyCache.clear()
}

/**
 * 发送一条固定测试消息（不接受自定义文案）。
 * 需要：通道凭据齐全 + 目标变量齐全 + 10 秒冷却；发送记录写审计，token 永不回显。
 */
export async function sendTestMessage(channelId, storeFile, options = {}) {
  const channel = CHANNELS.find(function (item) { return item.id === channelId })
  if (channel === undefined) return { ok: false, error: '未知通道' }
  const last = sendAt.get(channelId) || 0
  if (Date.now() - last < SEND_COOLDOWN_MS) {
    return { ok: false, error: '发送太频繁：每个通道 10 秒冷却' }
  }
  const feishuCfg = options.feishuConfig !== undefined ? options.feishuConfig : readFeishuConfig()
  const resolved = resolveChannelValues(channel, storeFile, feishuCfg)
  const missing = channel.env_keys.filter(function (key) { return resolved.values[key] === undefined })
  if (missing.length > 0) return { ok: false, error: '缺少配置：' + missing.join(', ') }
  const target = resolveTargets(channelId, resolved.values)
  if (target.ready !== true) return { ok: false, error: '缺少发送目标：' + target.missing.join(', ') }

  const values = resolved.values
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  const text = '[DSH 中枢] 通道连通性测试 · ' + new Date().toLocaleString('zh-CN') + '（无需回复）'
  let result
  try {
    if (channelId === 'feishu') {
      const token = await jsonFetch(fetchImpl, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app_id: values.FEISHU_APP_ID, app_secret: values.FEISHU_APP_SECRET }),
      })
      if (token.data.code !== 0) throw new Error('tenant_access_token 获取失败')
      const type = ['chat_id', 'open_id', 'email', 'user_id'].includes(String(values.FEISHU_RECEIVE_ID_TYPE || '')) ? values.FEISHU_RECEIVE_ID_TYPE : 'chat_id'
      const sent = await jsonFetch(fetchImpl, 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=' + encodeURIComponent(type), {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token.data.tenant_access_token, 'content-type': 'application/json' },
        body: JSON.stringify({ receive_id: values.FEISHU_RECEIVE_ID, msg_type: 'text', content: JSON.stringify({ text: text }) }),
      })
      if (sent.data.code !== 0) throw new Error(String(sent.data.msg || '发送失败'))
      result = { ok: true, target: maskMiddle(values.FEISHU_RECEIVE_ID), message_id: maskMiddle(sent.data.data ? sent.data.data.message_id : '') }
    } else if (channelId === 'wecom') {
      const token = await jsonFetch(fetchImpl, 'https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=' + encodeURIComponent(values.WECOM_CORP_ID) + '&corpsecret=' + encodeURIComponent(values.WECOM_SECRET), { method: 'GET' })
      if (typeof token.data.access_token !== 'string') throw new Error(String(token.data.errmsg || 'gettoken 失败'))
      const sent = await jsonFetch(fetchImpl, 'https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=' + encodeURIComponent(token.data.access_token), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ touser: values.WECOM_TOUSER || '@all', msgtype: 'text', agentid: Number(values.WECOM_AGENT_ID), text: { content: text }, safe: 0 }),
      })
      if (sent.data.errcode !== 0) throw new Error(String(sent.data.errmsg || 'message/send 失败'))
      result = { ok: true, target: values.WECOM_TOUSER || '@all', message_id: maskMiddle(sent.data.msgid || '') }
    } else if (channelId === 'dingtalk') {
      let url = String(values.DINGTALK_WEBHOOK)
      if (values.DINGTALK_SECRET !== undefined) {
        const timestamp = String(Date.now())
        const sign = createHmac('sha256', values.DINGTALK_SECRET).update(timestamp + '\n' + values.DINGTALK_SECRET).digest('base64')
        url += (url.indexOf('?') >= 0 ? '&' : '?') + 'timestamp=' + encodeURIComponent(timestamp) + '&sign=' + encodeURIComponent(sign)
      }
      const sent = await jsonFetch(fetchImpl, url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: text } }),
      })
      if (sent.data.errcode !== 0) throw new Error(String(sent.data.errmsg || 'webhook 发送失败'))
      result = { ok: true, target: 'webhook', message_id: '' }
    } else if (channelId === 'slack') {
      const sent = await jsonFetch(fetchImpl, 'https://slack.com/api/chat.postMessage', {
        method: 'POST', headers: { authorization: 'Bearer ' + values.SLACK_BOT_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ channel: values.SLACK_CHANNEL_ID, text: text }),
      })
      if (sent.data.ok !== true) throw new Error(String(sent.data.error || 'chat.postMessage 失败'))
      result = { ok: true, target: maskMiddle(values.SLACK_CHANNEL_ID), message_id: maskMiddle(sent.data.ts || '') }
    } else if (channelId === 'telegram') {
      const sent = await jsonFetch(fetchImpl, 'https://api.telegram.org/bot' + values.TELEGRAM_BOT_TOKEN + '/sendMessage', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: values.TELEGRAM_CHAT_ID, text: text }),
      })
      if (sent.data.ok !== true) throw new Error(String(sent.data.description || 'sendMessage 失败'))
      result = { ok: true, target: maskMiddle(values.TELEGRAM_CHAT_ID), message_id: String(sent.data.result ? sent.data.result.message_id : '') }
    } else if (channelId === 'discord') {
      const sent = await jsonFetch(fetchImpl, 'https://discord.com/api/v10/channels/' + encodeURIComponent(values.DISCORD_CHANNEL_ID) + '/messages', {
        method: 'POST', headers: { authorization: 'Bot ' + values.DISCORD_BOT_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ content: text }),
      })
      if (!sent.ok || typeof sent.data.id !== 'string') throw new Error('discord 发送失败')
      result = { ok: true, target: maskMiddle(values.DISCORD_CHANNEL_ID), message_id: maskMiddle(sent.data.id) }
    } else {
      throw new Error('该通道暂不支持发送')
    }
  } catch (error) {
    result = { ok: false, error: String(error && error.message ? error.message : '发送失败') }
  }
  sendAt.set(channelId, Date.now())
  if (typeof options.auditFile === 'string' && options.auditFile !== '') {
    try {
      mkdirSync(dirname(options.auditFile), { recursive: true, mode: 0o700 })
      appendFileSync(options.auditFile, JSON.stringify({
        at: new Date().toISOString(), vendor: 'channel:' + channelId, template: 'send_test',
        argv_hash: '', exit_code: result.ok ? 0 : 1, elapsed_ms: 0, injected_keys: 0, grant: '',
      }) + '\n', { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(options.auditFile, 0o600) } catch (error) { void error }
    } catch (error) { void error }
  }
  return Object.assign({ channel: channelId }, result)
}

export function clearSendCooldown() {
  sendAt.clear()
}

export { TARGET_KEYS, SEND_COOLDOWN_MS }
