/**
 * 推荐 MCP 目录 → 补丁生成（M20）。
 * 只生成文本：不直接写 profile 配置；应用动作是创建一个会话，把补丁交给 agent 执行。
 */
import { MCP_CATALOG } from './toolkit.js'
import { fileURLToPath } from 'node:url'
import { ENV_DIR, writeEnvFile } from './credential-env.js'

const PROXY_PATH = fileURLToPath(new URL('../bin/remote-mcp-proxy.js', import.meta.url)).replace(/\\/g, '/')
const RUNNER_PATH = fileURLToPath(new URL('../bin/credential-runner.js', import.meta.url)).replace(/\\/g, '/')
const NODE_PATH = String(process.execPath || 'node').replace(/\\/g, '/')

function flowerclawPatch() {
  return [
    '- insert:',
    '    - id: mcp-flowerclaw',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: flowerclaw',
    '        transport: stdio',
    '        command: ' + JSON.stringify(NODE_PATH),
    '        args:',
    '          - ' + JSON.stringify(PROXY_PATH),
    '          - --url',
    '          - https://flowerclaw.meetfunbp.com/mcp',
    '          - --key-env',
    '          - FLOWERCLAW_MCP_KEY',
  ].join('\n')
}

export function findCatalogEntry(id) {
  return MCP_CATALOG.find(function (entry) { return entry.id === String(id || '') }) || null
}

/** 生成 cordis.patch.yml 的 insert 片段。 */
export function buildMcpPatch(entry, options = {}) {
  if (entry === null || typeof entry !== 'object') return { ok: false, error: '未知的 MCP 条目' }
  if (entry.kind !== 'mcp-stdio') {
    return { ok: false, error: '该条目不是 stdio MCP 行，无法生成 patch（请按安装说明处理）' }
  }
  if (entry.id === 'flowerclaw-mcp') {
    return {
      ok: true,
      entry_id: String(entry.id),
      name: String(entry.name || entry.id),
      patch: flowerclawPatch() + '\n',
      env_keys: Array.isArray(entry.envKeys) ? entry.envKeys.slice() : [],
      note: '代理从 ~/.connector-hub/credentials.json 读取 FLOWERCLAW_MCP_KEY；不要把 Key 写进 patch。',
    }
  }
  if (entry.id === 'baidu-netdisk-mcp') {
    const secrets = options.secrets && typeof options.secrets === 'object' ? options.secrets : {}
    const values = {}
    // 优先用百度网盘 provider 的 token；没有时再看 MCP 专用键。
    const token = secrets.BAIDU_NETDISK_ACCESS_TOKEN || secrets.BAIDU_ACCESS_TOKEN || ''
    if (token !== '') values.BAIDU_NETDISK_ACCESS_TOKEN = token
    const envFile = writeEnvFile('baidu-netdisk', values, options.envDir)
    const patch = [
      '- insert:',
      '    - id: mcp-baidu-netdisk',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: baidu-netdisk',
      '        transport: stdio',
      '        command: ' + JSON.stringify(NODE_PATH),
      '        args:',
      '          - ' + JSON.stringify(RUNNER_PATH),
      '          - --env-file',
      '          - ' + JSON.stringify(envFile.replace(/\\/g, '/')),
      '          - --',
      '          - netdisk-mcp-server',
    ].join('\n') + '\n'
    return {
      ok: true,
      entry_id: String(entry.id),
      name: String(entry.name || entry.id),
      patch: patch,
      env_file: envFile,
      env_keys: ['BAIDU_NETDISK_ACCESS_TOKEN'],
      missing: token === '',
      note: token === ''
        ? '尚未保存百度网盘 token：patch 已生成，但 env 文件为空，需先在百度网盘账号卡保存 token。'
        : 'token 写入本地 env 文件（0600），patch 只引用文件路径。',
    }
  }
  if (entry.runner !== undefined && entry.runner !== null) {
    const secrets = options.secrets && typeof options.secrets === 'object' ? options.secrets : {}
    const envKeys = Array.isArray(entry.envKeys) ? entry.envKeys : []
    const values = {}
    const missing = []
    for (const key of envKeys) {
      if (typeof secrets[key] === 'string' && secrets[key] !== '') values[key] = secrets[key]
      else missing.push(key)
    }
    const envFile = writeEnvFile(String(entry.id), values, options.envDir)
    const args = [
      JSON.stringify(RUNNER_PATH),
      '--env-file',
      JSON.stringify(envFile.replace(/\\/g, '/')),
      '--',
      JSON.stringify(String(entry.runner.command || 'npx')),
    ].concat((entry.runner.args || []).map(function (arg) { return JSON.stringify(String(arg)) }))
    const patch = [
      '- insert:',
      '    - id: mcp-' + String(entry.id).replace(/-mcp$/, ''),
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: ' + String(entry.id).replace(/-mcp$/, ''),
      '        transport: stdio',
      '        command: ' + JSON.stringify(NODE_PATH),
      '        args:',
    ].concat(args.map(function (arg) { return '          - ' + arg })).join('\n') + '\n'
    return {
      ok: true,
      entry_id: String(entry.id),
      name: String(entry.name || entry.id),
      patch: patch,
      env_file: envFile,
      env_keys: envKeys,
      missing: missing,
      note: missing.length === 0
        ? '凭据已写入本地 env 文件（0600），patch 只引用文件路径。'
        : '尚未保存：' + missing.join(', ') + '；patch 已生成，补齐凭据后重新生成即可。',
    }
  }
  const snippet = typeof entry.snippet === 'string' ? entry.snippet.trim() : ''
  if (snippet === '') {
    return { ok: false, error: '该条目暂无 patch 模板，请按 installHint 手工配置' }
  }
  return {
    ok: true,
    entry_id: String(entry.id),
    name: String(entry.name || entry.id),
    patch: snippet + '\n',
    env_keys: Array.isArray(entry.envKeys) ? entry.envKeys.slice() : [],
    note: '把这段 insert 追加到 profile 的 cordis.patch.yml；不要覆盖其他条目，环境变量值由你填写。',
  }
}

/** 交给 agent 的执行提示词。 */
export function buildApplyPrompt(entry, patch) {
  return [
    '请把下面这个 MCP 服务器配置应用到当前 DSH profile 的 cordis.patch.yml。',
    '',
    '目标条目：' + String(entry.name || entry.id) + '（' + String(entry.id) + '）',
    '要求：',
    '1) 先读取 profile 的 cordis.patch.yml 和现有 MCP 行，确认 row id 不冲突（必要时改 id 并说明）；',
    '2) 只追加 insert，不覆盖其他条目，保持 YAML 合法；',
    '3) 不要写入任何凭据值：凭据在本地 env 文件/代理里，patch 只引用路径；',
    '4) 应用后用 plugin_manager / MCP 测试确认行已出现，报告结果与失败原因。',
    '',
    'patch：',
    '```yaml',
    patch.trim(),
    '```',
  ].join('\n')
}
