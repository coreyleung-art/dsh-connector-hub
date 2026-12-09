#!/usr/bin/env node
/**
 * stdio → HTTP MCP 代理（M23）。
 * DSH 的 MCP client 只会读 stdio；这里把 JSON-RPC 行转发到远程 /mcp，
 * 并用 Hub 凭据文件里的 FLOWERCLAW_MCP_KEY 作为 X-MCP-Key（不写进 patch）。
 *
 * 用法：
 *   node remote-mcp-proxy.js --url https://flowerclaw.meetfunbp.com/mcp --key-env FLOWERCLAW_MCP_KEY
 *   node remote-mcp-proxy.js --url ... --check   # 只做 initialize/tools/list 自检
 */
import readline from 'node:readline'
import { loadConfig } from '../lib/config.js'

function argValue(argv, name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] !== undefined ? String(argv[index + 1]) : fallback
}

export function sseData(text) {
  const out = []
  let buffer = ''
  for (const line of String(text).split('\n')) {
    const trimmed = line.replace(/\r$/, '')
    if (trimmed === '') {
      if (buffer !== '') {
        out.push(buffer)
        buffer = ''
      }
      continue
    }
    if (trimmed.startsWith('data:')) buffer += trimmed.slice(5).trimStart()
  }
  if (buffer !== '') out.push(buffer)
  return out.filter(function (item) { return item.trim() !== '' })
}

export function readKey(keyEnv, env, options = {}) {
  const source = env || process.env
  if (source && typeof source[keyEnv] === 'string' && source[keyEnv] !== '') return source[keyEnv]
  if (options.noConfig === true) return ''
  try {
    const loaded = loadConfig(options.credentialsFile ? { credentialsFile: options.credentialsFile } : {})
    const value = loaded && loaded.secrets ? loaded.secrets[keyEnv] : ''
    return typeof value === 'string' ? value : ''
  } catch (error) {
    return ''
  }
}

function rpcError(message, id) {
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code: -32000, message: String(message) } }
}

async function main() {
  const argv = process.argv.slice(2)
  const url = argValue(argv, '--url', 'https://flowerclaw.meetfunbp.com/mcp')
  const keyEnv = argValue(argv, '--key-env', 'FLOWERCLAW_MCP_KEY')
  const key = readKey(keyEnv)
  if (key === '') {
    process.stderr.write('[' + keyEnv + '] 未配置：请在 Connector Hub → 环境变量 → 自定义凭据里保存\n')
    process.exit(2)
  }
  let sessionId = ''

  async function post(message) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-mcp-key': key,
    }
    if (sessionId !== '') headers['mcp-session-id'] = sessionId
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message) })
    const sid = response.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const text = await response.text()
    const type = String(response.headers.get('content-type') || '')
    if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + text.slice(0, 300))
    const messages = type.indexOf('text/event-stream') >= 0 ? sseData(text) : (text.trim() === '' ? [] : [text])
    const parsed = []
    for (const item of messages) {
      try { parsed.push(JSON.parse(item)) } catch (error) { /* 忽略非 JSON keep-alive */ }
    }
    return parsed
  }

  if (argv.includes('--check')) {
    try {
      const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'connector-hub-proxy', version: '1.0.0' } } })
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
      const tools = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
      const toolList = tools.map(function (item) { return item && item.result && Array.isArray(item.result.tools) ? item.result.tools : [] }).flat()
      process.stdout.write(JSON.stringify({ ok: true, url, initialized: init.length > 0, tools: toolList.map(function (tool) { return tool.name }) }) + '\n')
      process.exit(0)
    } catch (error) {
      process.stdout.write(JSON.stringify({ ok: false, url, error: String(error && error.message ? error.message : error) }) + '\n')
      process.exit(1)
    }
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  let chain = Promise.resolve()
  rl.on('line', function (line) {
    const text = line.trim()
    if (text === '') return
    let message = null
    try {
      message = JSON.parse(text)
    } catch (error) {
      process.stdout.write(JSON.stringify(rpcError('代理收到非法 JSON')) + '\n')
      return
    }
    const hasId = message && message.id !== undefined && message.id !== null
    // 串行转发，避免 initialize 与 tools/list 竞争 session。
    chain = chain.then(function () {
      return post(message).then(function (responses) {
        for (const response of responses) process.stdout.write(JSON.stringify(response) + '\n')
      }).catch(function (error) {
        if (hasId) process.stdout.write(JSON.stringify(rpcError(String(error && error.message ? error.message : error), message.id)) + '\n')
        else process.stderr.write('[remote-mcp-proxy] ' + String(error && error.message ? error.message : error) + '\n')
      })
    })
  })
  rl.on('close', function () { chain.then(function () { process.exit(0) }) })
}

if (process.argv[1] && /remote-mcp-proxy\.js$/.test(String(process.argv[1]).replace(/\\/g, '/'))) {
  main()
}
