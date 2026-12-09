// 凭据与配置装载。
// 规则（CONTRACT）：环境变量 > 配置文件；读不到文件 = 未配置，不是错误；绝不把 secret 写日志/返回值。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 唯一承认的 secret 键；其余键进入 config。
export const SECRET_KEYS = Object.freeze([
  'GITHUB_TOKEN',
  'GITEE_TOKEN',
  'TAILSCALE_API_KEY',
  'TAILSCALE_TAILNET',
  'DROPBOX_ACCESS_TOKEN',
  'BAIDU_ACCESS_TOKEN',
  'FLOWERCLAW_MCP_KEY',
  'FLOWERCLAW_USERNAME',
  'FLOWERCLAW_PASSWORD',
]);

// 自定义 MCP / 账号凭据：不进 provider 契约，但允许通过面板写入 0600 凭据文件。
export const CUSTOM_SECRET_KEYS = Object.freeze([
  'FLOWERCLAW_MCP_KEY',
  'FLOWERCLAW_USERNAME',
  'FLOWERCLAW_PASSWORD',
  'LARK_APP_ID',
  'LARK_APP_SECRET',
  'WECOM_CORP_ID',
  'WECOM_AGENT_ID',
  'WECOM_SECRET',
  'NOTION_TOKEN',
  'FIRECRAWL_API_KEY',
  'YUQUE_TOKEN',
  'SENTRY_ACCESS_TOKEN',
  'GITHUB_OAUTH_CLIENT_ID',
]);

export const CONFIG_ENV = 'CONNECTOR_HUB_CONFIG';
export const DEFAULT_CONFIG_DIR = '.connector-hub';
export const DEFAULT_CONFIG_FILE = 'credentials.json';

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 默认凭据文件路径：CONNECTOR_HUB_CONFIG 优先，否则 ~/.connector-hub/credentials.json。
 * @param {Record<string,string|undefined>} [env]
 * @returns {string}
 */
export function defaultConfigPath(env = process.env) {
  const fromEnv = env && env[CONFIG_ENV];
  if (isNonEmptyString(fromEnv)) return path.resolve(fromEnv.trim());
  return path.join(os.homedir(), DEFAULT_CONFIG_DIR, DEFAULT_CONFIG_FILE);
}

/**
 * 装载配置。永不抛错：文件缺失/损坏/无权限都归为“未配置 + 说明”。
 * @param {{ env?: Record<string,string|undefined>, credentialsFile?: string }} [options]
 * @returns {{
 *   path: string,
 *   exists: boolean,
 *   source: 'env'|'file'|'none',
 *   secrets: Record<string,string>,
 *   config: Record<string,unknown>,
 *   parseError: string|null,
 *   warnings: string[],
 * }}
 */
export function loadConfig(options = {}) {
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const explicitFile = isNonEmptyString(options.credentialsFile)
    ? path.resolve(String(options.credentialsFile).trim())
    : null;
  const configPath = explicitFile || defaultConfigPath(env);

  const warnings = [];
  let raw = null;
  let exists = false;
  let parseError = null;

  try {
    raw = fs.readFileSync(configPath, 'utf8');
    exists = true;
  } catch (err) {
    const code = err && err.code ? err.code : 'UNKNOWN';
    if (code !== 'ENOENT') {
      // 无权限/是目录等：不抛错，只记一条警告（不包含文件内容）。
      warnings.push(`凭据文件不可读（${code}）：${configPath}`);
    }
  }

  let fileValues = {};
  let nestedConfig = {};
  if (exists && typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // v2 结构：{ version:2, secrets:{...}, profiles:{...}, refs:{...}, config:{...} }
        if (parsed.secrets && typeof parsed.secrets === 'object' && !Array.isArray(parsed.secrets)) {
          fileValues = parsed.secrets;
          if (parsed.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)) nestedConfig = parsed.config;
        } else {
          fileValues = parsed;
        }
      } else {
        parseError = '凭据文件顶层必须是 JSON 对象';
      }
    } catch {
      parseError = '凭据文件不是合法 JSON';
    }
    if (parseError) warnings.push(`${parseError}：${configPath}`);
  }

  const secrets = {};
  const config = { ...nestedConfig };
  for (const [key, value] of Object.entries(fileValues)) {
    if (SECRET_KEYS.includes(key)) {
      if (isNonEmptyString(value)) secrets[key] = String(value).trim();
    } else {
      config[key] = value;
    }
  }

  // 环境变量优先级最高，且只覆盖出现在 SECRET_KEYS 里的键。
  let fromEnvCount = 0;
  for (const key of SECRET_KEYS) {
    const value = env[key];
    if (isNonEmptyString(value)) {
      secrets[key] = String(value).trim();
      fromEnvCount += 1;
    }
  }

  const source = fromEnvCount > 0 ? 'env' : Object.keys(secrets).length > 0 ? 'file' : 'none';

  return {
    path: configPath,
    exists,
    source,
    secrets,
    config,
    parseError,
    warnings,
  };
}

/**
 * 只输出“哪些键已配置”的布尔信息，用于 --check（绝不输出值）。
 * @param {ReturnType<typeof loadConfig>} loaded
 */
export function describeSecrets(loaded) {
  return SECRET_KEYS.map((key) => ({ key, present: isNonEmptyString(loaded?.secrets?.[key]) }));
}

export default loadConfig;
