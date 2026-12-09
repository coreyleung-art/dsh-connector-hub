// 凭据领用租约（M24）：谁、领了哪些 key、用途、到期/撤销；列表不回显值。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const LEASES_FILE = path.join(os.homedir(), '.connector-hub', 'credential-leases.json')

function readAll(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file || LEASES_FILE, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch (error) {
    return []
  }
}

function writeAll(rows, file) {
  const target = file || LEASES_FILE
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, JSON.stringify(rows, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try { fs.chmodSync(target, 0o600) } catch (error) { void error }
}

function expire(rows) {
  const now = Date.now()
  let changed = false
  for (const row of rows) {
    if (row.status === 'active' && Date.parse(row.expires_at) <= now) {
      row.status = 'expired'
      row.values = {}
      changed = true
    }
  }
  return changed
}

/** 创建领用：返回明文 values 一次；落盘保留到撤销/过期。 */
export function createLease(options = {}) {
  const keys = Array.isArray(options.keys) ? options.keys.map(String) : []
  const agent = String(options.agent || '').trim()
  const purpose = String(options.purpose || '').trim()
  const ttl = Math.min(86400, Math.max(60, Number(options.ttl_seconds) || 3600))
  if (keys.length === 0) return { ok: false, error: 'keys 不能为空' }
  if (agent === '') return { ok: false, error: 'agent 必填（谁在领用）' }
  if (purpose.length < 3) return { ok: false, error: 'purpose 必填且至少 3 个字符（去干嘛了）' }
  const secrets = options.secrets || {}
  const values = {}
  const missing = []
  for (const key of keys) {
    if (typeof secrets[key] === 'string' && secrets[key] !== '') values[key] = secrets[key]
    else missing.push(key)
  }
  if (missing.length > 0) return { ok: false, error: '未配置的凭据：' + missing.join(', ') }
  const now = new Date()
  const row = {
    id: randomUUID().slice(0, 8),
    agent: agent.slice(0, 80),
    purpose: purpose.slice(0, 300),
    keys: keys,
    values: values,
    status: 'active',
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + ttl * 1000).toISOString(),
    returned_at: '',
  }
  const rows = readAll(options.file)
  rows.push(row)
  try {
    writeAll(rows.slice(-200), options.file)
  } catch (error) {
    return { ok: false, error: '写入领用记录失败：' + (error && error.message ? error.message : '未知错误') }
  }
  return { ok: true, lease_id: row.id, keys: keys, expires_at: row.expires_at, values: values }
}

/** 列表：不含 values；顺带把过期租约标记为 expired。 */
export function listLeases(options = {}) {
  const rows = readAll(options.file)
  if (expire(rows)) writeAll(rows, options.file)
  return rows.slice().reverse().map(function (row) {
    return {
      id: row.id,
      agent: row.agent,
      purpose: row.purpose,
      keys: row.keys,
      status: row.status,
      created_at: row.created_at,
      expires_at: row.expires_at,
      returned_at: row.returned_at || '',
    }
  })
}

export function revokeLease(id, options = {}) {
  const rows = readAll(options.file)
  const row = rows.find(function (item) { return item.id === String(id || '') })
  if (row === undefined) return { ok: false, error: '未找到租约' }
  if (row.status !== 'active') return { ok: false, error: '租约已不是 active：' + row.status }
  row.status = 'revoked'
  row.returned_at = new Date().toISOString()
  row.values = {}
  try { writeAll(rows, options.file) } catch (error) { return { ok: false, error: '写入领用记录失败' } }
  return { ok: true, id: row.id, status: row.status }
}

export function returnLease(id, options = {}) {
  const rows = readAll(options.file)
  const row = rows.find(function (item) { return item.id === String(id || '') })
  if (row === undefined) return { ok: false, error: '未找到租约' }
  if (row.status !== 'active') return { ok: false, error: '租约已不是 active：' + row.status }
  row.status = 'returned'
  row.returned_at = new Date().toISOString()
  row.values = {}
  try { writeAll(rows, options.file) } catch (error) { return { ok: false, error: '写入领用记录失败' } }
  return { ok: true, id: row.id, status: row.status }
}
