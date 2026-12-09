/**
 * 凭据发现（M3，只读）：只回答「哪里有配置、有哪些 profile / 变量名」，
 * 绝不读取凭据值，也绝不把值写进返回值。
 *
 * 允许的范围：固定文件/目录白名单（见 VENDORS），单文件 ≤1MB；
 * 环境变量只取「是否存在 + 是否为空」，不保留值。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { labelEnv } from './labels.js'

const MAX_FILE_BYTES = 1024 * 1024
const MAX_PROFILES = 20
const MAX_DIR_ENTRIES = 200

const VENDORS = Object.freeze([
  {
    id: 'aws', name: 'AWS', category: 'cloud',
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE', 'AWS_REGION', 'AWS_SESSION_TOKEN'],
    files: [
      { path: '~/.aws/credentials', kind: 'ini-profiles', label: '凭据 profiles' },
      { path: '~/.aws/config', kind: 'ini-sections', label: '配置 profiles' },
    ],
  },
  {
    id: 'aliyun', name: '阿里云', category: 'cloud',
    envKeys: ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET', 'ALIBABA_CLOUD_REGION_ID', 'ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET'],
    files: [{ path: '~/.aliyun/config.json', kind: 'json-profiles', label: 'CLI profiles' }],
  },
  {
    id: 'tencent', name: '腾讯云', category: 'cloud',
    envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'TENCENTCLOUD_REGION', 'TENCENTCLOUD_SESSION_TOKEN'],
    files: [{ path: '~/.tccli', kind: 'dir-json-names', label: 'CLI 凭据文件' }],
  },
  {
    id: 'gcp', name: 'Google Cloud', category: 'cloud',
    envKeys: ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'CLOUDSDK_CORE_PROJECT'],
    files: [
      { path: '~/.config/gcloud', kind: 'dir', label: 'gcloud 配置目录' },
      { path: '~/.config/gcloud/application_default_credentials.json', kind: 'file', label: 'ADC 文件' },
    ],
  },
  {
    id: 'azure', name: 'Azure', category: 'cloud',
    envKeys: ['AZURE_SUBSCRIPTION_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'],
    files: [
      { path: '~/.azure', kind: 'dir', label: 'Azure CLI 配置目录' },
      { path: '~/.azure/azureProfile.json', kind: 'file', label: '订阅 profile' },
    ],
  },
  {
    id: 'huawei', name: '华为云', category: 'cloud',
    envKeys: ['HUAWEICLOUD_SDK_AK', 'HUAWEICLOUD_SDK_SK', 'HUAWEICLOUD_SDK_PROJECT_ID'],
    files: [{ path: '~/.hcloud', kind: 'dir', label: 'KooCLI 配置目录' }],
  },
  {
    id: 'volc', name: '火山引擎', category: 'cloud',
    envKeys: ['VOLCENGINE_ACCESS_KEY', 'VOLCENGINE_SECRET_KEY', 'VOLCENGINE_REGION'],
    files: [{ path: '~/.volcengine', kind: 'dir', label: 'CLI 配置目录' }],
  },
  {
    id: 'kube', name: 'Kubernetes', category: 'devops',
    envKeys: ['KUBECONFIG'],
    files: [{ path: '~/.kube/config', kind: 'kube-contexts', label: 'kubeconfig' }],
  },
  {
    id: 'docker', name: 'Docker', category: 'devops',
    envKeys: ['DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_AUTH_CONFIG'],
    files: [{ path: '~/.docker/config.json', kind: 'json-auths', label: '登录仓库' }],
  },
  {
    id: 'github', name: 'GitHub', category: 'vcs',
    envKeys: ['GITHUB_TOKEN', 'GH_TOKEN'],
    files: [{ path: '~/.config/gh/hosts.yml', kind: 'file', label: 'gh 登录文件' }],
  },
  {
    id: 'gitee', name: 'Gitee', category: 'vcs',
    envKeys: ['GITEE_TOKEN'],
    files: [],
  },
  {
    id: 'feishu', name: '飞书', category: 'collab',
    envKeys: ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'],
    files: [{ path: '~/.dsh/dsh-feishu.json', kind: 'json-key-names', label: 'DSH 飞书配置' }],
  },
  {
    id: 'tailscale', name: 'Tailscale', category: 'devops',
    envKeys: ['TAILSCALE_API_KEY', 'TAILSCALE_TAILNET'],
    files: [],
  },
  {
    id: 'dropbox', name: 'Dropbox', category: 'storage',
    envKeys: ['DROPBOX_ACCESS_TOKEN'],
    files: [],
  },
])

const INI_SECTION = /^\s*\[([^\]]+)\]\s*$/gm

function expandHome(path, home) {
  const base = typeof home === 'string' && home !== '' ? home : homedir()
  if (!path.startsWith('~/')) return path
  return join(base, path.slice(2))
}

async function fileFacts(targetPath) {
  try {
    const info = await stat(targetPath)
    if (!info.isFile()) return { exists: true, is_file: false, bytes: 0 }
    if (info.size > MAX_FILE_BYTES) return { exists: true, is_file: true, bytes: info.size, skipped: '文件过大，已跳过' }
    return { exists: true, is_file: true, bytes: info.size }
  } catch (error) {
    return { exists: false, is_file: false, bytes: 0 }
  }
}

async function readTextIfSmall(targetPath) {
  const facts = await fileFacts(targetPath)
  if (!facts.exists || !facts.is_file || facts.skipped !== undefined) return null
  try {
    return await readFile(targetPath, 'utf8')
  } catch (error) {
    return null
  }
}

function uniqueNames(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const name = String(item || '').trim()
    if (name === '' || seen.has(name)) continue
    seen.add(name)
    out.push(name.slice(0, 80))
    if (out.length >= MAX_PROFILES) break
  }
  return out
}

/** 按 kind 提取「名字」类事实；永不返回值。 */
async function extractNames(kind, targetPath) {
  if (kind === 'ini-profiles' || kind === 'ini-sections') {
    const text = await readTextIfSmall(targetPath)
    if (text === null) return []
    const names = []
    let match
    INI_SECTION.lastIndex = 0
    while ((match = INI_SECTION.exec(text)) !== null) names.push(match[1])
    return uniqueNames(names)
  }
  if (kind === 'json-profiles') {
    const text = await readTextIfSmall(targetPath)
    if (text === null) return []
    try {
      const parsed = JSON.parse(text)
      const profiles = parsed && Array.isArray(parsed.profiles) ? parsed.profiles : []
      return uniqueNames(profiles.map(function (item) { return item && (item.name || item.profile_name) }))
    } catch (error) {
      return []
    }
  }
  if (kind === 'kube-contexts') {
    const text = await readTextIfSmall(targetPath)
    if (text === null) return []
    const names = []
    const contextBlock = text.split(/^contexts:\s*$/m)[1] || ''
    const block = contextBlock.split(/^\w[\w-]*:/m)[0] || ''
    const re = /^\s+name:\s*([^\n]+)/gm
    let match
    while ((match = re.exec(block)) !== null) names.push(match[1])
    return uniqueNames(names)
  }
  if (kind === 'json-key-names') {
    const text = await readTextIfSmall(targetPath)
    if (text === null) return []
    try {
      const parsed = JSON.parse(text)
      return uniqueNames(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed) : [])
    } catch (error) {
      return []
    }
  }
  return []
}

/** 扫描单个文件/目录；只回存在性、大小、名字类事实。 */
async function inspectFile(spec, home) {
  const targetPath = expandHome(spec.path, home)
  const facts = await fileFacts(targetPath)
  const entry = {
    label: spec.label,
    path: spec.path,
    exists: facts.exists,
    kind: spec.kind,
    bytes: facts.bytes,
    profiles: [],
    entries: 0,
    note: facts.skipped || '',
  }
  if (!facts.exists) return entry

  if (spec.kind === 'dir' || spec.kind === 'dir-json-names') {
    try {
      const names = await readdir(targetPath)
      entry.entries = names.length
      if (spec.kind === 'dir-json-names') {
        entry.profiles = uniqueNames(names.filter(function (name) { return name.endsWith('.json') }).map(function (name) { return name.replace(/\.json$/i, '') }))
      }
    } catch (error) {
      entry.note = '目录无法读取'
    }
    return entry
  }
  if (spec.kind === 'file') return entry
  if (spec.kind === 'json-key-count' || spec.kind === 'json-auths') {
    const text = await readTextIfSmall(targetPath)
    if (text !== null) {
      try {
        const parsed = JSON.parse(text)
        const source = spec.kind === 'json-auths' && parsed !== null && typeof parsed === 'object' && parsed.auths !== null && typeof parsed.auths === 'object'
          ? parsed.auths
          : (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
        const keys = Object.keys(source)
        entry.entries = keys.length
        entry.profiles = uniqueNames(keys.slice(0, MAX_DIR_ENTRIES))
      } catch (error) {
        entry.note = 'JSON 解析失败（可能被加密或损坏）'
      }
    }
    return entry
  }
  entry.profiles = await extractNames(spec.kind, targetPath)
  return entry
}

/** 环境变量：只判断存在与是否为空，不保留值。 */
export function scanEnv(env, keys) {
  const result = []
  for (const key of keys) {
    const exists = Object.prototype.hasOwnProperty.call(env, key)
    const value = exists ? String(env[key]) : ''
    result.push({ key: key, label: labelEnv(key), present: exists, empty: exists && value.length === 0 })
  }
  return result
}

/**
 * 全量扫描：返回按厂商分组的事实（只读、掩码）。
 * @param {{ env?: object, homeDir?: string }} [options]
 */
export async function discoverCredentials(options = {}) {
  const env = options.env !== undefined && options.env !== null ? options.env : process.env
  const home = options.homeDir
  const vendors = []
  for (const vendor of VENDORS) {
    const files = []
    for (const spec of vendor.files) files.push(await inspectFile(spec, home))
    vendors.push({
      id: vendor.id,
      name: vendor.name,
      category: vendor.category,
      env: scanEnv(env, vendor.envKeys),
      files: files,
    })
  }
  return {
    ok: true,
    scanned_at: new Date().toISOString(),
    vendors: vendors,
    counts: {
      vendors: vendors.length,
      with_files: vendors.filter(function (vendor) { return vendor.files.some(function (file) { return file.exists }) }).length,
      env_present: vendors.reduce(function (sum, vendor) { return sum + vendor.env.filter(function (item) { return item.present && !item.empty }).length }, 0),
    },
    note: '只读发现：只返回文件存在性、profile 名与环境变量名；不读取、不返回任何凭据值。',
  }
}

export { VENDORS }
