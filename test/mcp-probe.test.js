// MCP 探测：两种帧格式解析 + 假进程的 initialize/tools/list 流程。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createRpcParser, probeStdio } from '../lib/mcp-probe.js'

test('解析换行 JSON 与 Content-Length 两种帧', () => {
  const messages = []
  const push = createRpcParser((message) => messages.push(message))
  push('{"jsonrpc":"2.0","id":1,"result":{}}\n{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n')
  assert.equal(messages.length, 2)
  const body = JSON.stringify({ jsonrpc: '2.0', id: 3, result: { ok: true } })
  push('Content-Length: ' + String(body.length) + '\r\n\r\n' + body)
  assert.equal(messages[2].id, 3)
})

test('probeStdio：发 initialize，收到后发 tools/list，返回工具列表', async () => {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.stdin = new PassThrough()
  child.kill = () => {}
  const sent = []
  child.stdin.on('data', (chunk) => {
    const message = JSON.parse(String(chunk).trim())
    sent.push(message.method)
    if (message.id === 1) {
      child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'demo', version: '1.0.0' } } }) + '\n')
    }
    if (message.id === 2) {
      child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'search', description: '搜索' }] } }) + '\n')
    }
  })
  const result = await probeStdio({
    command: 'demo', spawnImpl: () => child, timeoutMs: 2000,
  })
  assert.equal(result.ok, true)
  assert.equal(result.server.name, 'demo')
  assert.deepEqual(result.tools.map((tool) => tool.name), ['search'])
  assert.deepEqual(sent, ['initialize', 'notifications/initialized', 'tools/list'])
})

test('probeStdio：缺少 command 直接失败', async () => {
  const result = await probeStdio({ command: '' })
  assert.equal(result.ok, false)
  assert.match(result.error, /command/)
})
