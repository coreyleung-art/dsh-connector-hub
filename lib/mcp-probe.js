/**
 * MCP 连接探测（M17）：真实执行 initialize + tools/list。
 * 仅使用 DSH 配置里的 command/args/url，不接受客户端传入命令。
 */
import { spawn } from 'node:child_process'

const IS_WINDOWS = process.platform === 'win32'
const DEFAULT_TIMEOUT_MS = 12000
const MAX_TOOLS = 60

/** 解析 MCP stdio 的两种帧：换行 JSON 与 Content-Length 分帧。 */
export function createRpcParser(onMessage) {
  let buffer = ''
  return function push(chunk) {
    buffer += String(chunk || '')
    for (;;) {
      const header = buffer.match(/^Content-Length:\s*(\d+)\r?\n(?:[^\r\n]*\r?\n)*\r?\n/i)
      if (header !== null) {
        const start = header[0].length
        const length = Number(header[1])
        if (buffer.length < start + length) return
        const payload = buffer.slice(start, start + length)
        buffer = buffer.slice(start + length)
        try { onMessage(JSON.parse(payload)) } catch (error) { void error }
        continue
      }
      const newline = buffer.indexOf('\n')
      if (newline === -1) return
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line === '') continue
      try { onMessage(JSON.parse(line)) } catch (error) { void error }
    }
  }
}

function normalizeTools(result) {
  const list = result && Array.isArray(result.tools) ? result.tools : []
  return list.slice(0, MAX_TOOLS).map(function (tool) {
    return {
      name: String(tool.name || ''),
      description: String(tool.description || '').replace(/\s+/g, ' ').slice(0, 140),
    }
  }).filter(function (tool) { return tool.name !== '' })
}

/** stdio：initialize → notifications/initialized → tools/list。 */
export function probeStdio(options = {}) {
  const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const spawnImpl = typeof options.spawnImpl === 'function' ? options.spawnImpl : spawn
  const command = String(options.command || '')
  const args = Array.isArray(options.args) ? options.args.map(String) : []
  const env = options.env !== null && typeof options.env === 'object' ? options.env : {}
  if (command === '') return Promise.resolve({ ok: false, error: '缺少 command', tools: [], stderr: '' })
  return new Promise(function (resolve) {
    const startedAt = Date.now()
    let stderr = ''
    let settled = false
    let serverInfo = {}
    let child
    const finish = function (result) {
      if (settled) return
      settled = true
      try { if (child !== undefined) child.kill() } catch (error) { void error }
      resolve(Object.assign({ latency_ms: Date.now() - startedAt, stderr: stderr.slice(-800) }, result))
    }
    try {
      child = spawnImpl(command, args, {
        cwd: options.cwd || undefined,
        env: Object.assign({}, process.env, env),
        windowsHide: true,
        shell: IS_WINDOWS,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ ok: false, error: error && error.message ? error.message : '启动失败', tools: [], stderr: '' })
      return
    }
    const timer = setTimeout(function () { finish({ ok: false, error: '超时（' + String(timeoutMs) + 'ms）', tools: [] }) }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    const send = function (message) {
      try { child.stdin.write(JSON.stringify(message) + '\n') } catch (error) { void error }
    }
    const parse = createRpcParser(function (message) {
      if (message.id === 1 && message.result !== undefined) {
        serverInfo = message.result.serverInfo !== null && typeof message.result.serverInfo === 'object' ? message.result.serverInfo : {}
        send({ jsonrpc: '2.0', method: 'notifications/initialized' })
        send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
        return
      }
      if (message.id === 2) {
        clearTimeout(timer)
        finish({
          ok: message.error === undefined,
          error: message.error === undefined ? '' : String(message.error.message || 'tools/list 失败'),
          server: serverInfo,
          tools: message.error === undefined ? normalizeTools(message.result) : [],
        })
        return
      }
      if (message.id === 1 && message.error !== undefined) {
        clearTimeout(timer)
        finish({ ok: false, error: String(message.error.message || 'initialize 失败'), tools: [] })
      }
    })
    child.stdout.on('data', function (chunk) { parse(String(chunk)) })
    child.stderr.on('data', function (chunk) { stderr += String(chunk) })
    child.on('error', function (error) { clearTimeout(timer); finish({ ok: false, error: error && error.message ? error.message : '进程错误', tools: [] }) })
    child.on('exit', function (code) { if (settled !== true) { clearTimeout(timer); finish({ ok: false, error: '进程退出（' + String(code) + '）', tools: [] }) } })
    send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'connector-hub', version: '1.0.0' } },
    })
  })
}

/** streamable-http：JSON 或 SSE 响应都兼容。 */
export async function probeHttp(options = {}) {
  const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const url = String(options.url || '')
  const headers = Object.assign({ 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, options.headers || {})
  if (url === '') return { ok: false, error: '缺少 url', tools: [] }
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(function () { controller.abort() }, timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'POST', headers: headers, signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'connector-hub', version: '1.0.0' } },
      }),
    })
    const text = await response.text()
    if (!response.ok) return { ok: false, error: 'HTTP ' + String(response.status), tools: [], latency_ms: Date.now() - startedAt }
    const payload = text.trim().startsWith('{') ? JSON.parse(text) : parseSse(text)
    if (payload && payload.error) return { ok: false, error: String(payload.error.message || 'initialize 失败'), tools: [], latency_ms: Date.now() - startedAt }
    return {
      ok: true,
      server: payload && payload.result ? payload.result.serverInfo || {} : {},
      tools: [],
      latency_ms: Date.now() - startedAt,
      note: 'HTTP 连接成功；tools/list 需带会话，暂未自动拉取',
    }
  } catch (error) {
    return { ok: false, error: error && error.name === 'AbortError' ? '超时' : (error && error.message ? error.message : '请求失败'), tools: [], latency_ms: Date.now() - startedAt }
  } finally {
    clearTimeout(timer)
  }
}

function parseSse(text) {
  const lines = String(text || '').split(/\r?\n/)
  let data = ''
  for (const line of lines) {
    if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  if (data === '') return null
  try { return JSON.parse(data) } catch (error) { return null }
}
