// MCP 补丁生成：可生成/不可生成、提示词内容。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildMcpPatch, buildApplyPrompt, findCatalogEntry } from '../lib/mcp-patch.js'

test('可生成：stdio 条目有 snippet', () => {
  const entry = findCatalogEntry('notion-mcp')
  assert.ok(entry !== null)
  const patch = buildMcpPatch(entry)
  assert.equal(patch.ok, true)
  assert.match(patch.patch, /insert:/)
  assert.match(patch.patch, /dsh-mcp-client/)
  assert.ok(patch.patch.endsWith('\n'))
})

test('不可生成：bundle 与缺模板的 stdio 明确拒绝', () => {
  const bundle = buildMcpPatch(findCatalogEntry('feishu-dsh-bundle'))
  assert.equal(bundle.ok, false)
  assert.match(bundle.error, /stdio|安装说明/)
  const empty = buildMcpPatch({ id: 'x', name: 'x', kind: 'mcp-stdio', snippet: '' })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /patch 模板/)
})

test('应用提示词包含条目与 patch', () => {
  const entry = findCatalogEntry('notion-mcp')
  const patch = buildMcpPatch(entry)
  const prompt = buildApplyPrompt(entry, patch.patch)
  assert.match(prompt, /cordis\.patch\.yml/)
  assert.match(prompt, /notion-mcp|Notion/)
  assert.match(prompt, /```yaml/)
  assert.match(prompt, /row id 不冲突/)
})

test('百度网盘 MCP：生成上传型 patch', () => {
  const entry = findCatalogEntry('baidu-netdisk-mcp')
  assert.ok(entry !== null)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-patch-'))
  try {
    const patch = buildMcpPatch(entry, { secrets: { BAIDU_ACCESS_TOKEN: 'baidu-token-for-test' }, envDir: dir })
    assert.equal(patch.ok, true)
    assert.match(patch.patch, /netdisk-mcp-server/)
    assert.match(patch.patch, /credential-runner\.js/)
    assert.match(patch.patch, /--env-file/)
    assert.equal(patch.patch.includes('baidu-token-for-test'), false, 'patch 不得出现明文 token')
    assert.ok(patch.env_file.endsWith('.env'))
    assert.equal(fs.readFileSync(patch.env_file, 'utf8').includes('baidu-token-for-test'), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Flowerclaw：生成代理 patch，不写明文 Key', () => {
  const entry = findCatalogEntry('flowerclaw-mcp')
  assert.ok(entry !== null)
  const patch = buildMcpPatch(entry)
  assert.equal(patch.ok, true)
  assert.match(patch.patch, /remote-mcp-proxy\.js/)
  assert.match(patch.patch, /FLOWERCLAW_MCP_KEY/)
  assert.match(patch.patch, /flowerclaw\.meetfunbp\.com/)
  assert.equal(patch.patch.includes('k-secret'), false)
})

test('env runner：其余 MCP 条目不写占位符、不写明文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-runner-'))
  try {
    for (const id of ['feishu-official-mcp', 'wecom-mcp', 'notion-mcp', 'firecrawl-mcp', 'yuque-mcp', 'sentry-mcp']) {
      const entry = findCatalogEntry(id)
      assert.ok(entry !== null, id)
      const secrets = {}
      for (const key of entry.envKeys) secrets[key] = 'secret-value-for-' + key
      const patch = buildMcpPatch(entry, { secrets, envDir: dir })
      assert.equal(patch.ok, true, id)
      assert.match(patch.patch, /credential-runner\.js/, id)
      assert.equal(patch.patch.includes('<'), false, id + ' 仍有占位符')
      assert.equal(patch.patch.includes('secret-value-for-'), false, id + ' 含明文')
      assert.ok(patch.env_file.endsWith('.env'), id)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
