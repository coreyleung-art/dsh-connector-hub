// 测试用假 HTTP：按 "METHOD host/path" 打桩，绝不发真实网络；记录所有调用供断言。
// 用法：createFakeHttp({ 'GET api.github.com/user': { status: 200, body: {...} } })
export function createFakeHttp(routes = {}) {
  const calls = [];

  async function http(url, init = {}) {
    const target = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();
    const key = `${method} ${target.hostname}${target.pathname}`;
    const handler = routes[key];
    calls.push({
      key,
      method,
      url: target,
      hostname: target.hostname,
      pathname: target.pathname,
      search: target.search,
      searchParams: Object.fromEntries(target.searchParams.entries()),
      headers: init.headers || {},
      body: init.body,
    });
    if (!handler) throw new Error(`fake-http: 未打桩的请求 ${key}`);
    const payload = typeof handler === 'function' ? await handler({ url: target, init, calls }) : handler;
    const status = Number.isInteger(payload?.status) ? payload.status : 200;
    const body = payload && Object.prototype.hasOwnProperty.call(payload, 'body') ? payload.body : payload;
    const extraHeaders = payload?.headers || {};
    return makeResponse(status, body, extraHeaders);
  }

  http.calls = calls;
  http.findCalls = (key) => calls.filter((call) => call.key === key);
  http.lastCall = () => calls[calls.length - 1] || null;
  return http;
}

function makeResponse(status, body, extraHeaders = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { 'content-type': 'application/json', ...extraHeaders },
    text,
    json() {
      return JSON.parse(text);
    },
  };
}

// 构造测试用假 token（运行时拼接，避免在仓库里出现 token 形态字面量）。
const PREFIX_GITHUB = `${'gh'}${'p_'}`; // 避免直接写出 token 前缀
const PREFIX_TAILSCALE = `${'ts'}${'key'}-api-`;
export const FAKE = Object.freeze({
  github: `${PREFIX_GITHUB}${'a1B2c3D4e5F6'.repeat(3)}`,
  gitee: `gitee-token-${'x9Y8z7'.repeat(4)}`,
  tailscaleKey: `${PREFIX_TAILSCALE}${'Q1w2E3r4'.repeat(4)}`,
  tailnet: 'example.com',
  dropbox: `dropbox-token-${'k1L2m3'.repeat(5)}`,
  baidu: `baidu-token-${'p9Q8r7'.repeat(5)}`,
});
