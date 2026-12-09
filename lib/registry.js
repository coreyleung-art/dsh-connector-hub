// provider 注册表：契约校验、工具全名映射（connector_<provider>_<tool>）、聚合状态工具。
// 两个入口（DSH Host 插件、MCP stdio server）都只消费这里产出的 tools 数组，逻辑不重复。
import { createHttp, redact } from './http.js';
import { labelEnv } from './labels.js';
import defaultProviders from './providers/index.js';

export const TOOL_PREFIX = 'connector_';
export const STATUS_TOOL_NAME = 'connector_status';
export const MIN_TOOLS_PER_PROVIDER = 2;
export const MAX_TOOLS_PER_PROVIDER = 6;
export const MAX_TOOL_NAME_LENGTH = 64;

// provider id / 工具短名只允许小写字母、数字、下划线，且以字母开头。
const PROVIDER_ID_RE = /^[a-z][a-z0-9_]{0,23}$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,47}$/;
const FULL_NAME_RE = /^[a-z0-9_]+$/;

function fail(message) {
  throw new Error(`[connector-hub] provider 契约校验失败：${message}`);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 校验单个 provider 是否符合 CONTRACT；不合格直接抛错（fail fast，别等到模型调用时才发现）。 */
function validateProvider(provider, seenIds) {
  if (!isPlainObject(provider)) fail('provider 必须是对象');
  const id = provider.id;
  if (typeof id !== 'string' || !PROVIDER_ID_RE.test(id)) {
    fail(`provider.id 非法（只允许小写字母/数字/下划线，字母开头）：${String(id)}`);
  }
  if (seenIds.has(id)) fail(`provider.id 重复：${id}`);
  seenIds.add(id);

  if (typeof provider.title !== 'string' || provider.title.trim() === '') {
    fail(`provider ${id} 缺少非空 title`);
  }
  if (typeof provider.status !== 'function') fail(`provider ${id} 缺少 status() 函数`);

  const requiredSecrets = provider.requiredSecrets;
  if (!Array.isArray(requiredSecrets) || requiredSecrets.length === 0) {
    fail(`provider ${id} 的 requiredSecrets 必须是非空字符串数组`);
  }
  for (const key of requiredSecrets) {
    if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(key)) {
      fail(`provider ${id} 的 requiredSecrets 项非法：${String(key)}`);
    }
  }

  const tools = provider.tools;
  if (!Array.isArray(tools)) fail(`provider ${id} 的 tools 必须是数组`);
  if (tools.length < MIN_TOOLS_PER_PROVIDER || tools.length > MAX_TOOLS_PER_PROVIDER) {
    fail(`provider ${id} 的工具数必须在 ${MIN_TOOLS_PER_PROVIDER}-${MAX_TOOLS_PER_PROVIDER} 之间，实际 ${tools.length}`);
  }

  const seenTools = new Set();
  for (const tool of tools) {
    if (!isPlainObject(tool)) fail(`provider ${id} 的 tool 必须是对象`);
    if (typeof tool.name !== 'string' || !TOOL_NAME_RE.test(tool.name)) {
      fail(`provider ${id} 的工具名非法（小写字母/数字/下划线，字母开头）：${String(tool.name)}`);
    }
    if (seenTools.has(tool.name)) fail(`provider ${id} 的工具名重复：${tool.name}`);
    seenTools.add(tool.name);

    if (typeof tool.description !== 'string' || tool.description.trim().length < 8) {
      fail(`工具 ${id}.${tool.name} 缺少有效 description（至少 8 个字符，模型需要靠它判断边界）`);
    }
    if (!isPlainObject(tool.inputSchema) || tool.inputSchema.type !== 'object') {
      fail(`工具 ${id}.${tool.name} 的 inputSchema 必须是 { type: 'object', ... }`);
    }
    if (typeof tool.handler !== 'function') fail(`工具 ${id}.${tool.name} 缺少 handler()`);
  }
}

/**
 * 聚合四个 provider 的状态（永不抛错）。默认不联网，只看本地凭据配置。
 * @returns {Promise<object>}
 */
async function aggregateStatus({ list, ctx, tools, configPath }) {
  const rows = [];
  for (const provider of list) {
    let status;
    try {
      const raw = await provider.status(ctx);
      status = isPlainObject(raw) ? raw : { configured: false, detail: 'status() 返回了非对象结果' };
    } catch (err) {
      status = { configured: false, detail: `status 探测异常：${redact(err?.message, ctx.secrets)}` };
    }
    const row = {
      id: provider.id,
      title: provider.title,
      ...status,
      requiredSecrets: provider.requiredSecrets.map((key) => ({
        key,
        label: labelEnv(key),
        present: Boolean(ctx.secrets[key]),
      })),
      tools: provider.tools.map((tool) => `${TOOL_PREFIX}${provider.id}_${tool.name}`),
    };
    row.configured = Boolean(status.configured);
    rows.push(row);
  }

  return {
    ok: true,
    config_path: configPath,
    providers: rows,
    tools: tools.map((tool) => tool.name),
    summary: {
      providers: rows.length,
      configured: rows.filter((row) => row.configured).length,
      tools: tools.length,
    },
    note: '未配置的 provider 返回 configured:false 与中文指引；所有输出均不包含 secret 值。',
  };
}

/**
 * 构造共用上下文。契约字段：secrets / config / http / now（额外字段不暴露给 provider）。
 * @param {{ secrets?: Record<string,string>, config?: Record<string,unknown>, http?: Function, now?: Function }} [options]
 */
export function createContext(options = {}) {
  const secrets = { ...(options.secrets || {}) };
  const config = { ...(options.config || {}) };
  return {
    secrets,
    config,
    http: typeof options.http === 'function' ? options.http : createHttp({ secrets }),
    now: typeof options.now === 'function' ? options.now : () => Date.now(),
  };
}

/**
 * 构造注册表。
 * @param {{
 *   secrets?: Record<string,string>,
 *   config?: Record<string,unknown>,
 *   configPath?: string|null,
 *   http?: Function,
 *   now?: Function,
 *   providers?: Array<object>,
 * }} [options]
 * @returns {{
 *   tools: Array<{name:string, description:string, inputSchema:object, handler:Function}>,
 *   toolMap: Map<string, object>,
 *   providers: Array<object>,
 *   ctx: object,
 *   findTool: (name: string) => object|null,
 *   toolNames: () => string[],
 *   status: () => Promise<object>,
 * }}
 */
export function createRegistry(options = {}) {
  const list = Array.isArray(options.providers) ? options.providers : defaultProviders;
  if (!Array.isArray(list) || list.length === 0) fail('providers 必须是非空数组');

  const ctx = createContext(options);
  const configPath = options.configPath ?? null;

  const tools = [];
  const toolMap = new Map();
  const seenProviderIds = new Set();

  for (const provider of list) {
    validateProvider(provider, seenProviderIds);
    for (const tool of provider.tools) {
      const fullName = `${TOOL_PREFIX}${provider.id}_${tool.name}`;
      if (!FULL_NAME_RE.test(fullName)) fail(`工具全名含非法字符：${fullName}`);
      if (fullName.length > MAX_TOOL_NAME_LENGTH) {
        fail(`工具全名超过 ${MAX_TOOL_NAME_LENGTH} 字符：${fullName}（${fullName.length}）`);
      }
      if (toolMap.has(fullName)) fail(`工具全名重复：${fullName}`);

      const definition = Object.freeze({
        name: fullName,
        description: tool.description,
        inputSchema: tool.inputSchema,
        provider: provider.id,
        tool: tool.name,
        // 统一包一层：参数容错 + 绑定 ctx（两个入口都不需要自己传 ctx）。
        handler: (args, callCtx) =>
          tool.handler(isPlainObject(args) ? args : {}, callCtx && isPlainObject(callCtx) ? callCtx : ctx),
      });
      tools.push(definition);
      toolMap.set(fullName, definition);
    }
  }

  if (toolMap.has(STATUS_TOOL_NAME)) fail(`工具名与全局状态工具冲突：${STATUS_TOOL_NAME}`);

  const statusDefinition = Object.freeze({
    name: STATUS_TOOL_NAME,
    description:
      '聚合查看 GitHub / Gitee / Tailscale / Dropbox 四个连接器的配置状态（configured、中文指引）与已注册工具清单。' +
      '只读本地凭据，不发网络请求；需要验证连通性时调用对应的具体工具。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    provider: 'hub',
    tool: 'status',
    handler: () => aggregateStatus({ list, ctx, tools, configPath }),
  });
  tools.push(statusDefinition);
  toolMap.set(STATUS_TOOL_NAME, statusDefinition);

  return {
    tools,
    toolMap,
    providers: list,
    ctx,
    findTool: (name) => (typeof name === 'string' ? toolMap.get(name) || null : null),
    toolNames: () => tools.map((tool) => tool.name),
    status: () => aggregateStatus({ list, ctx, tools, configPath }),
  };
}

export default createRegistry;
