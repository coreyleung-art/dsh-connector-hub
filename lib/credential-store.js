/**
 * 统一凭据存储 v2（M4）：secrets（保留给现有 provider）+ profiles + refs + 轮换元数据。
 *
 * 规则：
 *  - 文件 0600 原子写；对外只给「有没有 / 来自哪 / 多久没轮换」，永不回显值；
 *  - refs 只声明「引用外部来源」（INI/JSON），list 时解析到「是否存在」，也不回显值；
 *  - 旧版扁平 {KEY: "value"} 自动按 secrets 读取，第一次写入时升级为 v2。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { labelEnv } from './labels.js'
import { dirname, extname } from 'node:path'
import { homedir } from 'node:os'

const PROFILE_PATTERN = /^[a-z0-9][a-z0-9._-]*:[A-Za-z0-9._-]+$/
const KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/
const MAX_KEYS = 24
const MAX_VALUE_CHARS = 2048
const ROTATE_AFTER_DAYS = 90

function expandHome(targetPath) {
  if (!targetPath.startsWith('~/')) return targetPath
  return homedir() + targetPath.slice(1)
}

function normalize(raw) {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const looksV2 = parsed.version === 2 || parsed.profiles !== undefined || parsed.refs !== undefined || parsed.secrets !== undefined
  if (looksV2) {
    return {
      version: 2,
      secrets: parsed.secrets && typeof parsed.secrets === 'object' && !Array.isArray(parsed.secrets) ? parsed.secrets : {},
      profiles: parsed.profiles && typeof parsed.profiles === 'object' && !Array.isArray(parsed.profiles) ? parsed.profiles : {},
      refs: parsed.refs && typeof parsed.refs === 'object' && !Array.isArray(parsed.refs) ? parsed.refs : {},
      meta: parsed.meta && typeof parsed.meta === 'object' && !Array.isArray(parsed.meta) ? parsed.meta : {},
    }
  }
  // v1：扁平 { KEY: value }
  return { version: 2, secrets: parsed, profiles: {}, refs: {}, meta: {} }
}

/** 读取存储；文件缺失/损坏都归为空存储，不抛错。 */
export function loadStore(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    return normalize(raw)
  } catch (error) {
    return normalize({})
  }
}

/** 写回；按值只保留字符串，0600 原子写。 */
export function saveStore(file, store, options = {}) {
  const next = {
    version: 2,
    secrets: {},
    profiles: {},
    refs: {},
    meta: Object.assign({}, store.meta, { updatedAt: new Date().toISOString() }),
  }
  for (const [key, value] of Object.entries(store.secrets || {})) {
    if (KEY_PATTERN.test(key) && typeof value === 'string' && value !== '') next.secrets[key] = value
  }
  for (const [id, values] of Object.entries(store.profiles || {})) {
    if (!PROFILE_PATTERN.test(id) || values === null || typeof values !== 'object') continue
    const clean = {}
    for (const [key, value] of Object.entries(values)) {
      if (KEY_PATTERN.test(key) && typeof value === 'string' && value !== '') clean[key] = value
    }
    if (Object.keys(clean).length > 0) next.profiles[id] = clean
  }
  for (const [key, ref] of Object.entries(store.refs || {})) {
    if (!KEY_PATTERN.test(key) || ref === null || typeof ref !== 'object') continue
    if (typeof ref.path !== 'string' || typeof ref.pointer !== 'string') continue
    next.refs[key] = { source: 'file', path: ref.path, pointer: ref.pointer }
  }
  const target = file
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  const temp = target + '.tmp-' + String(process.pid)
  writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, target)
  try { chmodSync(target, 0o600) } catch (error) { void error }
  return next
}

function ageDays(iso) {
  if (typeof iso !== 'string' || iso === '') return null
  const ms = Date.now() - Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null
}

async function resolveFileRef(ref) {
  try {
    const text = await readFile(expandHome(ref.path), 'utf8')
    const pointer = String(ref.pointer || '')
    if (extname(ref.path).toLowerCase() === '.ini' || pointer.indexOf('/') > 0 && !pointer.startsWith('/')) {
      const [section, key] = pointer.split('/')
      const re = new RegExp('^\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*(.+)$', 'im')
      const sectionMatch = new RegExp('^\\s*\\[' + section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]\\s*$', 'im').exec(text)
      if (sectionMatch === null) return false
      const after = text.slice(sectionMatch.index + sectionMatch[0].length)
      const nextSection = after.search(/^\s*\[[^\]]+\]\s*$/m)
      const block = nextSection >= 0 ? after.slice(0, nextSection) : after
      return re.test(block)
    }
    const parsed = JSON.parse(text)
    const parts = pointer.startsWith('/') ? pointer.split('/').filter(Boolean) : pointer.split('.')
    let node = parsed
    for (const part of parts) {
      if (node === null || typeof node !== 'object') return false
      node = Array.isArray(node) ? node[Number(part)] : node[part]
    }
    return typeof node === 'string' ? node.trim() !== '' : node !== undefined && node !== null
  } catch (error) {
    return false
  }
}

/** 掩码视图：只给存在性与来源。 */
export async function listStoreMasked(file) {
  const store = loadStore(file)
  const secrets = Object.keys(store.secrets).map(function (key) { return { key: key, label: labelEnv(key), present: true } })
  const profiles = []
  for (const [id, values] of Object.entries(store.profiles)) {
    const rotatedAt = store.meta.rotatedAt && typeof store.meta.rotatedAt[id] === 'string' ? store.meta.rotatedAt[id] : ''
    const age = ageDays(rotatedAt)
    profiles.push({
      id: id,
      keys: Object.keys(values).map(function (key) { return { key: key, label: labelEnv(key), present: typeof values[key] === 'string' && values[key] !== '' } }),
      rotated_at: rotatedAt,
      age_days: age,
      needs_rotation: age === null || age > ROTATE_AFTER_DAYS,
    })
  }
  const refs = []
  for (const [key, ref] of Object.entries(store.refs)) {
    refs.push({
      key: key,
      source: ref.source,
      path: ref.path,
      pointer: ref.pointer,
      resolved: await resolveFileRef(ref),
    })
  }
  return {
    ok: true,
    version: 2,
    updated_at: typeof store.meta.updatedAt === 'string' ? store.meta.updatedAt : '',
    secrets: secrets,
    profiles: profiles,
    refs: refs,
    rotate_after_days: ROTATE_AFTER_DAYS,
  }
}

/** 新建/更新 profile；values 里的值只写不读。 */
export function upsertProfile(file, input) {
  const id = String(input.profile || '').trim()
  if (!PROFILE_PATTERN.test(id)) throw new Error('profile 名必须是 vendor:name（小写字母/数字/._-）')
  const values = input.values
  if (values === null || typeof values !== 'object' || Array.isArray(values)) throw new Error('values 必须是对象')
  const clean = {}
  for (const [key, value] of Object.entries(values)) {
    if (!KEY_PATTERN.test(key)) throw new Error('变量名不合法：' + key)
    if (typeof value !== 'string' || value.trim() === '') continue
    if (value.length > MAX_VALUE_CHARS) throw new Error('变量值过长：' + key)
    clean[key] = value.trim()
  }
  if (Object.keys(clean).length === 0) throw new Error('至少需要一个非空变量')
  const store = loadStore(file)
  const existing = Object.assign({}, store.profiles[id], clean)
  if (Object.keys(existing).length > MAX_KEYS) throw new Error('单个 profile 最多 ' + MAX_KEYS + ' 个变量')
  store.profiles[id] = existing
  saveStore(file, store)
  return { ok: true, profile: id, keys: Object.keys(existing) }
}

/** 删除 profile（空 profile 自动移除）。 */
export function deleteProfile(file, profile) {
  const id = String(profile || '').trim()
  if (!PROFILE_PATTERN.test(id)) throw new Error('profile 名不合法')
  const store = loadStore(file)
  if (store.profiles[id] === undefined) throw new Error('profile 不存在：' + id)
  delete store.profiles[id]
  if (store.meta.rotatedAt && store.meta.rotatedAt[id] !== undefined) delete store.meta.rotatedAt[id]
  saveStore(file, store)
  return { ok: true, profile: id }
}

/** 删除 profile 中的指定变量（用于「清除目标」）；删空后移除 profile。 */
export function deleteProfileKeys(file, profile, keys) {
  const id = String(profile || '').trim()
  if (!PROFILE_PATTERN.test(id)) throw new Error('profile 名不合法')
  if (!Array.isArray(keys) || keys.length === 0) throw new Error('keys 必须是非空数组')
  for (const key of keys) {
    if (!KEY_PATTERN.test(String(key))) throw new Error('变量名不合法：' + String(key))
  }
  const store = loadStore(file)
  const values = store.profiles[id]
  if (values === undefined) throw new Error('profile 不存在：' + id)
  let removed = 0
  for (const key of keys) {
    if (values[key] !== undefined) { delete values[key]; removed += 1 }
  }
  if (Object.keys(values).length === 0) {
    delete store.profiles[id]
    if (store.meta.rotatedAt && store.meta.rotatedAt[id] !== undefined) delete store.meta.rotatedAt[id]
  } else {
    store.profiles[id] = values
  }
  saveStore(file, store)
  return { ok: true, profile: id, removed: removed }
}

/** 记录一次轮换时间（不触碰值）。 */
export function markRotated(file, ref) {
  const id = String(ref || '').trim()
  const store = loadStore(file)
  if (store.profiles[id] === undefined) throw new Error('profile 不存在：' + id)
  store.meta.rotatedAt = Object.assign({}, store.meta.rotatedAt, { [id]: new Date().toISOString() })
  saveStore(file, store)
  return { ok: true, profile: id, rotated_at: store.meta.rotatedAt[id] }
}

/** 解析某个变量名对应的真实值（secrets 或 refs）；仅执行层内部使用，绝不返回给面板。 */
export async function resolveValue(file, key) {
  const store = loadStore(file)
  if (typeof store.secrets[key] === 'string') return store.secrets[key]
  const ref = store.refs[key]
  if (ref === undefined) return null
  try {
    const text = await readFile(expandHome(ref.path), 'utf8')
    const pointer = String(ref.pointer || '')
    if (extname(ref.path).toLowerCase() === '.ini' || (pointer.indexOf('/') > 0 && !pointer.startsWith('/'))) {
      const [section, name] = pointer.split('/')
      const sectionMatch = new RegExp('^\\s*\\[' + section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]\\s*$', 'im').exec(text)
      if (sectionMatch === null) return null
      const after = text.slice(sectionMatch.index + sectionMatch[0].length)
      const nextSection = after.search(/^\s*\[[^\]]+\]\s*$/m)
      const block = nextSection >= 0 ? after.slice(0, nextSection) : after
      const match = new RegExp('^\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*(.+)$', 'im').exec(block)
      return match === null ? null : match[1].trim()
    }
    const parsed = JSON.parse(text)
    const parts = pointer.startsWith('/') ? pointer.split('/').filter(Boolean) : pointer.split('.')
    let node = parsed
    for (const part of parts) {
      if (node === null || typeof node !== 'object') return null
      node = Array.isArray(node) ? node[Number(part)] : node[part]
    }
    return typeof node === 'string' ? node.trim() : null
  } catch (error) {
    return null
  }
}

export { PROFILE_PATTERN, KEY_PATTERN, ROTATE_AFTER_DAYS, resolveFileRef }
