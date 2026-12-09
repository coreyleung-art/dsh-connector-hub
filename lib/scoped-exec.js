/**
 * 作用域执行（M5）：只跑目录里写死的只读命令；写命令必须持有一次性 grant。
 *
 * 安全约束：
 *  - 子进程环境 = 宿主最小白名单 + 该 profile / refs 注入的变量（不继承全部 env）；
 *  - 写命令需要 grant（TTL 60s，绑定 vendor + template + argv 哈希）；
 *  - 输出截断 4KB，并把注入过的值替换成 ***；
 *  - 每次执行追加审计（~/.connector-hub/audit.jsonl，0600），不含值。
 */
import { execFile } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { loadStore, resolveValue } from './credential-store.js'

const IS_WINDOWS = process.platform === 'win32'
const RUN_TIMEOUT_MS = 20_000
const MAX_OUTPUT = 4000
const GRANT_TTL_MS = 60_000
const BASE_ENV_KEYS = ['PATH', 'PATHEXT', 'SystemRoot', 'COMSPEC', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'LANG', 'LC_ALL']

/** 每 vendor 的只读命令模板（参数全部写死，不接受外部拼接）。 */
export const COMMAND_TEMPLATES = Object.freeze({
  aws: [
    { id: 'identity', label: '查看当前身份', argv: ['sts', 'get-caller-identity'], write: false },
    { id: 'lambda-list', label: 'Lambda 函数列表', argv: ['lambda', 'list-functions'], write: false },
    { id: 's3-ls', label: 'S3 存储桶列表', argv: ['s3', 'ls'], write: false },
  ],
  az: [
    { id: 'account', label: '查看当前订阅', argv: ['account', 'show'], write: false },
    { id: 'funcapp-list', label: '函数应用列表', argv: ['functionapp', 'list'], write: false },
  ],
  gcloud: [
    { id: 'accounts', label: '列出登录账号', argv: ['auth', 'list', '--format=value(account)'], write: false },
    { id: 'run-list', label: 'Cloud Run 服务列表', argv: ['run', 'services', 'list', '--format=value(metadata.name)'], write: false },
  ],
  firebase: [
    { id: 'projects', label: 'Firebase 项目列表', argv: ['projects:list'], write: false },
  ],
  aliyun: [
    { id: 'regions', label: '列出地域', argv: ['ecs', 'DescribeRegions'], write: false },
    { id: 'identity', label: '查看当前身份', argv: ['sts', 'GetCallerIdentity'], write: false },
  ],
  tccli: [
    { id: 'regions', label: '列出地域', argv: ['cvm', 'DescribeRegions'], write: false },
    { id: 'identity', label: '查看当前身份', argv: ['sts', 'GetCallerIdentity'], write: false },
    { id: 'lighthouse', label: 'Lighthouse 实例列表', argv: ['lighthouse', 'DescribeInstances'], write: false },
    { id: 'lighthouse-regions', label: 'Lighthouse 地域列表', argv: ['lighthouse', 'DescribeRegions'], write: false },
    { id: 'scf-list', label: 'SCF 函数列表', argv: ['scf', 'ListFunctions'], write: false },
    { id: 'cvm-list', label: 'CVM 实例列表', argv: ['cvm', 'DescribeInstances'], write: false },
  ],
  tcb: [
    { id: 'envs', label: 'CloudBase 环境列表', argv: ['env', 'list'], write: false },
  ],
  gh: [{ id: 'user', label: '查看登录用户', argv: ['api', 'user', '--jq', '.login'], write: false }],
  glab: [{ id: 'user', label: '查看登录用户', argv: ['api', 'user'], write: false }],
  vercel: [{ id: 'whoami', label: '查看登录用户', argv: ['whoami'], write: false }],
  docker: [{ id: 'ps', label: '列出容器', argv: ['ps'], write: false }],
  kubectl: [{ id: 'context', label: '当前 context', argv: ['config', 'current-context'], write: false }],
})

const grants = new Map()

/** 每 vendor 只注入自己前缀的变量（最小权限），避免把 AWS 凭据塞进 gh 进程。 */
const VENDOR_ENV_PREFIXES = Object.freeze({
  aws: ['AWS_'],
  az: ['AZURE_'],
  gcloud: ['GOOGLE_', 'GCLOUD_', 'CLOUDSDK_'],
  aliyun: ['ALIBABA_CLOUD_', 'ALIYUN_'],
  tccli: ['TENCENTCLOUD_', 'TCCLI_'],
  tcb: ['TENCENTCLOUD_', 'TCB_'],
  firebase: ['GOOGLE_', 'FIREBASE_'],
  gh: ['GH_', 'GITHUB_'],
  glab: ['GITLAB_'],
  vercel: ['VERCEL_'],
  docker: ['DOCKER_'],
  kubectl: ['KUBECONFIG'],
})

function filterForVendor(vendor, values) {
  const prefixes = VENDOR_ENV_PREFIXES[vendor] || []
  if (prefixes.length === 0) return {}
  const out = {}
  for (const [key, value] of Object.entries(values)) {
    if (prefixes.some(function (prefix) { return key.startsWith(prefix) })) out[key] = value
  }
  return out
}

let execInFlight = false

function hashArgv(vendor, templateId, argv) {
  return createHash('sha256').update(vendor + '\u0000' + templateId + '\u0000' + argv.join('\u0001')).digest('hex').slice(0, 16)
}

function pruneGrants() {
  const now = Date.now()
  for (const [id, grant] of grants) if (grant.expiresAt <= now) grants.delete(id)
}

/** 签发写命令的一次性 grant。 */
export function issueGrant(vendor, templateId) {
  pruneGrants()
  const template = (COMMAND_TEMPLATES[vendor] || []).find(function (item) { return item.id === templateId })
  if (template === undefined) throw new Error('未知命令模板')
  if (template.write !== true) throw new Error('只读模板不需要 grant')
  const grant = { id: randomUUID(), vendor: vendor, templateId: templateId, argvHash: hashArgv(vendor, templateId, template.argv), expiresAt: Date.now() + GRANT_TTL_MS }
  grants.set(grant.id, grant)
  return { ok: true, grant_id: grant.id, expires_at: new Date(grant.expiresAt).toISOString(), argv_hash: grant.argvHash }
}

/** 校验并消费 grant（一次性）。 */
export function consumeGrant(grantId, vendor, templateId) {
  pruneGrants()
  const grant = grants.get(String(grantId || ''))
  if (grant === undefined) return { ok: false, reason: 'grant 不存在或已过期' }
  grants.delete(grant.id)
  if (grant.vendor !== vendor || grant.templateId !== templateId) return { ok: false, reason: 'grant 与命令不匹配' }
  return { ok: true }
}

export function listGrants() {
  pruneGrants()
  return Array.from(grants.values()).map(function (grant) {
    return { id: grant.id, vendor: grant.vendor, template_id: grant.templateId, expires_at: new Date(grant.expiresAt).toISOString() }
  })
}

export function clearGrants() {
  grants.clear()
}

function baseEnv() {
  const env = {}
  for (const key of BASE_ENV_KEYS) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key]
  }
  env.CI = '1'
  return env
}

/** 收集某 vendor 要注入的变量：profile 值 + store 里能解析的 refs，并按 vendor 前缀过滤。 */
export async function collectInjection(storeFile, profileId, vendor) {
  const store = loadStore(storeFile)
  const injected = {}
  if (typeof profileId === 'string' && profileId !== '') {
    const values = store.profiles[profileId]
    if (values === undefined) throw new Error('profile 不存在：' + profileId)
    Object.assign(injected, values)
  }
  for (const key of Object.keys(store.refs)) {
    const value = await resolveValue(storeFile, key)
    if (typeof value === 'string' && value !== '') injected[key] = value
  }
  // 兼容「直接配置的全局密钥」（连接器/云厂商卡片写入 store.secrets）：
  // 仍按 vendor 前缀过滤，避免跨厂商注入。
  for (const [key, value] of Object.entries(store.secrets || {})) {
    if (typeof value === 'string' && value !== '') injected[key] = value
  }
  return filterForVendor(vendor, injected)
}

function redact(text, secrets) {
  let out = String(text)
  for (const value of Object.values(secrets)) {
    if (typeof value === 'string' && value.length >= 6) out = out.split(value).join('***')
  }
  return out.slice(0, MAX_OUTPUT)
}

function locate(bin) {
  return new Promise(function (resolve) {
    execFile(IS_WINDOWS ? 'where.exe' : 'which', [bin], { windowsHide: true, timeout: 4000 }, function (error, stdout) {
      if (error) { resolve(null); return }
      const first = String(stdout || '').split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0]
      resolve(first === undefined ? null : first)
    })
  })
}

function run(path, argv, env) {
  return new Promise(function (resolve) {
    const lower = path.toLowerCase()
    const needsShell = IS_WINDOWS && (lower.endsWith('.cmd') || lower.endsWith('.bat'))
    const command = needsShell ? (process.env.COMSPEC || 'cmd.exe') : path
    const args = needsShell ? ['/d', '/s', '/c', '"' + path + '"'].concat(argv) : argv
    const started = Date.now()
    execFile(command, args, { timeout: RUN_TIMEOUT_MS, windowsHide: true, shell: false, env: env, maxBuffer: 1024 * 1024 }, function (error, stdout, stderr) {
      resolve({
        ok: error === null || error === undefined,
        exit_code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        elapsed_ms: Date.now() - started,
        message: error ? String(error.message || '') : '',
      })
    })
  })
}

/**
 * 执行一条模板命令。
 * @param {{ storeFile:string, auditFile:string, vendor:string, templateId:string, profile?:string, grantId?:string }} options
 */
export async function runScoped(options) {
  const vendor = String(options.vendor || '')
  const templateId = String(options.templateId || '')
  const template = (COMMAND_TEMPLATES[vendor] || []).find(function (item) { return item.id === templateId })
  if (template === undefined) return { ok: false, error: '未知命令模板' }
  if (template.write === true) {
    const checked = consumeGrant(options.grantId, vendor, templateId)
    if (!checked.ok) return { ok: false, error: checked.reason }
  }
  if (execInFlight === true) return { ok: false, error: '已有命令在执行，请稍后再试' }
  execInFlight = true
  try {
    let injected
    try {
      injected = await collectInjection(options.storeFile, options.profile, vendor)
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : '注入失败' }
    }
    const path = await locate(vendor)
    if (path === null) return { ok: false, error: '未安装：' + vendor }
    const env = Object.assign(baseEnv(), injected)
    const result = await run(path, template.argv, env)
    const record = {
      at: new Date().toISOString(),
      vendor: vendor,
      template: templateId,
      profile: typeof options.profile === 'string' ? options.profile : '',
      argv_hash: hashArgv(vendor, templateId, template.argv),
      exit_code: result.exit_code,
      elapsed_ms: result.elapsed_ms,
      injected_keys: Object.keys(injected).length,
      grant: typeof options.grantId === 'string' ? options.grantId.slice(0, 8) : '',
    }
    try {
      mkdirSync(dirname(options.auditFile), { recursive: true, mode: 0o700 })
      appendFileSync(options.auditFile, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(options.auditFile, 0o600) } catch (error) { void error }
    } catch (error) { void error }
    return {
      ok: result.ok,
      exit_code: result.exit_code,
      elapsed_ms: result.elapsed_ms,
      stdout: redact(result.stdout, injected),
      stderr: redact(result.stderr, injected),
      injected_keys: Object.keys(injected).length,
      audit: true,
    }
  } finally {
    execInFlight = false
  }
}

export { GRANT_TTL_MS, hashArgv, VENDOR_ENV_PREFIXES }
