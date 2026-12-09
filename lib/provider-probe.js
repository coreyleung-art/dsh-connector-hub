/**
 * SaaS 连接器连通性测试（M18）：只读 whoami，不写任何数据。
 * 凭据来自 Host ctx.secrets；错误信息会把密钥值替换成 ***。
 */

const TIMEOUT_MS = 8000

function withTimeout() {
  const controller = new AbortController()
  const timer = setTimeout(function () { controller.abort() }, TIMEOUT_MS)
  return { controller: controller, timer: timer }
}

function redact(text, secrets) {
  let out = String(text || '')
  for (const value of Object.values(secrets || {})) {
    if (typeof value === 'string' && value.length >= 6) out = out.split(value).join('***')
  }
  return out.slice(0, 400)
}

export async function probeProvider(id, secrets, options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch
  const startedAt = Date.now()
  const { controller, timer } = withTimeout()
  try {
    let response
    let identity = ''
    if (id === 'github') {
      if (!secrets.GITHUB_TOKEN) return { ok: false, error: '缺少 GITHUB_TOKEN', identity: '', latency_ms: 0 }
      response = await fetchImpl('https://api.github.com/user', {
        headers: { authorization: 'Bearer ' + secrets.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'connector-hub' },
        signal: controller.signal,
      })
      if (response.ok) {
        const body = await response.json()
        identity = String(body.login || body.name || '')
      }
    } else if (id === 'gitee') {
      if (!secrets.GITEE_TOKEN) return { ok: false, error: '缺少 GITEE_TOKEN', identity: '', latency_ms: 0 }
      response = await fetchImpl('https://gitee.com/api/v5/user?access_token=' + encodeURIComponent(secrets.GITEE_TOKEN), {
        headers: { 'user-agent': 'connector-hub' }, signal: controller.signal,
      })
      if (response.ok) {
        const body = await response.json()
        identity = String(body.login || body.name || '')
      }
    } else if (id === 'tailscale') {
      if (!secrets.TAILSCALE_API_KEY || !secrets.TAILSCALE_TAILNET) {
        return { ok: false, error: '缺少 TAILSCALE_API_KEY / TAILSCALE_TAILNET', identity: '', latency_ms: 0 }
      }
      const auth = 'Basic ' + Buffer.from(secrets.TAILSCALE_API_KEY + ':').toString('base64')
      response = await fetchImpl('https://api.tailscale.com/api/v2/tailnet/' + encodeURIComponent(secrets.TAILSCALE_TAILNET) + '/devices?limit=1', {
        headers: { authorization: auth }, signal: controller.signal,
      })
      if (response.ok) identity = String(secrets.TAILSCALE_TAILNET)
    } else if (id === 'baidu') {
      if (!secrets.BAIDU_ACCESS_TOKEN) return { ok: false, error: '缺少 BAIDU_ACCESS_TOKEN', identity: '', latency_ms: 0 }
      response = await fetchImpl('https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo&access_token=' + encodeURIComponent(secrets.BAIDU_ACCESS_TOKEN), {
        headers: { 'user-agent': 'connector-hub' }, signal: controller.signal,
      })
      if (response.ok) {
        const body = await response.json()
        if (body && body.errno !== undefined && body.errno !== 0) {
          return { ok: false, error: '百度网盘 errno ' + String(body.errno), identity: '', latency_ms: Date.now() - startedAt }
        }
        identity = String(body.netdisk_name || body.baidu_name || '')
      }
    } else if (id === 'dropbox') {
      if (!secrets.DROPBOX_ACCESS_TOKEN) return { ok: false, error: '缺少 DROPBOX_ACCESS_TOKEN', identity: '', latency_ms: 0 }
      response = await fetchImpl('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST', headers: { authorization: 'Bearer ' + secrets.DROPBOX_ACCESS_TOKEN, 'content-type': 'application/json' }, body: 'null',
        signal: controller.signal,
      })
      if (response.ok) {
        const body = await response.json()
        identity = String(body.email || body.name && body.name.display_name || '')
      }
    } else {
      return { ok: false, error: '未知连接器：' + String(id), identity: '', latency_ms: 0 }
    }
    const latency = Date.now() - startedAt
    if (response.ok) return { ok: true, identity: identity, latency_ms: latency, error: '' }
    let detail = 'HTTP ' + String(response.status)
    try {
      const body = await response.json()
      detail += '：' + String(body.message || body.error_description || body.error_summary || '')
    } catch (error) { void error }
    return { ok: false, error: redact(detail, secrets), identity: '', latency_ms: latency }
  } catch (error) {
    return {
      ok: false,
      error: error && error.name === 'AbortError' ? '超时（' + String(TIMEOUT_MS) + 'ms）' : redact(error && error.message ? error.message : '请求失败', secrets),
      identity: '',
      latency_ms: Date.now() - startedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}
