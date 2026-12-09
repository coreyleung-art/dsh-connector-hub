// GitHub Device Flow：启动与错误处理（轮询用假 fetch 覆盖 pending/token）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startDeviceFlow, pollDeviceToken } from '../lib/github-device-flow.js'

test('Device Flow 启动：解析 user_code / verification_uri', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ device_code: 'dev-1', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }),
  })
  const flow = await startDeviceFlow({ clientId: 'client-1', fetchImpl })
  assert.equal(flow.user_code, 'ABCD-1234')
  assert.equal(flow.verification_uri, 'https://github.com/login/device')
  assert.equal(flow.interval, 5)
})

test('Device Flow 启动：缺 client_id 明确报错', async () => {
  await assert.rejects(() => startDeviceFlow({ clientId: '' }), /GITHUB_OAUTH_CLIENT_ID/)
})

test('Device Flow 轮询：pending 后拿到 token', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return {
      ok: true,
      json: async () => (calls === 1 ? { error: 'authorization_pending' } : { access_token: 'token-1' }),
    }
  }
  const token = await pollDeviceToken({ clientId: 'client-1', deviceCode: 'dev-1', interval: 5, intervalMs: 1, timeoutMs: 30000, fetchImpl })
  assert.equal(token, 'token-1')
})
