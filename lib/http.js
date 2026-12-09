// 受限 HTTP 客户端：官方域名白名单、15s 超时、响应归一、token 脱敏。
// 设计原则：主机名只能来自 provider 内的常量表，参数只允许进入 path/query，禁止由参数拼 host。
export const DEFAULT_TIMEOUT_MS = 15_000;

// 唯一允许访问的主机名（常量表；provider 只能在此基础上拼 path）。
export const ALLOWED_HOSTS = Object.freeze([
  'api.github.com',
  'gitee.com',
  'api.tailscale.com',
  'api.dropboxapi.com',
]);

const USER_AGENT = 'connector-hub/1.0 (+dsh; node)';

// 常见 token 形态：命中即替换，避免任何错误消息/日志泄漏凭据。
const TOKEN_PATTERNS = Object.freeze([
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{10,}\b/g,
  /\btskey-[A-Za-z0-9_-]{10,}\b/g,
  /\bsl\.[A-Za-z0-9._-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
]);

/**
 * 把文本里的 token 脱敏：先按常见前缀模式替换，再按调用方传入的真实 secret 值替换。
 * @param {unknown} text 待脱敏文本
 * @param {Record<string,string>} [secrets] 真实 secret 表（只用于替换，绝不输出）
 * @returns {string}
 */
export function redact(text, secrets) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  for (const re of TOKEN_PATTERNS) out = out.replace(re, '***');
  if (secrets && typeof secrets === 'object') {
    for (const value of Object.values(secrets)) {
      if (typeof value !== 'string' || value.length < 6) continue;
      out = out.split(value).join('***');
    }
  }
  return out;
}

/**
 * 校验 URL：必须 https、主机在白名单内、不带内联凭据。
 * @param {string|URL} rawUrl
 * @returns {URL}
 */
export function assertAllowedUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new Error('URL 不合法（无法解析）');
  }
  if (url.protocol !== 'https:') throw new Error('只允许 https 请求');
  if (!ALLOWED_HOSTS.includes(url.hostname)) {
    throw new Error(`拒绝访问非白名单域名：${url.hostname}`);
  }
  if (url.username || url.password) throw new Error('URL 不得内联凭据');
  if (url.port && url.port !== '443') throw new Error('拒绝访问非标准端口');
  return url;
}

/**
 * 创建 http 函数（可注入 fetch，测试用假 fetch 打桩；生产用全局 fetch）。
 * @param {{ fetchImpl?: Function, timeoutMs?: number, secrets?: Record<string,string> }} [options]
 * @returns {(url: string, init?: RequestInit) => Promise<{status:number, ok:boolean, headers:Record<string,string>, text:string, json:() => any}>}
 */
export function createHttp(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const secrets = options.secrets && typeof options.secrets === 'object' ? options.secrets : {};

  if (typeof fetchImpl !== 'function') throw new Error('当前运行时不支持 fetch');

  return async function http(url, init = {}) {
    const target = assertAllowedUrl(url);
    const method = String(init.method || 'GET').toUpperCase();
    const headers = { 'user-agent': USER_AGENT, ...(init.headers || {}) };

    let res;
    try {
      res = await fetchImpl(target.href, {
        ...init,
        method,
        headers,
        // 禁止跟随重定向：避免 Authorization 被带到另一台主机。
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err && err.name ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）：${target.hostname}`);
      }
      const reason = redact(err?.cause?.code || err?.message || name || '未知错误', secrets);
      throw new Error(`网络请求失败：${target.hostname}（${reason}）`);
    }

    if (res.status >= 300 && res.status < 400) {
      throw new Error(`服务端返回重定向（HTTP ${res.status}），已拒绝跟随：${target.hostname}`);
    }

    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      throw new Error(`读取响应失败：${target.hostname}（${redact(err?.message, secrets)}）`);
    }

    const responseHeaders = {};
    for (const [key, value] of res.headers.entries()) responseHeaders[key.toLowerCase()] = value;

    return {
      status: res.status,
      ok: Boolean(res.ok),
      headers: responseHeaders,
      text,
      /** 解析 JSON；失败时抛归一化错误（不含 URL 查询串，避免 token 泄漏）。 */
      json() {
        try {
          return JSON.parse(text);
        } catch {
          throw new Error(`响应不是合法 JSON（HTTP ${res.status}）：${target.hostname}`);
        }
      },
    };
  };
}

// 默认实例（无注入，使用全局 fetch）。
export const http = createHttp();
export default http;
