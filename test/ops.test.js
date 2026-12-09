// 运维：版本清单与审计日志（解析/筛选/轮转）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readAuditLog, rotateAuditLog, collectVersionInfo, readAllLogs } from '../lib/ops.js'
import { appendHubEvent, readHubEvents } from '../lib/event-log.js'

function tempAudit(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-ops-'))
  const file = path.join(dir, 'audit.jsonl')
  fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8')
  return { dir, file }
}

test('审计日志：解析、筛选、统计', () => {
  const { dir, file } = tempAudit([
    JSON.stringify({ at: '2026-11-05T01:00:00.000Z', vendor: 'action:aws', template: 'install', status: 'success', exit_code: 0, elapsed_ms: 1200, argv_hash: 'aaa' }),
    JSON.stringify({ at: '2026-11-05T01:01:00.000Z', vendor: 'action:aws', template: 'login', status: 'failed', exit_code: 1, elapsed_ms: 300, argv_hash: 'bbb' }),
    'not-json',
  ])
  try {
    const all = readAuditLog(file, { limit: 10 })
    assert.equal(all.ok, true)
    assert.equal(all.stats.total, 2)
    assert.equal(all.stats.success, 1)
    assert.equal(all.stats.failed, 1)
    assert.equal(all.entries.length, 2)
    const failed = readAuditLog(file, { status: 'failed' })
    assert.equal(failed.entries.length, 1)
    assert.equal(failed.entries[0].template, 'login')
    const query = readAuditLog(file, { query: 'aaa' })
    assert.equal(query.entries.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('审计日志：清理必须确认，确认后轮转不删除', () => {
  const { dir, file } = tempAudit([JSON.stringify({ at: 'x', vendor: 'action:test', template: 'install', status: 'success' })])
  try {
    assert.equal(rotateAuditLog(file, {}).ok, false)
    const result = rotateAuditLog(file, { confirm: true })
    assert.equal(result.ok, true)
    assert.ok(result.rotated_to)
    assert.ok(fs.existsSync(result.rotated_to))
    assert.equal(fs.readFileSync(file, 'utf8'), '')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('版本清单：含 Hub / Node / 依赖汇总', async () => {
  const info = await collectVersionInfo({ hubVersion: '6.26.0' })
  assert.equal(info.hub.version, '6.26.0')
  assert.ok(info.runtime.node.length > 0)
  assert.equal(typeof info.deps.counts, 'object')
  assert.ok(Array.isArray(info.deps.outdated))
})

test('操作事件：追加、读取、过滤', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-events-'))
  const file = path.join(dir, 'events.jsonl')
  try {
    appendHubEvent({ kind: 'mcp.test', level: 'info', message: 'notion 通过' }, file)
    appendHubEvent({ kind: 'mcp.test', level: 'error', message: 'linear 失败' }, file)
    const all = readHubEvents({ file })
    assert.equal(all.total, 2)
    const errors = readHubEvents({ file, level: 'error' })
    assert.equal(errors.total, 1)
    assert.match(errors.entries[0].message, /linear/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('合并日志：审计 + 操作 + 通道，支持按来源过滤', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-all-'))
  const audit = path.join(dir, 'audit.jsonl')
  const events = path.join(dir, 'events.jsonl')
  const channel = path.join(dir, 'channel-events.json')
  try {
    fs.writeFileSync(audit, JSON.stringify({ at: '2026-11-05T01:00:00.000Z', vendor: 'action:aws', template: 'install', status: 'success', exit_code: 0, elapsed_ms: 10 }) + '\n', 'utf8')
    appendHubEvent({ kind: 'mcp.test', level: 'error', message: 'notion 失败' }, events)
    fs.writeFileSync(channel, JSON.stringify({ events: [{ at: '2026-11-05T00:50:00.000Z', channel: 'feishu', summary: '收到回调' }], telegram_offset: 0 }), 'utf8')
    const all = readAllLogs({ auditFile: audit, eventsFile: events, channelFile: channel })
    assert.equal(all.stats.sources.audit, 1)
    assert.equal(all.stats.sources.event, 1)
    assert.equal(all.stats.sources.channel, 1)
    assert.equal(all.entries.length, 3)
    const onlyChannel = readAllLogs({ auditFile: audit, eventsFile: events, channelFile: channel, source: 'channel' })
    assert.equal(onlyChannel.entries.length, 1)
    assert.match(onlyChannel.entries[0].title, /channel/)
    const failed = readAllLogs({ auditFile: audit, eventsFile: events, channelFile: channel, status: 'failed' })
    assert.equal(failed.entries.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
