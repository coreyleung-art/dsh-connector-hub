// 飞书一键创建应用（设备授权流）的单测：打桩 fetch，不联网。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  AGENT_ADDONS,
  buildLauncherUrl,
  beginFeishuRegistration,
  encodeAddons,
  pollFeishuRegistration,
  saveFeishuApp,
} from '../lib/feishu-onboard.js'

function fakeFetch(handler) {
  const calls = []
  const fetchImpl = async function (url, init) {
    calls.push({ url: String(url), init })
    const result = handler(url, init)
    return {
      status: result.status ?? 200,
      json: async () => result.body,
    }
  }
  fetchImpl.calls = calls
  return fetchImpl
}

test('begin：调用官方设备授权端点，返回可直接打开的落地页', async () => {
  const fetchImpl = fakeFetch(() => ({
    status: 200,
    body: {
      device_code: 'dev-123',
      user_code: 'ABCD-1234',
      verification_uri_complete: 'https://open.feishu.cn/page/launcher?user_code=ABCD-1234',
      expires_in: 3600,
      interval: 5,
    },
  }))
  const started = await beginFeishuRegistration({ fetchImpl })
  assert.equal(started.device_code, 'dev-123')
  assert.equal(started.user_code, 'ABCD-1234')
  assert.equal(started.expires_in, 3600)
  assert.equal(started.interval, 5)

  const call = fetchImpl.calls[0]
  assert.equal(call.url, 'https://accounts.feishu.cn/oauth/v1/app/registration')
  assert.match(call.init.body, /action=begin/)
  assert.match(call.init.body, /archetype=PersonalAgent/)

  const url = new URL(started.verification_url)
  assert.equal(url.searchParams.get('createOnly'), 'true')
  assert.equal(url.searchParams.get('from'), 'sdk')
  assert.ok(url.searchParams.get('addons') !== null, '默认应预置 addons')
  const addonsJson = JSON.parse(
    gunzipSync(Buffer.from(url.searchParams.get('addons').replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString('utf8'),
  )
  assert.ok(addonsJson.scopes.tenant.includes('im:message:send_as_bot'))
  assert.deepEqual(addonsJson.scopes.user, ['offline_access'])
})

test('begin：非飞书官方域名直接拒绝', async () => {
  await assert.rejects(
    () => beginFeishuRegistration({ host: 'evil.example', fetchImpl: fakeFetch(() => ({ body: {} })) }),
    /只允许飞书官方域名/,
  )
})

test('buildLauncherUrl：自定义应用名与 createOnly=false', () => {
  const url = new URL(buildLauncherUrl('https://open.feishu.cn/page/launcher?user_code=X', {
    appName: '我的助手',
    createOnly: false,
    addons: { scopes: { tenant: ['im:message:readonly'] } },
  }))
  assert.equal(url.searchParams.get('name'), '我的助手')
  assert.equal(url.searchParams.get('createOnly'), null)
  assert.ok(url.searchParams.get('addons') !== null)
})

test('poll：成功时返回 App 凭据', async () => {
  const fetchImpl = fakeFetch(() => ({
    status: 200,
    body: { client_id: 'cli_abc123', client_secret: 'secret-value-1234567890', user_info: { open_id: 'ou_x', tenant_brand: 'feishu' } },
  }))
  const result = await pollFeishuRegistration('dev-123', { fetchImpl })
  assert.equal(result.status, 'success')
  assert.equal(result.app_id, 'cli_abc123')
  assert.equal(result.app_secret, 'secret-value-1234567890')
  assert.equal(result.user_info.open_id, 'ou_x')
  assert.match(fetchImpl.calls[0].init.body, /action=poll/)
})

test('poll：authorization_pending / slow_down / denied / expired 的映射', async () => {
  const pending = await pollFeishuRegistration('d', {
    fetchImpl: fakeFetch(() => ({ status: 400, body: { error: 'authorization_pending' } })),
  })
  assert.equal(pending.status, 'pending')

  const slow = await pollFeishuRegistration('d', {
    fetchImpl: fakeFetch(() => ({ status: 400, body: { error: 'slow_down', interval: 5 } })),
  })
  assert.equal(slow.status, 'pending')
  assert.equal(slow.slow_down, true)
  assert.ok(slow.interval >= 10)

  const denied = await pollFeishuRegistration('d', {
    fetchImpl: fakeFetch(() => ({ status: 400, body: { error: 'access_denied' } })),
  })
  assert.equal(denied.status, 'denied')

  const expired = await pollFeishuRegistration('d', {
    fetchImpl: fakeFetch(() => ({ status: 400, body: { error: 'expired_token' } })),
  })
  assert.equal(expired.status, 'expired')
})

test('poll：device_code 非法直接拒绝', async () => {
  await assert.rejects(() => pollFeishuRegistration('', { fetchImpl: fakeFetch(() => ({ body: {} })) }), /不合法/)
  await assert.rejects(() => pollFeishuRegistration('x'.repeat(9000), { fetchImpl: fakeFetch(() => ({ body: {} })) }), /不合法/)
})

test('saveFeishuApp：原子写入并保留已有键，拒绝非法 App ID', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-onboard-'))
  const file = join(dir, 'dsh-feishu.json')
  try {
    const first = saveFeishuApp({ appId: 'cli_abc123', appSecret: 'secret-value-1234567890' }, { configFile: file })
    assert.equal(first.config_path, file)
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(parsed.appId, 'cli_abc123')
    assert.equal(parsed.appSecret, 'secret-value-1234567890')

    // 二次写入保留其它键
    const second = saveFeishuApp({ appId: 'cli_next', appSecret: 'another-secret-1234567890' }, { configFile: file })
    assert.equal(second.config_path, file)
    const merged = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(merged.appId, 'cli_next')

    assert.throws(() => saveFeishuApp({ appId: 'bad', appSecret: 'x'.repeat(20) }, { configFile: file }), /App ID 不合法/)
    assert.throws(() => saveFeishuApp({ appId: 'cli_ok', appSecret: 'short' }, { configFile: file }), /App Secret 不合法/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('AGENT_ADDONS / encodeAddons：形状与编码可逆', () => {
  const encoded = encodeAddons(AGENT_ADDONS)
  assert.ok(!encoded.includes('+') && !encoded.includes('/') && !encoded.includes('='), '必须是 base64url')
  const decoded = JSON.parse(gunzipSync(Buffer.from(encoded.replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString('utf8'))
  assert.deepEqual(decoded, JSON.parse(JSON.stringify(AGENT_ADDONS)))
})
