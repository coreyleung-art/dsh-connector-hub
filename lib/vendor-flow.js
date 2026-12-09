/**
 * 云厂商闭环（M8）：把 CLI 探测、身份验证、凭据档案合并成每个厂商一条完整链路。
 *
 * 阶段：absent（未安装）→ installed（已装未登录）→ needs_login → authenticated（已登录）
 *      → ready（可达）→ 可选 profile（档案齐全）
 *
 * 只读：安装/登录命令只展示与复制，不代执行；档案写入走既有 credentials 路由。
 */
import { CLI_CATALOG } from './toolkit.js'
import { collectIdentities, parseIdentity } from './vendor-identity.js'
import { collectToolkit } from './toolkit.js'
import { loadStore } from './credential-store.js'
import { labelEnv } from './labels.js'

const VENDOR_IDS = Object.freeze(['aws', 'az', 'gcloud', 'aliyun', 'tccli', 'gh'])

/** 档案里视为「可选」的键（region/profile/tailnet 这类）。 */
const OPTIONAL_KEY = /(_REGION|_REGION_ID|_PROFILE|_PROJECT|_TENANT|_ORG|_ACCOUNT_ID)$/

export function buildVendorFlows(options = {}) {
  const store = loadStore(options.storeFile)
  const cliById = new Map((options.toolkit && Array.isArray(options.toolkit.cli) ? options.toolkit.cli : []).map(function (entry) { return [entry.id, entry] }))
  const identityById = new Map((options.identities && Array.isArray(options.identities.vendors) ? options.identities.vendors : []).map(function (item) { return [item.id, item] }))
  const vendors = []
  for (const id of VENDOR_IDS) {
    const entry = cliById.get(id)
    const identity = identityById.get(id)
    const detected = entry && entry.detected ? entry.detected : { installed: false }
    const auth = detected.auth || null
    const reach = detected.reach || null
    const envKeys = entry && Array.isArray(entry.envKeys) ? entry.envKeys : []
    const profileId = id + ':default'
    const profile = store.profiles[profileId] || {}
    const keys = envKeys.map(function (key) {
      return { key: key, label: labelEnv(key), optional: OPTIONAL_KEY.test(key), present: typeof profile[key] === 'string' && profile[key] !== '' }
    })
    const required = keys.filter(function (item) { return item.optional !== true })
    const profileReady = required.length > 0 && required.every(function (item) { return item.present })

    let phase = 'absent'
    if (detected.installed === true) phase = 'installed'
    if (auth !== null && auth.status === 'needs_login') phase = 'needs_login'
    if (auth !== null && auth.status === 'authenticated') phase = 'authenticated'
    if (identity !== undefined && identity.ok === true) phase = phase === 'absent' ? 'authenticated' : phase
    if (reach !== null && reach.status === 'reachable') phase = 'ready'

    vendors.push({
      id: id,
      label: entry ? entry.name : id,
      label_zh: entry && typeof entry.name_zh === 'string' ? entry.name_zh : '',
      installed: detected.installed === true,
      version: detected.version || '',
      path: detected.path || '',
      auth: auth ? auth.status : 'unknown',
      reach: reach ? reach.status : 'unknown',
      identity: identity && identity.ok === true ? identity.fields : {},
      identity_error: identity && identity.ok !== true ? String(identity.note || '') : '',
      phase: phase,
      profile_id: profileId,
      profile_ready: profileReady,
      keys: keys,
      instructions: {
        install: entry ? entry.install : '',
        auth: entry ? entry.authHint : '',
        docs: entry ? entry.docs : '',
        config_paths: entry && Array.isArray(entry.configPaths) ? entry.configPaths : [],
      },
      note: phase === 'absent' ? '先复制安装命令，装完再登录'
        : phase === 'needs_login' ? '已安装，等待登录（复制登录命令，浏览器/终端完成）'
          : phase === 'authenticated' ? '已登录；可验证身份或配置档案'
            : phase === 'ready' ? '链路已就绪（身份可达）'
              : '已安装',
    })
  }
  return {
    ok: true,
    scanned_at: new Date().toISOString(),
    vendors: vendors,
    counts: {
      total: vendors.length,
      installed: vendors.filter(function (item) { return item.installed }).length,
      authenticated: vendors.filter(function (item) { return item.phase === 'authenticated' || item.phase === 'ready' }).length,
      ready: vendors.filter(function (item) { return item.phase === 'ready' }).length,
      profiles: vendors.filter(function (item) { return item.profile_ready }).length,
    },
    note: '安装/登录命令只展示与复制，不代执行；档案写入 profile <vendor>:default。',
  }
}

/**
 * 采集闭环（带探测）：toolkit 缓存 + 身份缓存 + store。
 * @param {{ storeFile:string, refresh?:boolean }} options
 */
export async function collectVendorFlows(options) {
  const toolkit = await collectToolkit({ refresh: options.refresh === true, withReach: options.refresh === true })
  const identities = await collectIdentities({ storeFile: options.storeFile, auditFile: options.auditFile, refresh: options.refresh === true })
  return buildVendorFlows({ storeFile: options.storeFile, toolkit: toolkit, identities: identities })
}

export { VENDOR_IDS, parseIdentity }
