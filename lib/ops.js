// 运维 tab：版本清单 + 审计日志（只读为主；清理需显式确认并轮转文件）。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { collectDeps } from './deps.js'
import { readHubEvents } from './event-log.js'
import { readEvents } from './channel-events.js'

function safeReadLines(file, maxLines) {
  try {
    if (!fs.existsSync(file)) return { exists: false, lines: [] }
    const raw = fs.readFileSync(file, 'utf8')
    const lines = raw.split('\n').filter(function (line) { return line.trim() !== '' })
    return { exists: true, lines: lines.slice(Math.max(0, lines.length - maxLines)) }
  } catch (error) {
    return { exists: false, lines: [], error: error && error.message ? error.message : '读取失败' }
  }
}

/** 审计日志：解析、筛选、统计；limit 取尾部。 */
export function readAuditLog(file, options = {}) {
  const limit = Math.min(500, Math.max(1, Number(options.limit) || 200))
  const query = String(options.query || '').trim().toLowerCase()
  const status = String(options.status || '').trim()
  const vendor = String(options.vendor || '').trim()
  const read = safeReadLines(file, 2000)
  const entries = []
  for (const line of read.lines) {
    let record = null
    try {
      record = JSON.parse(line)
    } catch (error) {
      continue
    }
    if (record === null || typeof record !== 'object') continue
    const item = {
      at: String(record.at || ''),
      vendor: String(record.vendor || ''),
      template: String(record.template || ''),
      status: String(record.status || ''),
      exit_code: record.exit_code === undefined ? null : record.exit_code,
      elapsed_ms: Number(record.elapsed_ms) || 0,
      argv_hash: String(record.argv_hash || ''),
    }
    if (status !== '' && item.status !== status) continue
    if (vendor !== '' && item.vendor.indexOf(vendor) === -1) continue
    if (query !== '' && (item.vendor + ' ' + item.template + ' ' + item.status + ' ' + item.argv_hash).toLowerCase().indexOf(query) === -1) continue
    entries.push(item)
  }
  const stats = { total: entries.length, success: 0, failed: 0, other: 0 }
  for (const item of entries) {
    if (item.status === 'success') stats.success += 1
    else if (item.status === 'failed' || item.status === 'error') stats.failed += 1
    else stats.other += 1
  }
  return {
    ok: true,
    path: file,
    exists: read.exists === true,
    size: read.exists === true ? (function () { try { return fs.statSync(file).size } catch (error) { return 0 } })() : 0,
    stats: stats,
    total_scanned: read.lines.length,
    entries: entries.slice(-limit).reverse(),
  }
}

/** 清理审计日志：先轮转为 .bak-<时间戳>，不直接删除历史。 */
export function rotateAuditLog(file, options = {}) {
  if (options.confirm !== true) return { ok: false, error: '需要显式确认（confirm:true）' }
  try {
    if (!fs.existsSync(file)) return { ok: true, rotated_to: null, note: '没有审计日志，无需清理' }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = file + '.bak-' + stamp
    fs.renameSync(file, target)
    fs.writeFileSync(file, '', { encoding: 'utf8', mode: 0o600 })
    return { ok: true, rotated_to: target, note: '已轮转，新日志从空文件开始' }
  } catch (error) {
    return { ok: false, error: '清理失败：' + (error && error.message ? error.message : '未知错误') }
  }
}

/** 合并三类来源：审计（命令）、操作事件（面板动作）、通道事件（webhook/轮询）。 */
export function readAllLogs(options = {}) {
  const source = String(options.source || '').trim()
  const status = String(options.status || '').trim()
  const query = String(options.query || '').trim().toLowerCase()
  const limit = Math.min(500, Math.max(1, Number(options.limit) || 200))
  const sources = { audit: 0, event: 0, channel: 0 }
  const merged = []

  if (source === '' || source === 'audit') {
    const audit = readAuditLog(options.auditFile, { limit: 2000 })
    for (const item of audit.entries) {
      sources.audit += 1
      merged.push({
        source: 'audit',
        at: item.at,
        title: item.vendor + ' · ' + item.template,
        message: item.exit_code === null ? 'exit —' : 'exit ' + String(item.exit_code),
        status: item.status === 'success' ? 'success' : (item.status === 'failed' ? 'failed' : (item.status || 'other')),
        elapsed_ms: item.elapsed_ms,
      })
    }
  }
  if (source === '' || source === 'event') {
    const events = readHubEvents({ file: options.eventsFile, limit: 2000 }).entries
    for (const item of events) {
      sources.event += 1
      merged.push({
        source: 'event',
        at: item.at,
        title: item.kind,
        message: item.message + (item.detail === '' ? '' : ' · ' + item.detail),
        status: item.level === 'error' ? 'failed' : 'success',
        elapsed_ms: 0,
      })
    }
  }
  if (source === '' || source === 'channel') {
    const channel = readEvents(options.channelFile).events
    for (const item of channel) {
      sources.channel += 1
      const title = String(item.channel || item.source || item.kind || 'channel')
      const message = String(item.summary || item.text || item.message || '').slice(0, 300)
      merged.push({
        source: 'channel',
        at: String(item.at || ''),
        title: 'channel · ' + title,
        message: message,
        status: 'received',
        elapsed_ms: 0,
      })
    }
  }

  let entries = merged
  if (status !== '') entries = entries.filter(function (item) { return item.status === status })
  if (query !== '') entries = entries.filter(function (item) { return (item.title + ' ' + item.message).toLowerCase().indexOf(query) !== -1 })
  entries.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)) })
  const stats = { total: entries.length, success: 0, failed: 0, other: 0, sources: sources }
  for (const item of entries) {
    if (item.status === 'success') stats.success += 1
    else if (item.status === 'failed') stats.failed += 1
    else stats.other += 1
  }
  return {
    ok: true,
    source: source === '' ? 'all' : source,
    scanned: merged.length,
    stats,
    entries: entries.slice(-limit).reverse(),
  }
}

/** 版本清单：Hub / DSH / Node / 包管理器 / 平台 + 依赖汇总。 */
export async function collectVersionInfo(options = {}) {
  const deps = await collectDeps({ runner: options.runner, now: options.now })
  const items = deps.items || []
  const byId = {}
  for (const item of items) byId[item.id] = item
  return {
    ok: true,
    hub: {
      version: String(options.hubVersion || 'unknown'),
      plugin: 'dsh-connector-hub',
      profile: String(process.env.DSH_PROFILE || os.homedir() + '/.dsh/profiles/desktop'),
    },
    runtime: {
      dsh: String(process.env.DSH_VERSION || 'unknown'),
      node: String(process.versions.node || ''),
      v8: String(process.versions.v8 || ''),
      platform: process.platform,
      arch: process.arch,
      electron: String(process.versions.electron || ''),
    },
    managers: {
      pnpm: byId.pnpm ? String(byId.pnpm.version || '') : '',
      npm: byId.pnpm ? '随 Node' : '',
      python: byId.python ? String(byId.python.version || '') : '',
      pip: byId.pip ? String(byId.pip.version || '') : '',
    },
    deps: {
      counts: deps.counts || {},
      total: items.length,
      outdated: items.filter(function (item) { return item.status === 'outdated' }).map(function (item) { return item.id }),
      managed: items.filter(function (item) { return item.status === 'managed' }).map(function (item) { return item.id }),
    },
    checked_at: new Date().toISOString(),
  }
}
