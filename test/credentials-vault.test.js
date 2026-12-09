// 凭据 env 文件与领用租约。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeEnvFile, readEnvFile, listEnvFiles } from '../lib/credential-env.js'
import { createLease, listLeases, revokeLease, returnLease } from '../lib/leases.js'

test('env 文件：写入 0600、读取、忽略非法键', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-env-'))
  try {
    const file = writeEnvFile('baidu-netdisk', { BAIDU_NETDISK_ACCESS_TOKEN: 'token-1', 'bad-key': 'x', EMPTY: '' }, dir)
    assert.ok(file.endsWith('baidu-netdisk.env'))
    const values = readEnvFile(file)
    assert.equal(values.BAIDU_NETDISK_ACCESS_TOKEN, 'token-1')
    assert.equal(values['bad-key'], undefined)
    assert.equal(values.EMPTY, undefined)
    assert.equal(listEnvFiles(dir).length, 1)
    assert.equal(fs.readFileSync(file, 'utf8').includes('token-1'), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('租约：必须 agent + purpose；列表不返回值；撤销/归还', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-lease-'))
  const file = path.join(dir, 'leases.json')
  const secrets = { FLOWERCLAW_MCP_KEY: 'k-1', FLOWERCLAW_USERNAME: 'u' }
  try {
    assert.equal(createLease({ keys: ['FLOWERCLAW_MCP_KEY'], agent: '', purpose: '做任务', secrets, file }).ok, false)
    assert.equal(createLease({ keys: ['FLOWERCLAW_MCP_KEY'], agent: 'agent-a', purpose: '', secrets, file }).ok, false)
    const lease = createLease({ keys: ['FLOWERCLAW_MCP_KEY'], agent: 'agent-a', purpose: '调用 MCP', secrets, file })
    assert.equal(lease.ok, true)
    assert.equal(lease.values.FLOWERCLAW_MCP_KEY, 'k-1')
    const listed = listLeases({ file })
    assert.equal(listed.length, 1)
    assert.equal(listed[0].values, undefined)
    assert.equal(listed[0].agent, 'agent-a')
    assert.equal(revokeLease(lease.lease_id, { file }).ok, true)
    assert.equal(listLeases({ file })[0].status, 'revoked')
    const second = createLease({ keys: ['FLOWERCLAW_MCP_KEY'], agent: 'agent-b', purpose: '测试归还', secrets, file })
    assert.equal(returnLease(second.lease_id, { file }).ok, true)
    assert.equal(listLeases({ file }).find(function (row) { return row.id === second.lease_id }).status, 'returned')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
