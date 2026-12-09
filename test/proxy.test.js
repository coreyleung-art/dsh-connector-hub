// 远程 MCP 代理：SSE 解析与凭据读取。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sseData, readKey } from '../bin/remote-mcp-proxy.js'
import { expandArgs } from '../bin/credential-runner.js'

test('SSE data 行解析（多事件）', () => {
  const text = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\ndata: {"jsonrpc":"2.0","id":2}\n\n: keep-alive\n'
  const out = sseData(text)
  assert.equal(out.length, 2)
  assert.match(out[0], /"id":1/)
  assert.match(out[1], /"id":2/)
})

test('readKey：环境变量优先，缺失返回空', () => {
  assert.equal(readKey('FLOWERCLAW_MCP_KEY', { FLOWERCLAW_MCP_KEY: 'k-test' }), 'k-test')
  assert.equal(readKey('FLOWERCLAW_MCP_KEY', {}, { noConfig: true }), '')
})

test('runner：args 里的 ${VAR} 用 env 替换，未知保留', () => {
  const out = expandArgs(['-a', '${LARK_APP_ID}', '${MISSING}'], { LARK_APP_ID: 'cli_x' })
  assert.deepEqual(out, ['-a', 'cli_x', '${MISSING}'])
})
