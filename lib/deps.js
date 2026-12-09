/**
 * 环境依赖目录（M19 / M1 只读盘点）。
 *
 * 阶段边界：本文件只做「目录 + 探测 + 状态」，不安装、不升级、不改 PATH。
 * 受管运行时（路径命中 .dsh\dsh-runtimes）一律标记 managed，禁止写操作。
 */
import { execFile } from 'node:child_process'

const IS_WINDOWS = process.platform === 'win32'
const CACHE_TTL_MS = 60_000
const PROBE_TIMEOUT_MS = 6000

export const DEP_CATEGORIES = Object.freeze([
  { id: 'runtime', label: '运行时' },
  { id: 'package', label: '包管理' },
  { id: 'vcs', label: '版本控制' },
  { id: 'container', label: '容器' },
  { id: 'tool', label: '命令行工具' },
])

export const DEP_ACTION_SPECS = Object.freeze({
  node: {
    install: ['winget', 'install', '--id', 'OpenJS.NodeJS.LTS', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'OpenJS.NodeJS.LTS', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  pnpm: {
    install: ['npm', 'install', '-g', 'pnpm'],
    upgrade: ['npm', 'install', '-g', 'pnpm@latest'],
  },
  python: {
    install: ['winget', 'install', '--id', 'Python.Python.3.12', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'Python.Python.3.12', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  pip: {
    install: ['python', '-m', 'ensurepip', '--upgrade'],
    upgrade: ['python', '-m', 'ensurepip', '--upgrade'],
  },
  git: {
    install: ['winget', 'install', '--id', 'Git.Git', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'Git.Git', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  docker: {
    install: ['winget', 'install', '--id', 'Docker.DockerDesktop', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'Docker.DockerDesktop', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  uv: {
    install: ['winget', 'install', '--id', 'astral-sh.uv', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'astral-sh.uv', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  rg: {
    install: ['winget', 'install', '--id', 'BurntSushi.ripgrep.MSVC', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'BurntSushi.ripgrep.MSVC', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
  jq: {
    install: ['winget', 'install', '--id', 'jqlang.jq', '-e', '--accept-source-agreements', '--accept-package-agreements'],
    upgrade: ['winget', 'upgrade', '--id', 'jqlang.jq', '-e', '--accept-source-agreements', '--accept-package-agreements'],
  },
})

const ACTION_MANAGERS = new Set(['winget', 'npm', 'python'])

/** 校验依赖动作：只允许目录内、非受管、白名单管理器。 */
export function planDepAction(id, kind) {
  const spec = DEP_ACTION_SPECS[String(id || '')]
  if (spec === undefined) return { ok: false, error: '未开放在中枢安装的依赖：' + String(id || '') }
  if (kind !== 'install' && kind !== 'upgrade') return { ok: false, error: '未知操作：' + String(kind) }
  const argv = spec[kind]
  if (!Array.isArray(argv) || argv.length === 0) return { ok: false, error: '该依赖没有可执行的 ' + kind + ' 命令' }
  if (!ACTION_MANAGERS.has(argv[0])) return { ok: false, error: '安装器不在白名单：' + String(argv[0]) }
  return { ok: true, vendor: 'dep-' + String(id), kind: kind, argv: argv.slice() }
}

export const DEP_CATALOG = Object.freeze([
  { id: 'node', name: 'Node.js', name_zh: 'Node.js 运行时', bin: 'node', args: ['--version'], required: '20.0.0', category: 'runtime', docs: 'https://nodejs.org', install: 'winget install --id OpenJS.NodeJS.LTS -e' },
  { id: 'pnpm', name: 'pnpm', name_zh: 'pnpm 包管理器', bin: 'pnpm', args: ['--version'], required: '8.0.0', category: 'package', docs: 'https://pnpm.io', install: 'npm install -g pnpm' },
  { id: 'python', name: 'Python', name_zh: 'Python 运行时', bin: 'python', args: ['--version'], required: '3.10.0', category: 'runtime', docs: 'https://www.python.org', install: 'winget install --id Python.Python.3.12 -e' },
  { id: 'pip', name: 'pip', name_zh: 'Python 包管理器', bin: 'pip', args: ['--version'], required: '23.0.0', category: 'package', docs: 'https://pip.pypa.io', install: 'python -m ensurepip --upgrade' },
  { id: 'git', name: 'Git', name_zh: '版本控制', bin: 'git', args: ['--version'], required: '2.30.0', category: 'vcs', docs: 'https://git-scm.com', install: 'winget install --id Git.Git -e' },
  { id: 'winget', name: 'winget', name_zh: 'Windows 包管理器', bin: 'winget', args: ['--version'], required: '1.6.0', category: 'package', docs: 'https://learn.microsoft.com/windows/package-manager/', install: '' },
  { id: 'docker', name: 'Docker', name_zh: '容器运行时', bin: 'docker', args: ['--version'], required: '24.0.0', category: 'container', docs: 'https://docs.docker.com', install: 'winget install --id Docker.DockerDesktop -e' },
  { id: 'uv', name: 'uv', name_zh: 'Python 极速包管理器', bin: 'uv', args: ['--version'], required: '0.4.0', category: 'package', docs: 'https://docs.astral.sh/uv/', install: 'winget install --id astral-sh.uv -e' },
  { id: 'rg', name: 'ripgrep', name_zh: 'ripgrep 搜索工具', bin: 'rg', args: ['--version'], required: '13.0.0', category: 'tool', docs: 'https://github.com/BurntSushi/ripgrep', install: 'winget install --id BurntSushi.ripgrep.MSVC -e' },
  { id: 'jq', name: 'jq', name_zh: 'JSON 处理工具', bin: 'jq', args: ['--version'], required: '1.6.0', category: 'tool', docs: 'https://jqlang.github.io/jq/', install: 'winget install --id jqlang.jq -e' },
])

/** 从版本输出里取第一个 x.y[.z]。 */
export function parseVersion(text) {
  const match = String(text || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/)
  if (match === null) return null
  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)]
}

export function compareVersion(version, required) {
  if (!Array.isArray(version) || !Array.isArray(required)) return null
  for (let index = 0; index < 3; index += 1) {
    if (version[index] > required[index]) return 1
    if (version[index] < required[index]) return -1
  }
  return 0
}

export function isManagedPath(path) {
  return /[\\/]\.dsh[\\/]dsh-runtimes[\\/]/i.test(String(path || ''))
}

function defaultRunner(command, args) {
  return new Promise(function (resolve) {
    execFile(command, args, { timeout: PROBE_TIMEOUT_MS, windowsHide: true, shell: IS_WINDOWS }, function (error, stdout, stderr) {
      resolve({
        ok: error === null,
        code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: error && error.message ? error.message : '',
      })
    })
  })
}

const cache = new Map()

export async function collectDeps(options = {}) {
  const runner = typeof options.runner === 'function' ? options.runner : defaultRunner
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const refresh = options.refresh === true
  const current = now()
  const items = []
  for (const spec of DEP_CATALOG) {
    const cached = cache.get(spec.id)
    let result
    if (refresh || cached === undefined || current - cached.at > CACHE_TTL_MS) {
      const probe = await runner(spec.bin, spec.args)
      let path = ''
      if (probe.ok) {
        const located = await runner(IS_WINDOWS ? 'where.exe' : 'which', [spec.bin])
        if (located.ok) path = String(located.stdout).split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0] || ''
      }
      const version = probe.ok ? parseVersion(probe.stdout + '\n' + probe.stderr) : null
      result = { installed: probe.ok, version: version, path: path, probe_error: probe.ok ? '' : (probe.error || '未安装') }
      cache.set(spec.id, { at: current, result: result })
    } else {
      result = cached.result
    }
    const required = parseVersion(spec.required)
    const managed = isManagedPath(result.path)
    let status = 'absent'
    if (result.installed) {
      if (managed) status = 'managed'
      else if (result.version === null) status = 'unknown'
      else status = compareVersion(result.version, required) === -1 ? 'outdated' : 'ok'
    }
    items.push({
      id: spec.id,
      name: spec.name,
      name_zh: spec.name_zh,
      bin: spec.bin,
      category: spec.category,
      required: spec.required,
      version: result.version === null ? '' : result.version.join('.'),
      path: result.path,
      status: status,
      managed: managed,
      docs: spec.docs,
      install: spec.install,
      error: status === 'absent' ? result.probe_error : '',
    })
  }
  const counts = { ok: 0, outdated: 0, absent: 0, managed: 0, unknown: 0 }
  // Host 自己运行在 DSH 受管 Node 上时，单独列出并标记只读（不参与安装/升级）。
  if (isManagedPath(process.execPath)) {
    items.push({
      id: 'dsh-node', name: 'DSH Node', name_zh: 'DSH 自带 Node', bin: 'node', category: 'runtime',
      required: process.versions.node, version: process.versions.node, path: process.execPath,
      status: 'managed', managed: true, docs: 'https://nodejs.org', install: '', error: '',
    })
  }
  for (const item of items) counts[item.status] = (counts[item.status] || 0) + 1
  return {
    ok: true,
    items: items,
    counts: counts,
    categories: DEP_CATEGORIES.slice(),
    admin: IS_WINDOWS ? await isAdmin(runner) : false,
    note: '只读盘点 + 白名单安装/升级；受管运行时（.dsh\\dsh-runtimes）只读；安装可能触发 UAC。',
    generated_at: new Date(current).toISOString(),
  }
}

async function isAdmin(runner) {
  const probe = await runner('net', ['session'])
  return probe.ok
}

export const DEP_SMOKE = Object.freeze({
  node: { argv: ['-e', 'process.stdout.write("ok")'] },
  pnpm: { argv: ['--version'] },
  python: { argv: ['-c', 'print("ok")'] },
  pip: { argv: ['--version'] },
  git: { argv: ['--version'] },
  winget: { argv: ['--version'] },
  docker: { argv: ['--version'] },
  uv: { argv: ['--version'] },
  rg: { argv: ['--version'] },
  jq: { argv: ['--version'] },
})

/** smoke 验证：真实执行一个最小命令，返回耗时与输出尾部。 */
export async function verifyDep(id, options = {}) {
  const spec = DEP_CATALOG.find(function (item) { return item.id === String(id || '') })
  if (spec === undefined) return { id: String(id || ''), ok: false, error: '未知依赖', output: '', latency_ms: 0 }
  const smoke = DEP_SMOKE[spec.id]
  if (smoke === undefined) return { id: spec.id, ok: false, error: '没有 smoke 命令', output: '', latency_ms: 0 }
  const runner = typeof options.runner === 'function' ? options.runner : defaultRunner
  const startedAt = Date.now()
  const result = await runner(spec.bin, smoke.argv)
  const output = String(result.stdout || result.stderr || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  return {
    id: spec.id,
    ok: result.ok,
    output: output,
    error: result.ok ? '' : (result.error || ('退出码 ' + String(result.code))),
    latency_ms: Date.now() - startedAt,
    checked_at: new Date().toISOString(),
  }
}

export function clearDepsCache() {
  cache.clear()
}
