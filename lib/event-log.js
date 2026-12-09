// 操作事件日志（M22）：Hub 自己的 MCP 探测/启停、provider 测试、依赖验证等。
// 与审计日志分开：审计只记「真正执行过的命令」，事件记「面板上发生的操作」。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MAX_EVENTS = 500
export const EVENTS_FILE_DEFAULT = path.join(os.homedir(), '.connector-hub', 'events.jsonl')

function target(file) {
  return typeof file === 'string' && file !== '' ? file : EVENTS_FILE_DEFAULT
}

/** 追加一条操作事件；超过 500 条时重写文件保留尾部。 */
export function appendHubEvent(entry, file) {
  const eventsFile = target(file)
  const record = {
    at: new Date().toISOString(),
    kind: String(entry.kind || 'ops'),
    level: String(entry.level || 'info'),
    message: String(entry.message || '').slice(0, 500),
    detail: String(entry.detail || '').slice(0, 500),
  }
  try {
    fs.mkdirSync(path.dirname(eventsFile), { recursive: true, mode: 0o700 })
    const existing = readHubEvents({ limit: MAX_EVENTS + 1, file: eventsFile }).entries
    existing.push(record)
    const kept = existing.slice(-MAX_EVENTS)
    fs.writeFileSync(eventsFile, kept.map(function (item) { return JSON.stringify(item) }).join('\n') + (kept.length > 0 ? '\n' : ''), { encoding: 'utf8', mode: 0o600 })
    return record
  } catch (error) {
    return null
  }
}

/** 读取操作事件；query/level/kindPrefix 过滤。 */
export function readHubEvents(options = {}) {
  const eventsFile = target(options.file)
  const query = String(options.query || '').trim().toLowerCase()
  const level = String(options.level || '').trim()
  const kindPrefix = String(options.kind || '').trim()
  let lines = []
  try {
    if (fs.existsSync(eventsFile)) lines = fs.readFileSync(eventsFile, 'utf8').split('\n').filter(function (line) { return line.trim() !== '' })
  } catch (error) {
    lines = []
  }
  const entries = []
  for (const line of lines) {
    let item = null
    try {
      item = JSON.parse(line)
    } catch (error) {
      continue
    }
    if (item === null || typeof item !== 'object') continue
    const record = {
      at: String(item.at || ''),
      kind: String(item.kind || 'ops'),
      level: String(item.level || 'info'),
      message: String(item.message || ''),
      detail: String(item.detail || ''),
    }
    if (level !== '' && record.level !== level) continue
    if (kindPrefix !== '' && record.kind.indexOf(kindPrefix) !== 0) continue
    if (query !== '' && (record.kind + ' ' + record.message + ' ' + record.detail).toLowerCase().indexOf(query) === -1) continue
    entries.push(record)
  }
  return { ok: true, path: eventsFile, entries, total: entries.length }
}
