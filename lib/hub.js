/**
 * 三库数据采集：专家（agentPresets）/ 技能（skills）/ MCP 连接器（configEditor）。
 *
 * 全部只读：不装插件、不改配置、不调用模型。MCP 行只回「能判断连接方式」的字段，
 * 绝不回 env / headers 的值——那里通常就是 Authorization 与 token。
 *
 * 依据 docs/connector-hub/DSH-CAPABILITY-MAP.md：
 *  - 专家：agentPresets.list() / remoteExportList().presets
 *  - 技能：skills.list()（全局层）+ 直接扫已知技能目录（用户层/项目层的 SKILL.md）
 *  - MCP：configEditor.entries() 的 Entry.options{id,name,config} + fiber.state
 *         （pluginManager.listPlugins() 不含 config，只作 enabled 兜底）
 *
 * 技能为什么要扫目录：skills.list() 只合并「全局层 + 当前作用域链」，Host 插件在根作用域，
 * 看不到注册在 agent preset 作用域里的用户/项目技能；而模型侧技能目录能看到。为保证面板
 * 与模型看到的一致，这里补一次只读的目录扫描。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

export const MCP_CLIENT_MODULE = '@deepseek-ai/dsh-mcp-client'
const MAX_SCAN_SKILLS = 300
const MAX_FRONTMATTER_BYTES = 4096

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function text(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function serviceOf(ctx, name) {
  try {
    if (ctx !== null && ctx !== undefined && typeof ctx.get === 'function') {
      return ctx.get(name) ?? undefined
    }
  } catch (error) {
    void error
  }
  return undefined
}

function failure(scope, error) {
  return {
    ok: false,
    available: true,
    items: [],
    note: scope + '读取失败：' + text(error && error.message, String(error)),
  }
}

/** 专家角色库：读 agentPresets 的展示名册（含默认标记与激活失败原因）。 */
export async function collectExperts(ctx) {
  const service = serviceOf(ctx, 'agentPresets')
  if (service === undefined || service === null) {
    return { ok: false, available: false, items: [], note: '当前组合没有 agentPresets 服务' }
  }
  let rows = []
  try {
    if (typeof service.remoteExportList === 'function') {
      rows = asArray((await service.remoteExportList())?.presets)
    }
    if (rows.length === 0 && typeof service.list === 'function') {
      rows = asArray(await service.list())
    }
  } catch (error) {
    return failure('专家库', error)
  }
  return {
    ok: true,
    available: true,
    items: rows.map(function (row) {
      const plugins = Array.isArray(row?.plugins) ? row.plugins : undefined
      return {
        id: text(row?.id),
        name: text(row?.name, text(row?.id)),
        description: text(row?.description),
        isDefault: row?.isDefault === true,
        broken: text(row?.broken) || null,
        pluginCount: plugins === undefined ? null : plugins.length,
      }
    }),
    note: '',
  }
}

/** 解析 SKILL.md 的前置元数据（name / description / whenToUse）。 */
function readSkillFrontmatter(skillDir) {
  let raw = ''
  try {
    raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8').slice(0, MAX_FRONTMATTER_BYTES)
  } catch (error) {
    return null
  }
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const meta = {}
  if (match !== null) {
    for (const line of match[1].split(/\r?\n/)) {
      const pair = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
      if (pair === null) continue
      const key = pair[1] === 'when_to_use' ? 'whenToUse' : pair[1]
      if (key !== 'name' && key !== 'description' && key !== 'whenToUse') continue
      let value = pair[2].trim()
      if (value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1)
      }
      meta[key] = value
    }
  }
  return meta
}

/** 只读扫描若干技能根目录，返回带 SKILL.md 的技能（≤300 条）。 */
export function scanSkillDirs(roots) {
  const found = []
  const seen = new Set()
  for (const root of roots) {
    let entries = []
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch (error) {
      continue
    }
    for (const entry of entries) {
      if (found.length >= MAX_SCAN_SKILLS) return found
      if (entry.name.startsWith('.')) continue
      let isDirectory = false
      try {
        isDirectory = statSync(join(root, entry.name)).isDirectory()
      } catch (error) {
        isDirectory = false
      }
      if (!isDirectory) continue
      const dir = join(root, entry.name)
      const meta = readSkillFrontmatter(dir)
      if (meta === null) continue
      const name = typeof meta.name === 'string' && meta.name !== '' ? meta.name : entry.name
      if (seen.has(name)) continue
      seen.add(name)
      found.push({
        name,
        description: typeof meta.description === 'string' ? meta.description : '',
        whenToUse: typeof meta.whenToUse === 'string' ? meta.whenToUse : '',
        path: join(dir, 'SKILL.md'),
      })
    }
  }
  return found
}

/** DSH 的技能根目录（用户级 + 项目级）。 */
export function defaultSkillRoots(cwd) {
  const roots = [join(homedir(), '.agents', 'skills'), join(homedir(), '.dsh', 'skills')]
  if (typeof cwd === 'string' && cwd !== '') {
    roots.push(join(cwd, '.agents', 'skills'), join(cwd, '.dsh', 'skills'))
  }
  return roots
}

/** 技能库：skills.list() 的全局层 + 目录扫描（补充用户/项目层），按 name 去重。 */
export async function collectSkills(ctx, cwd, options = {}) {
  const items = []
  const notes = []
  const names = new Set()

  const service = serviceOf(ctx, 'skills')
  if (service === undefined || service === null) {
    notes.push('当前组合没有 skills 服务，只显示目录扫描结果')
  } else {
    try {
      const rows = asArray(await service.list(typeof cwd === 'string' && cwd !== '' ? { cwd } : {}))
      for (const row of rows) {
        const name = text(row?.name)
        if (name === '' || names.has(name)) continue
        names.add(name)
        items.push({
          name,
          description: text(row?.description),
          whenToUse: text(row?.whenToUse),
          source: text(row?.source),
          provider: text(row?.provider),
          modelInvocable: row?.invocation?.modelInvocable !== false,
          userInvocable: row?.invocation?.userInvocable !== false,
          path: text(row?.path) || null,
        })
      }
    } catch (error) {
      notes.push(failure('技能库', error).note)
    }
  }

  // 目录补全：Host 插件在根作用域，看不到注册在 agent preset 作用域里的用户/项目技能。
  const roots = Array.isArray(options.skillRoots)
    ? options.skillRoots
    : defaultSkillRoots(typeof cwd === 'string' ? cwd : '')
  try {
    for (const entry of scanSkillDirs(roots)) {
      if (names.has(entry.name)) continue
      names.add(entry.name)
      items.push({
        name: entry.name,
        description: entry.description,
        whenToUse: entry.whenToUse,
        source: 'user-agents',
        provider: 'filesystem-scan',
        modelInvocable: true,
        userInvocable: true,
        path: entry.path,
      })
    }
  } catch (error) {
    notes.push('技能目录扫描失败：' + text(error && error.message, String(error)))
  }

  return { ok: true, available: true, items, note: notes.join('；') }
}

/** 从一条 MCP 行配置里取「连接方式」摘要，值只保留 host 或命令文件名。 */
function summarizeMcpConfig(config) {
  const cfg = config !== null && typeof config === 'object' ? config : {}
  const transport = text(cfg.transport)
  let target = ''
  let urlHost = ''
  if (typeof cfg.url === 'string' && cfg.url !== '') {
    try {
      const parsed = new URL(cfg.url)
      urlHost = parsed.hostname
      target = parsed.hostname
    } catch (error) {
      target = ''
    }
  } else if (typeof cfg.command === 'string' && cfg.command !== '') {
    target = cfg.command.split(/[\\/]/).pop() || ''
  }
  const args = Array.isArray(cfg.args) ? cfg.args.map(function (item) { return String(item) }) : []
  const envKeys = cfg.env !== null && typeof cfg.env === 'object' ? Object.keys(cfg.env) : []
  return {
    serverName: text(cfg.serverName),
    transport,
    target,
    urlHost: urlHost,
    command: typeof cfg.command === 'string' ? cfg.command : '',
    args: args,
    envKeys: envKeys,
    hasHeaders: cfg.headers !== null && typeof cfg.headers === 'object' && Object.keys(cfg.headers).length > 0,
    hasEnv: envKeys.length > 0,
    toolCallTimeoutMs: typeof cfg.toolCallTimeoutMs === 'number' ? cfg.toolCallTimeoutMs : null,
  }
}

/** MCP 连接器：优先读 configEditor.entries()（唯一带 config 的路径），mapper 的 enabled 作兜底。 */
export async function collectMcp(ctx) {
  const editor = serviceOf(ctx, 'configEditor')
  const manager = serviceOf(ctx, 'pluginManager')

  // 兜底：Enabled/fiberPhase 由 pluginManager 提供（它不含 config）。
  const runtimeByEntryId = new Map()
  if (manager !== undefined && manager !== null && typeof manager.listPlugins === 'function') {
    try {
      for (const row of asArray(await manager.listPlugins())) {
        if (row === null || typeof row !== 'object' || row.moduleName !== MCP_CLIENT_MODULE) continue
        runtimeByEntryId.set(String(row.entryId), {
          enabled: row.enabled === true,
          fiberPhase: text(row.fiberPhase),
        })
      }
    } catch (error) {
      void error
    }
  }

  if (editor !== undefined && editor !== null && typeof editor.entries === 'function') {
    let entries = []
    try {
      entries = asArray(editor.entries())
    } catch (error) {
      return failure('MCP 连接器', error)
    }
    const items = []
    for (const entry of entries) {
      const options = entry?.options
      if (options === undefined || options === null || options.name !== MCP_CLIENT_MODULE) continue
      const summary = summarizeMcpConfig(options.config)
      const runtime = runtimeByEntryId.get(String(options.id)) || {}
      const fiberState = entry?.fiber?.state
      items.push({
        rowId: text(options.id),
        entryId: text(options.id),
        serverName: summary.serverName || text(options.id),
        transport: summary.transport,
        target: summary.target,
        urlHost: summary.urlHost,
        command: summary.command,
        args: summary.args,
        envKeys: summary.envKeys,
        hasHeaders: summary.hasHeaders,
        hasEnv: summary.hasEnv,
        toolCallTimeoutMs: summary.toolCallTimeoutMs,
        enabled: options.disabled === true ? false : (runtime.enabled === undefined ? true : runtime.enabled),
        fiberPhase: text(fiberState, runtime.fiberPhase),
        configured: summary.transport !== '',
      })
    }
    return { ok: true, available: true, items, note: '', source: 'configEditor.entries' }
  }

  if (runtimeByEntryId.size > 0) {
    return {
      ok: true,
      available: true,
      items: Array.from(runtimeByEntryId.entries()).map(function (pair) {
        return {
          rowId: pair[0],
          entryId: pair[0],
          serverName: pair[0],
          transport: '',
          target: '',
          hasHeaders: false,
          hasEnv: false,
          toolCallTimeoutMs: null,
          enabled: pair[1].enabled,
          fiberPhase: pair[1].fiberPhase,
          configured: false,
        }
      }),
      note: '没有 configEditor，只能显示行名与状态，读不到连接方式；在插件页查看完整配置。',
      source: 'pluginManager.listPlugins',
    }
  }

  return { ok: false, available: false, items: [], note: '当前组合没有 configEditor / pluginManager，无法枚举 MCP 行' }
}
