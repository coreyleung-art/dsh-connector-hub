#!/usr/bin/env node
// Connector Hub 的独立 MCP stdio server 入口 + 诊断 CLI。
// 传输：NDJSON（每行一个 JSON-RPC 2.0 对象）；stdout 只写协议 JSON，所有日志走 stderr。
// 诊断模式：--check（凭据状态，不含值）/ --init（凭据模板，不写文件）/ --selftest（自检 JSON）/ --help。
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { loadConfig, describeSecrets, defaultConfigPath } from '../lib/config.js';
import { createRegistry, MAX_TOOL_NAME_LENGTH, TOOL_PREFIX } from '../lib/registry.js';
import { redact } from '../lib/http.js';

export const SERVER_INFO = Object.freeze({ name: 'connector-hub', version: '1.0.0' });
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26', '2024-11-05']);
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const TOOL_FULL_NAME_RE = /^[a-z0-9_]+$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeStringify(value) {
  try {
    const text = JSON.stringify(value, null, 2);
    return text === undefined ? 'null' : text;
  } catch {
    return JSON.stringify({ ok: false, error: '结果无法序列化为 JSON' });
  }
}

function success(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function failure(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}

/** 按客户端请求协商协议版本；不认识就回最新支持版本。 */
function negotiateProtocolVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
}

/**
 * 构造 MCP 服务对象。write/log 可注入，便于测试（不依赖子进程/管道）。
 * @param {{
 *   loaded?: object, env?: Record<string,string|undefined>, credentialsFile?: string,
 *   registry?: object, write?: (message: object) => void, log?: (line: string) => void,
 * }} [options]
 */
export function createMcpServer(options = {}) {
  const loaded =
    options.loaded ||
    loadConfig({ env: options.env || process.env, credentialsFile: options.credentialsFile });
  const registry =
    options.registry ||
    createRegistry({ secrets: loaded.secrets, config: loaded.config, configPath: loaded.path });
  const write = options.write || ((message) => process.stdout.write(`${JSON.stringify(message)}\n`));
  const log = options.log || ((line) => process.stderr.write(`[connector-hub] ${line}\n`));

  function send(message) {
    if (!message) return;
    try {
      write(message);
    } catch (err) {
      log(`写出响应失败：${redact(err?.message || String(err), loaded.secrets)}`);
    }
  }

  function toolsListResult() {
    return {
      tools: registry.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    };
  }

  async function callTool(params) {
    const name = typeof params?.name === 'string' ? params.name : '';
    const tool = registry.findTool(name);
    if (!tool) {
      return {
        content: [
          {
            type: 'text',
            text: `未知工具：${name || '(空)'}。可用工具：${registry.toolNames().join(', ')}`,
          },
        ],
        isError: true,
      };
    }
    const args = isPlainObject(params?.arguments) ? params.arguments : {};
    try {
      const result = await tool.handler(args);
      return { content: [{ type: 'text', text: safeStringify(result) }], isError: false };
    } catch (err) {
      const message = redact(err?.message || String(err), loaded.secrets);
      log(`工具 ${tool.name} 调用失败：${message}`);
      return { content: [{ type: 'text', text: `错误：${message}` }], isError: true };
    }
  }

  /** 处理单条 JSON-RPC 消息；通知返回 null（不回包）。 */
  async function handleMessage(message) {
    const hasId = isPlainObject(message) && Object.prototype.hasOwnProperty.call(message, 'id');
    const id = hasId ? message.id : null;
    if (!isPlainObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return hasId ? failure(id, -32600, '无效的 JSON-RPC 2.0 请求') : null;
    }
    const method = message.method;
    const params = isPlainObject(message.params) ? message.params : {};

    if (method === 'initialize') {
      const result = {
        protocolVersion: negotiateProtocolVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          'Connector Hub 聚合器：GitHub / Gitee / Tailscale / Dropbox。工具名为 connector_<provider>_<tool>；' +
          'connector_status 可查看四个连接器的配置状态。所有工具只读或显式参数操作。',
      };
      return hasId ? success(id, result) : null;
    }

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;

    if (method === 'ping') return hasId ? success(id, {}) : null;

    if (method === 'tools/list') return hasId ? success(id, toolsListResult()) : null;

    if (method === 'tools/call') {
      const result = await callTool(params);
      return hasId ? success(id, result) : null;
    }

    return hasId ? failure(id, -32601, `未知方法：${method}`) : null;
  }

  /** 处理一行输入；空行忽略，解析失败回 -32700。 */
  async function handleLine(line) {
    const text = String(line ?? '').trim();
    if (!text) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      send(failure(null, -32700, 'JSON 解析失败'));
      return;
    }
    if (Array.isArray(message)) {
      if (message.length === 0) {
        send(failure(null, -32600, '空的批量请求'));
        return;
      }
      const responses = [];
      for (const item of message) {
        const response = await handleMessage(item);
        if (response) responses.push(response);
      }
      if (responses.length > 0) send(responses);
      return;
    }
    const response = await handleMessage(message);
    send(response);
  }

  /** 从 stdin 逐行读 NDJSON 并串行处理（保持响应顺序可预测）。 */
  function start() {
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    let queue = Promise.resolve();
    rl.on('line', (line) => {
      queue = queue
        .then(() => handleLine(line))
        .catch((err) => log(`处理输入行失败：${redact(err?.message || String(err), loaded.secrets)}`));
    });
    rl.on('close', () => {
      // 等队列排空再退出，避免最后一条请求的响应还没写出。
      queue = queue.then(() => {
        process.exitCode = 0;
      });
    });
    process.stdout.on('error', (err) => {
      if (err && err.code === 'EPIPE') process.exit(0);
      log(`stdout 错误：${redact(err?.message || String(err), loaded.secrets)}`);
    });
    log(`MCP server 已启动（NDJSON）；凭据文件：${loaded.path}（${loaded.exists ? '存在' : '不存在'}）`);
    return { registry, loaded, close: () => rl.close() };
  }

  return { loaded, registry, handleMessage, handleLine, start, toolsListResult };
}

/** --check：只输出布尔值与文件路径，绝不输出 secret 值。 */
export async function buildCheckReport(loaded = loadConfig(), options = {}) {
  const registry =
    options.registry ||
    createRegistry({ secrets: loaded.secrets, config: loaded.config, configPath: loaded.path });
  const providers = [];
  for (const provider of registry.providers) {
    let status;
    try {
      status = await provider.status(registry.ctx);
    } catch (err) {
      status = { configured: false, mode: 'error', detail: redact(err?.message) };
    }
    const missing = provider.requiredSecrets.filter((key) => !loaded.secrets[key]);
    providers.push({
      id: provider.id,
      title: provider.title,
      configured: Boolean(status && status.configured),
      mode: status && typeof status.mode === 'string' ? status.mode : null,
      missing,
      tools: provider.tools.map((tool) => `${TOOL_PREFIX}${provider.id}_${tool.name}`),
    });
  }
  return {
    ok: true,
    mode: 'check',
    configPath: loaded.path,
    configFileExists: loaded.exists,
    source: loaded.source,
    parseError: loaded.parseError,
    warnings: loaded.warnings,
    secrets: describeSecrets(loaded),
    providers,
    toolCount: registry.tools.length,
    note: '本报告只包含布尔值、键名与文件路径，不包含任何 secret 值。',
  };
}

/** --init：打印带注释的凭据模板与 PowerShell 示例；不创建/修改任何文件。 */
export function buildInitTemplate(configPath = defaultConfigPath()) {
  const escaped = String(configPath).replace(/'/g, "''");
  return [
    '# Connector Hub 凭据模板（本命令不会写入任何文件，请自行复制）',
    `# 凭据文件路径：${configPath}`,
    '# 优先级：环境变量 > 凭据文件。只需要配置你要用的 provider，其余留空即可。',
    '# 权限：Linux/macOS 请 chmod 600；Windows 建议放在用户私有目录（NTFS 默认仅本人可读）。',
    '{',
    '  "GITHUB_TOKEN": "YOUR_GITHUB_TOKEN",',
    '  "GITEE_TOKEN": "YOUR_GITEE_TOKEN",',
    '  "TAILSCALE_API_KEY": "YOUR_TAILSCALE_API_KEY",',
    '  "TAILSCALE_TAILNET": "example.com",',
    '  "DROPBOX_ACCESS_TOKEN": "YOUR_DROPBOX_ACCESS_TOKEN"',
    '}',
    '',
    '# Windows PowerShell 示例（先替换 $json 里的占位值）：',
    '# $json = \'{"GITHUB_TOKEN":"YOUR_GITHUB_TOKEN"}\'',
    `# New-Item -ItemType Directory -Force "${path.win32.dirname(configPath)}" | Out-Null`,
    `# Set-Content -Path '${escaped}' -Value $json -Encoding utf8`,
    '',
    '# macOS / Linux 示例（先替换占位值）：',
    '# mkdir -p ~/.connector-hub && cat > ~/.connector-hub/credentials.json <<\'JSON\'',
    '# {"GITHUB_TOKEN":"YOUR_GITHUB_TOKEN"}',
    '# JSON',
    '# chmod 600 ~/.connector-hub/credentials.json',
    '',
    '# 写好之后运行自检：',
    '#   node bin/connector-hub-mcp.js --check',
    '',
  ].join('\n');
}

/** --selftest：给 Lead/运维看的 JSON 诊断（不联网）。 */
export async function buildSelftestReport(loaded = loadConfig(), options = {}) {
  const registry =
    options.registry ||
    createRegistry({ secrets: loaded.secrets, config: loaded.config, configPath: loaded.path });
  const names = registry.toolNames();

  const checks = [
    {
      name: `工具名统一以 ${TOOL_PREFIX} 开头`,
      ok: names.every((name) => name.startsWith(TOOL_PREFIX)),
    },
    {
      name: `工具名只含 [a-z0-9_] 且长度 <= ${MAX_TOOL_NAME_LENGTH}`,
      ok: names.every((name) => TOOL_FULL_NAME_RE.test(name) && name.length <= MAX_TOOL_NAME_LENGTH),
    },
    { name: '存在聚合状态工具 connector_status', ok: names.includes('connector_status') },
    { name: '五个 provider 均已注册', ok: registry.providers.length === 5 },
    { name: '工具总数 >= 4*2+1', ok: names.length >= 9 },
  ];

  const providers = [];
  for (const provider of registry.providers) {
    let status;
    try {
      status = await provider.status(registry.ctx);
    } catch (err) {
      status = { configured: false, detail: redact(err?.message) };
    }
    providers.push({
      id: provider.id,
      title: provider.title,
      configured: Boolean(status && status.configured),
      mode: status && typeof status.mode === 'string' ? status.mode : null,
      toolCount: provider.tools.length,
      tools: provider.tools.map((tool) => `${TOOL_PREFIX}${provider.id}_${tool.name}`),
    });
  }

  return {
    ok: checks.every((check) => check.ok),
    mode: 'selftest',
    serverInfo: SERVER_INFO,
    node: process.version,
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    latestProtocolVersion: LATEST_PROTOCOL_VERSION,
    configPath: loaded.path,
    configFileExists: loaded.exists,
    configSource: loaded.source,
    toolCount: names.length,
    tools: names,
    providers,
    checks,
    secretValuesPrinted: false,
    note: 'selftest 不发起网络请求；连通性请调用具体工具或在 MCP 客户端里调用 tools/call。',
  };
}

function helpText() {
  return [
    'Connector Hub MCP stdio server（NDJSON JSON-RPC 2.0）',
    '',
    '用法：',
    '  node bin/connector-hub-mcp.js                 启动 MCP server（从 stdin 读 NDJSON）',
    '  node bin/connector-hub-mcp.js --check         打印凭据配置状态（只含布尔值与路径，不含值）',
    '  node bin/connector-hub-mcp.js --init          打印凭据模板与 PowerShell 示例（不写文件）',
    '  node bin/connector-hub-mcp.js --selftest      打印自检 JSON（不联网）',
    '  node bin/connector-hub-mcp.js --help          显示本帮助',
    '',
    '环境变量：',
    '  CONNECTOR_HUB_CONFIG   凭据文件路径（默认 ~/.connector-hub/credentials.json）',
    '  GITHUB_TOKEN / GITEE_TOKEN / TAILSCALE_API_KEY / TAILSCALE_TAILNET / DROPBOX_ACCESS_TOKEN',
    '',
  ].join('\n');
}

/**
 * CLI 入口。诊断模式返回退出码；server 模式返回 null（由 start() 保持进程存活）。
 * @param {string[]} [argv]
 * @param {{ out?: Function, err?: Function, env?: object }} [io]
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const out = typeof io.out === 'function' ? io.out : (text) => process.stdout.write(text);
  const err = typeof io.err === 'function' ? io.err : (text) => process.stderr.write(text);
  const args = Array.isArray(argv) ? argv : [];
  const known = new Set(['--check', '--init', '--selftest', '--help', '-h']);
  const unknown = args.filter((arg) => !known.has(arg));
  if (unknown.length > 0) {
    err(`[connector-hub] 未知参数：${unknown.join(' ')}\n可用：--check --init --selftest --help\n`);
    return 2;
  }

  const loaded = loadConfig({ env: io.env || process.env });

  if (args.includes('--help') || args.includes('-h')) {
    out(helpText());
    return 0;
  }
  if (args.includes('--init')) {
    out(buildInitTemplate(loaded.path));
    return 0;
  }
  if (args.includes('--check')) {
    const report = await buildCheckReport(loaded);
    out(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  }
  if (args.includes('--selftest')) {
    const report = await buildSelftestReport(loaded);
    out(`${JSON.stringify(report, null, 2)}\n`);
    return report.ok ? 0 : 1;
  }

  // 服务模式：从 stdin 读 NDJSON。
  const server = createMcpServer({ loaded });
  server.start();
  return null;
}

const isMain = (() => {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  try {
    const code = await main();
    if (typeof code === 'number') process.exitCode = code;
  } catch (error) {
    process.stderr.write(`[connector-hub] 启动失败：${redact(error?.message || String(error))}\n`);
    process.exitCode = 1;
  }
}
