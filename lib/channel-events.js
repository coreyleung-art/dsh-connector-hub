/**
 * 通道事件（M7 追加）：飞书 webhook 回显 + Telegram 长轮询，事件落盘成小型收件箱。
 *
 * 边界：
 *  - 只保留最近 50 条，摘要化（文本截断 200 字），不落原始 payload；
 *  - 飞书加密事件（Encrypt Key）不做 AES 解密，只支持明文模式 + verification token 校验；
 *  - 企业微信/钉钉/Slack/Discord 的 webhook 需要各自签名校验，本期只留接收端点并标注未验证。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { join } from 'node:path'
import { homedir } from 'node:os'

const MAX_EVENTS = 50
const MAX_TEXT = 200
const EVENTS_FILE = join(homedir(), '.connector-hub', 'channel-events.json')
const SUBS_FILE = join(homedir(), '.connector-hub', 'channel-subs.json')

function readJson(file, fallback) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : fallback
  } catch (error) {
    return fallback
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + '.tmp-' + String(process.pid)
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, file)
  try { chmodSync(file, 0o600) } catch (error) { void error }
}

export function readEvents(file) {
  const data = readJson(file || EVENTS_FILE, { events: [], telegram_offset: 0 })
  return {
    events: Array.isArray(data.events) ? data.events : [],
    telegram_offset: typeof data.telegram_offset === 'number' ? data.telegram_offset : 0,
  }
}

export function appendEvent(entry, file) {
  const target = file || EVENTS_FILE
  const data = readEvents(target)
  const event = Object.assign({ at: new Date().toISOString() }, entry)
  data.events = data.events.concat([event]).slice(-MAX_EVENTS)
  writeJson(target, data)
  return event
}

export function setTelegramOffset(offset, file) {
  const target = file || EVENTS_FILE
  const data = readEvents(target)
  data.telegram_offset = Number(offset) || 0
  writeJson(target, data)
}

export function readSubs(file) {
  const data = readJson(file || SUBS_FILE, { telegram: false })
  return { telegram: data.telegram === true }
}

export function writeSubs(subs, file) {
  writeJson(file || SUBS_FILE, { telegram: subs.telegram === true })
}

function clip(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
}

/** 飞书回调：url_verification 回 challenge；消息事件归一化。 */
export function handleFeishu(body, options = {}) {
  const data = body !== null && typeof body === 'object' ? body : {}
  if (data.type === 'url_verification') {
    if (options.verificationToken !== undefined && options.verificationToken !== '' && data.token !== options.verificationToken) {
      return { status: 403, body: { ok: false, error: 'verification token 不匹配' } }
    }
    return { status: 200, body: { challenge: String(data.challenge || '') } }
  }
  const header = data.header !== null && typeof data.header === 'object' ? data.header : {}
  if (options.verificationToken !== undefined && options.verificationToken !== '' && header.token !== options.verificationToken) {
    return { status: 403, body: { ok: false, error: 'verification token 不匹配' } }
  }
  const event = data.event !== null && typeof data.event === 'object' ? data.event : {}
  const message = event.message !== null && typeof event.message === 'object' ? event.message : {}
  let text = ''
  try {
    const content = JSON.parse(message.content || '{}')
    text = typeof content.text === 'string' ? content.text : ''
  } catch (error) {
    text = ''
  }
  const sender = event.sender !== null && typeof event.sender === 'object' ? event.sender : {}
  return {
    status: 200,
    body: { ok: true },
    event: {
      channel: 'feishu',
      kind: String(header.event_type || 'unknown'),
      text: clip(text),
      sender: String(sender.sender_id && sender.sender_id.open_id ? sender.sender_id.open_id : ''),
      chat_id: String(message.chat_id || ''),
    },
  }
}

/** Telegram update → 归一化事件。 */
export function normalizeTelegram(update) {
  const data = update !== null && typeof update === 'object' ? update : {}
  const message = data.message || data.edited_message || data.channel_post || null
  if (message === null || typeof message !== 'object') return null
  const chat = message.chat !== null && typeof message.chat === 'object' ? message.chat : {}
  const from = message.from !== null && typeof message.from === 'object' ? message.from : {}
  return {
    channel: 'telegram',
    kind: 'message',
    text: clip(message.text || message.caption || ''),
    sender: String(from.username || from.id || ''),
    chat_id: String(chat.id || ''),
    update_id: typeof data.update_id === 'number' ? data.update_id : 0,
  }
}

/** 轮询一次 Telegram getUpdates（不落盘，供测试与轮询器复用）。 */
export async function pollTelegramOnce(options) {
  const token = String(options.token || '')
  if (token === '') throw new Error('缺少 Telegram token')
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  const offset = Number(options.offset) || 0
  const url = 'https://api.telegram.org/bot' + token + '/getUpdates?timeout=0' + (offset > 0 ? '&offset=' + String(offset) : '')
  const response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(15_000) })
  const data = await response.json().catch(function () { return {} })
  if (data.ok !== true) throw new Error(String(data.description || 'getUpdates 失败'))
  const updates = Array.isArray(data.result) ? data.result : []
  let nextOffset = offset
  for (const update of updates) {
    if (typeof update.update_id === 'number') nextOffset = Math.max(nextOffset, update.update_id + 1)
  }
  return { updates: updates, next_offset: nextOffset }
}

/**
 * Telegram 长轮询：每 intervalMs 拉一次，事件写进收件箱；返回 stop()。
 * token 通过 getToken 每次解析（配置可能变化），失败不抛给调用方。
 */
export function startTelegramPolling(options) {
  const intervalMs = typeof options.intervalMs === 'number' ? options.intervalMs : 20_000
  let stopped = false
  let timer = null
  async function tick() {
    if (stopped) return
    try {
      const token = await options.getToken()
      if (typeof token !== 'string' || token === '') return
      const current = readEvents(options.file)
      const result = await pollTelegramOnce({ token: token, offset: current.telegram_offset, fetchImpl: options.fetchImpl })
      for (const update of result.updates) {
        const event = normalizeTelegram(update)
        if (event !== null) appendEvent(event, options.file)
      }
      if (result.next_offset !== current.telegram_offset) setTelegramOffset(result.next_offset, options.file)
      if (typeof options.onEvent === 'function' && result.updates.length > 0) options.onEvent(result.updates.length)
    } catch (error) {
      if (typeof options.onError === 'function') options.onError(error)
    }
  }
  timer = setInterval(tick, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  tick()
  return function stop() {
    stopped = true
    if (timer !== null) clearInterval(timer)
  }
}

export { EVENTS_FILE, SUBS_FILE, MAX_EVENTS }
