// GitHub OAuth Device Flow（P1）：弹窗显示 user_code，Host 轮询换 token。
const CODE_URL = 'https://github.com/login/device/code'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'

function delay(ms, signal) {
  return new Promise(function (resolve, reject) {
    if (signal && signal.aborted) return reject(new Error('已取消'))
    const timer = setTimeout(function () {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() { clearTimeout(timer); reject(new Error('已取消')) }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

export async function startDeviceFlow(options = {}) {
  const clientId = String(options.clientId || '').trim()
  if (clientId === '') throw new Error('缺少 GITHUB_OAUTH_CLIENT_ID')
  const fetchImpl = options.fetchImpl || fetch
  const response = await fetchImpl(CODE_URL, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, scope: options.scope || 'repo read:user' }),
    signal: options.signal,
  })
  const body = await response.json().catch(function () { return {} })
  if (!response.ok || body.error) throw new Error('GitHub Device Flow 启动失败：' + String(body.error || response.status))
  return {
    device_code: String(body.device_code || ''),
    user_code: String(body.user_code || ''),
    verification_uri: String(body.verification_uri || 'https://github.com/login/device'),
    interval: Math.max(5, Number(body.interval) || 5),
    expires_in: Math.max(60, Number(body.expires_in) || 900),
  }
}

export async function pollDeviceToken(options = {}) {
  const clientId = String(options.clientId || '').trim()
  const deviceCode = String(options.deviceCode || '')
  if (clientId === '' || deviceCode === '') throw new Error('Device Flow 参数不完整')
  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = Math.min(900000, Math.max(30000, Number(options.timeoutMs) || 900000))
  const deadline = Date.now() + timeoutMs
  let interval = Math.max(5, Number(options.interval) || 5)
  while (Date.now() < deadline) {
    const waitMs = Number(options.intervalMs) > 0 ? Number(options.intervalMs) : interval * 1000
    await delay(waitMs, options.signal)
    const response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
      signal: options.signal,
    })
    const body = await response.json().catch(function () { return {} })
    if (body.access_token) return String(body.access_token)
    if (body.error === 'authorization_pending') continue
    if (body.error === 'slow_down') { interval += 5; continue }
    if (body.error === 'expired_token') throw new Error('授权码已过期，请重试')
    if (body.error === 'access_denied') throw new Error('用户拒绝了 GitHub 授权')
    throw new Error('GitHub Device Flow 失败：' + String(body.error || response.status))
  }
  throw new Error('GitHub 授权超时')
}
