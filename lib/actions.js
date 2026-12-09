/**
 * 中枢动作执行器（M9）：安装 / 登录。
 *
 * 安全约束：
 *  - 命令全部写死（winget / pip / npm），不接受外部参数；
 *  - 必须 confirm:true + 同源 JSON（路由层校验）；
 *  - 一次只跑一个安装；10 分钟超时；日志截断 8KB 并脱敏；
 *  - 交互式登录只打开**可见终端**执行白名单命令，或拉起浏览器，不接管输入；
 *  - 每次动作写审计，不含凭据。
 */
import { spawn } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { DEP_ACTION_SPECS } from './deps.js'

const IS_WINDOWS = process.platform === 'win32'
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000
const MAX_LOG = 8000
const MAX_RECORDS = 20

const BASE_ACTIONS = Object.freeze({
  'aws:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Amazon.AWSCLI', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'aws:login': { kind: 'login', mode: 'window', argv: ['aws', 'configure'] },
  'az:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Microsoft.AzureCLI', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'az:login': { kind: 'login', mode: 'browser', argv: ['az', 'login'] },
  'gcloud:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Google.CloudSDK', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'gcloud:login': { kind: 'login', mode: 'browser', argv: ['gcloud', 'auth', 'login'] },
  'aliyun:install': { kind: 'install', argv: ['pip', 'install', 'aliyuncli'] },
  'aliyun:login': { kind: 'login', mode: 'window', argv: ['aliyun', 'configure'] },
  'tccli:install': { kind: 'install', argv: ['pip', 'install', 'tccli'] },
  'tccli:login': { kind: 'login', mode: 'window', argv: ['tccli', 'configure'] },
  'gh:install': { kind: 'install', argv: ['winget', 'install', '--id', 'GitHub.cli', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'gh:login': { kind: 'login', mode: 'window', argv: ['gh', 'auth', 'login', '--web'] },
  'docker:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Docker.DockerDesktop', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'kubectl:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Kubernetes.kubectl', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'terraform:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Hashicorp.Terraform', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'pulumi:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Pulumi.Pulumi', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'helm:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Helm.Helm', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'glab:install': { kind: 'install', argv: ['winget', 'install', '--id', 'GLab.GLab', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'vercel:install': { kind: 'install', argv: ['npm', 'install', '-g', 'vercel'] },
  'wrangler:install': { kind: 'install', argv: ['npm', 'install', '-g', 'wrangler'] },
  'supabase:install': { kind: 'install', argv: ['npm', 'install', '-g', 'supabase'] },
  'flyctl:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Fly-io.flyctl', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'doctl:install': { kind: 'install', argv: ['winget', 'install', '--id', 'DigitalOcean.Doctl', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'volc:install': { kind: 'install', argv: ['npm', 'install', '-g', '@volcengine/cli'] },
  'tcb:install': { kind: 'install', argv: ['npm', 'install', '-g', '@cloudbase/cli'] },
  'tcb:login': { kind: 'login', mode: 'browser', argv: ['tcb', 'login'] },
  'sam:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Amazon.SAM-CLI', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'cdk:install': { kind: 'install', argv: ['npm', 'install', '-g', 'aws-cdk'] },
  'amplify:install': { kind: 'install', argv: ['npm', 'install', '-g', '@aws-amplify/cli'] },
  'eb:install': { kind: 'install', argv: ['pip', 'install', 'awsebcli'] },
  'func:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Microsoft.Azure.FunctionsCoreTools', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'swa:install': { kind: 'install', argv: ['npm', 'install', '-g', '@azure/static-web-apps-cli'] },
  'bicep:install': { kind: 'install', argv: ['winget', 'install', '--id', 'Microsoft.Bicep', '-e', '--accept-source-agreements', '--accept-package-agreements'] },
  'firebase:install': { kind: 'install', argv: ['npm', 'install', '-g', 'firebase-tools'] },
  'firebase:login': { kind: 'login', mode: 'browser', argv: ['firebase', 'login'] },
  's:install': { kind: 'install', argv: ['npm', 'install', '-g', '@serverless-devs/s'] },
  'aliyunpan:install': { kind: 'install', argv: ['winget', 'install', 'tickstep.aliyunpan', '--source', 'winget', '--silent', '--accept-source-agreements', '--accept-package-agreements'] },
  'aliyunpan:login': { kind: 'login', mode: 'window', argv: ['aliyunpan', 'login'] },
})

const DEP_ACTIONS = {}
for (const [id, spec] of Object.entries(DEP_ACTION_SPECS)) {
  for (const kind of ['install', 'upgrade']) {
    if (!Array.isArray(spec[kind]) || spec[kind].length === 0) continue
    DEP_ACTIONS['dep-' + id + ':' + kind] = { kind: kind, argv: spec[kind].slice() }
  }
}
const ACTIONS = Object.freeze(Object.assign({}, BASE_ACTIONS, DEP_ACTIONS))

const records = []
let inFlight = false

function sanitize(text) {
  return String(text || '')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/\b(ghp_|gho_|glpat-|sl\.|sk-)[A-Za-z0-9_-]{8,}/g, '***')
    .slice(0, MAX_LOG)
}

function appendAudit(auditFile, record) {
  if (typeof auditFile !== 'string' || auditFile === '') return
  try {
    mkdirSync(dirname(auditFile), { recursive: true, mode: 0o700 })
    appendFileSync(auditFile, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 })
    try { chmodSync(auditFile, 0o600) } catch (error) { void error }
  } catch (error) { void error }
}

/** 解析动作：只允许白名单里的 vendor:kind。 */
export function planAction(vendor, kind) {
  const key = String(vendor || '') + ':' + String(kind || '')
  const spec = ACTIONS[key]
  if (spec === undefined) return { ok: false, error: '未开放该动作：' + key + '（只支持白名单里的安装/登录）' }
  return {
    ok: true,
    vendor: String(vendor),
    kind: String(kind),
    mode: spec.mode || 'install',
    argv: spec.argv.slice(),
    argv_hash: createHash('sha256').update(spec.argv.join('\u0001')).digest('hex').slice(0, 16),
    label: String(kind) === 'install' ? '安装' : (String(kind) === 'upgrade' ? '升级' : '登录'),
  }
}

function extractPercent(text) {
  const matches = String(text || '').matchAll(/(\d{1,3})\s*%/g)
  let last = null
  for (const match of matches) last = Number(match[1])
  return last !== null && last >= 0 && last <= 100 ? last : null
}

function detectPhase(log, status) {
  if (status === 'ok') return '完成'
  if (status === 'failed' || status === 'timeout') return '失败'
  const text = String(log || '')
  if (/added\s+\d+\s+package|Successfully|success/i.test(text)) return '收尾'
  if (/Downloading|Download|下载/i.test(text)) return '下载中'
  if (/Installing|install|安装/i.test(text)) return '安装中'
  return '准备中'
}

export function listActions() {
  const now = Date.now()
  return records.slice(-MAX_RECORDS).map(function (record) {
    const log = sanitize(record.log || '')
    const elapsedMs = record.finished_at !== '' ? (Date.parse(record.finished_at) - Date.parse(record.started_at)) : (now - Date.parse(record.started_at))
    return Object.assign({}, record, {
      log: log,
      percent: extractPercent(log),
      phase: detectPhase(log, record.status),
      elapsed_ms: Math.max(0, elapsedMs),
      updated_at: record.updated_at || record.started_at,
    })
  })
}

export function clearActionRecords() {
  records.length = 0
  inFlight = false
}

/**
 * 启动动作：立即返回 action_id；安装类在后台执行，登录类拉起窗口/浏览器。
 * @param {{ vendor:string, kind:string, auditFile:string, spawnImpl?:Function }} options
 */
export function runAction(options) {
  const plan = planAction(options.vendor, options.kind)
  if (plan.ok !== true) return plan
  if (inFlight === true) return { ok: false, error: '已有动作在执行，请稍后再试' }
  const id = randomUUID().slice(0, 8)
  const startedAt = new Date().toISOString()
  const record = { id: id, vendor: plan.vendor, kind: plan.kind, status: 'running', started_at: startedAt, finished_at: '', exit_code: null, log: '', argv_hash: plan.argv_hash }
  records.push(record)
  if (records.length > MAX_RECORDS) records.splice(0, records.length - MAX_RECORDS)
  const spawnImpl = typeof options.spawnImpl === 'function' ? options.spawnImpl : spawn
  const audit = function (status, exitCode) {
    appendAudit(options.auditFile, {
      at: new Date().toISOString(),
      vendor: 'action:' + plan.vendor,
      template: plan.kind,
      argv_hash: plan.argv_hash,
      exit_code: exitCode === undefined ? null : exitCode,
      elapsed_ms: Date.now() - Date.parse(startedAt),
      injected_keys: 0,
      grant: '',
      status: status,
    })
  }

  if (plan.mode === 'window' || plan.mode === 'browser') {
    try {
      if (plan.mode === 'window' && IS_WINDOWS) {
        const line = plan.argv.map(function (arg) { return '"' + arg + '"' }).join(' ')
        spawnImpl('cmd.exe', ['/c', 'start', '', 'cmd.exe', '/k', line], { detached: true, stdio: 'ignore', windowsHide: false })
      } else {
        spawnImpl(plan.argv[0], plan.argv.slice(1), { detached: true, stdio: 'ignore', windowsHide: true })
      }
      record.status = plan.mode === 'browser' ? 'started' : 'started'
      record.finished_at = new Date().toISOString()
      audit('started', null)
      return { ok: true, action: Object.assign({}, record), note: plan.mode === 'window' ? '已打开终端窗口，请在窗口内完成登录，然后回面板点「验证身份」' : '已拉起浏览器登录，完成后回面板点「验证身份」' }
    } catch (error) {
      record.status = 'failed'
      record.log = sanitize(error && error.message ? error.message : '启动失败')
      record.finished_at = new Date().toISOString()
      audit('failed', 1)
      return { ok: false, error: record.log }
    }
  }

  inFlight = true
  try {
    const child = spawnImpl(plan.argv[0], plan.argv.slice(1), { windowsHide: true, shell: false, env: { PATH: process.env.PATH || '', PATHEXT: process.env.PATHEXT || '', SystemRoot: process.env.SystemRoot || '', COMSPEC: process.env.COMSPEC || '', USERPROFILE: process.env.USERPROFILE || '' } })
    let log = ''
    const timer = setTimeout(function () {      try { child.kill() } catch (error) { void error }
      record.status = 'failed'
      record.log = sanitize(log + '\n[超时] 安装超过 10 分钟，已终止')
      record.finished_at = new Date().toISOString()
      inFlight = false
      audit('timeout', null)
    }, INSTALL_TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()
    const append = function (chunk) {
      log += String(chunk)
      if (log.length > MAX_LOG * 2) log = log.slice(-MAX_LOG * 2)
      record.log = sanitize(log)
      record.updated_at = new Date().toISOString()
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.on('error', function (error) {
      clearTimeout(timer)
      inFlight = false
      record.status = 'failed'
      record.log = sanitize(log + '\n' + String(error && error.message ? error.message : '启动失败'))
      record.finished_at = new Date().toISOString()
      audit('failed', 1)
    })
    child.on('close', function (code) {
      clearTimeout(timer)
      inFlight = false
      record.status = code === 0 ? 'ok' : 'failed'
      record.exit_code = code
      record.log = sanitize(log)
      record.finished_at = new Date().toISOString()
      audit(record.status, code)
    })
    return { ok: true, action: Object.assign({}, record, { phase: detectPhase(log, 'running'), percent: extractPercent(log), elapsed_ms: Date.now() - Date.parse(record.started_at) }), note: '安装已在后台开始，页面会显示实时进度' }
  } catch (error) {
    inFlight = false
    record.status = 'failed'
    record.finished_at = new Date().toISOString()
    return { ok: false, error: sanitize(error && error.message ? error.message : '启动失败') }
  }
}

export { ACTIONS, INSTALL_TIMEOUT_MS, sanitize, extractPercent, detectPhase }
