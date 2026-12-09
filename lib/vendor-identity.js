/**
 * 厂商身份看板（M6）：复用 scoped-exec 的只读身份命令，解析出「当前登录的是谁 / 哪个账号」。
 *
 * 边界：只做身份与连通性；配额（quota/billing）需要各厂商计费 API 与额外权限，**未接入**，
 * 面板上明确标注，不编造数据。
 */
import { runScoped } from './scoped-exec.js'

/** vendor → 身份命令模板（模板必须存在于 COMMAND_TEMPLATES 且 write:false）。 */
export const IDENTITY_VENDORS = Object.freeze([
  { id: 'aws', label: 'AWS', templateId: 'identity' },
  { id: 'az', label: 'Azure', templateId: 'account' },
  { id: 'gcloud', label: 'Google Cloud', templateId: 'accounts' },
  { id: 'aliyun', label: '阿里云', templateId: 'identity' },
  { id: 'tccli', label: '腾讯云', templateId: 'identity' },
  { id: 'gh', label: 'GitHub', templateId: 'user' },
])

function maskMiddle(text) {
  const value = String(text || '')
  if (value.length <= 8) return value === '' ? '' : value.slice(0, 2) + '…'
  return value.slice(0, 4) + '…' + value.slice(-4)
}

/** 解析各厂商身份输出；只取账号/用户/项目这类非敏感字段。 */
export function parseIdentity(vendor, stdout) {
  const text = String(stdout || '').trim()
  if (text === '') return { ok: false, fields: {}, note: '无输出' }
  try {
    if (vendor === 'aws') {
      const data = JSON.parse(text)
      return { ok: true, fields: { account: maskMiddle(data.Account), user: String(data.Arn || '').split('/').pop(), arn: String(data.Arn || '') }, note: '' }
    }
    if (vendor === 'az') {
      const data = JSON.parse(text)
      return { ok: true, fields: { account: String(data.name || ''), user: String(data.user && data.user.name ? data.user.name : ''), subscription: maskMiddle(data.id) }, note: '' }
    }
    if (vendor === 'gcloud') {
      const first = text.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0] || ''
      return first === '' ? { ok: false, fields: {}, note: '未登录' } : { ok: true, fields: { user: first, account: '' }, note: '' }
    }
    if (vendor === 'aliyun' || vendor === 'tccli') {
      const data = JSON.parse(text)
      return { ok: true, fields: { account: maskMiddle(data.AccountId || data.accountId), user: String(data.Arn || data.arn || '').split('/').pop() || '', arn: String(data.Arn || data.arn || '') }, note: '' }
    }
    if (vendor === 'gh') {
      return { ok: true, fields: { user: text, account: '' }, note: '' }
    }
    return { ok: true, fields: { user: text.slice(0, 80) }, note: '' }
  } catch (error) {
    return { ok: false, fields: {}, note: '输出不是预期 JSON' }
  }
}

const cache = new Map()
const CACHE_TTL_MS = 5 * 60 * 1000

/**
 * 采集身份（只读）；结果缓存 5 分钟。
 * @param {{ storeFile:string, auditFile:string, refresh?:boolean }} options
 */
export async function collectIdentities(options) {
  const results = []
  const now = Date.now()
  for (const vendor of IDENTITY_VENDORS) {
    const cached = cache.get(vendor.id)
    if (options.refresh !== true && cached !== undefined && now - cached.at < CACHE_TTL_MS) {
      results.push(cached.value)
      continue
    }
    const run = await runScoped({ storeFile: options.storeFile, auditFile: options.auditFile, vendor: vendor.id, templateId: vendor.templateId })
    const parsed = run.ok === true ? parseIdentity(vendor.id, run.stdout) : { ok: false, fields: {}, note: run.error || run.stderr || '执行失败' }
    const value = {
      id: vendor.id,
      label: vendor.label,
      ok: parsed.ok,
      fields: parsed.fields,
      note: parsed.note,
      checked_at: new Date().toISOString(),
      quota: '未接入',
    }
    cache.set(vendor.id, { at: now, value: value })
    results.push(value)
  }
  return { ok: true, vendors: results, quota_note: '配额/账单需要各厂商计费 API 与额外权限，本版本未接入，不展示估算值。' }
}

export function clearIdentityCache() {
  cache.clear()
}
