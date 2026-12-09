// 飞书用户身份授权（OAuth）单测：打桩 fetch，不联网；配置写到临时文件。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  beginFeishuUserAuthorization,
  clearFeishuAuthPending,
  completeFeishuUserAuthorization,
  readFeishuState,
} from '../lib/feishu-oauth.js'

function tempConfig(extra) {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-oauth-'))
  const file = join(dir, 'dsh-feishu.json')
  writeFileSync(file, JSON.stringify(Object.assign({ appId: 'cli_abc123', appSecret: 'secret-value-1234567890' }, extra || {})), 'utf8')
  return { dir, file }
}

test('begin：生成带 client_id / redirect_uri / state 的授权链接', () => {
  clearFeishuAuthPending()
  const { dir, file } = tempConfig()
  try {
    const started = beginFeishuUserAuthorization({ configFile: file, redirectUri: 'http://127.0.0.1:60459/connector-hub/feishu/oauth/callback' })
    const url = new URL(started.authorize_url)
    assert.equal(url.origin + url.pathname, 'https://open.feishu.cn/open-apis/authen/v1/authorize')
    assert.equal(url.searchParams.get('client_id'), 'cli_abc123')
    assert.equal(url.searchParams.get('response_type'), 'code')
    assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:60459/connector-hub/feishu/oauth/callback')
    assert.equal(url.searchParams.get('scope'), 'offline_access')
    assert.match(started.state, /^[0-9a-f]{32}$/)
    assert.equal(url.searchParams.get('state'), started.state)
  } finally {
    clearFeishuAuthPending()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('begin：没有 App ID 时拒绝发起授权', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-oauth-'))
  const file = join(dir, 'dsh-feishu.json')
  writeFileSync(file, JSON.stringify({ appId: '', appSecret: '' }), 'utf8')
  try {
    assert.throws(() => beginFeishuUserAuthorization({ configFile: file, redirectUri: 'http://127.0.0.1:1/cb' }), /还没有 App ID/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('complete：校验 state、换取 token 并写回配置', async () => {
  clearFeishuAuthPending()
  const { dir, file } = tempConfig({ scope: 'offline_access' })
  try {
    const started = beginFeishuUserAuthorization({ configFile: file, redirectUri: 'http://127.0.0.1:60459/cb' })
    const fetchImpl = async (url, init) => {
      assert.equal(String(url), 'https://open.feishu.cn/open-apis/authen/v2/oauth/token')
      const body = JSON.parse(init.body)
      assert.equal(body.grant_type, 'authorization_code')
      assert.equal(body.client_id, 'cli_abc123')
      assert.equal(body.redirect_uri, 'http://127.0.0.1:60459/cb')
      return { status: 200, json: async () => ({ code: 0, access_token: 'u-at-1', refresh_token: 'u-rt-1', expires_in: 7200, refresh_token_expires_in: 2592000, scope: 'offline_access' }) }
    }
    const result = await completeFeishuUserAuthorization({ configFile: file, code: 'code-1', state: started.state, fetchImpl })
    assert.equal(result.ok, true)
    assert.equal(result.config_path, file)

    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.userAccessToken, 'u-at-1')
    assert.equal(saved.userRefreshToken, 'u-rt-1')
    assert.ok(saved.userTokenExpiresAt > Date.now())
    assert.equal(saved.scope, 'offline_access')
    assert.match(saved.tokenUpdatedAt, /^\d{4}-\d{2}-\d{2}T/)

    const state = readFeishuState({ configFile: file })
    assert.equal(state.configured, true)
    assert.equal(state.authorized, true)
    assert.equal(state.app_id_masked.includes('cli_abc'), true)
  } finally {
    clearFeishuAuthPending()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('complete：state 不匹配或缺失时拒绝', async () => {
  clearFeishuAuthPending()
  const { dir, file } = tempConfig()
  try {
    const started = beginFeishuUserAuthorization({ configFile: file, redirectUri: 'http://127.0.0.1:1/cb' })
    const mismatch = await completeFeishuUserAuthorization({ configFile: file, code: 'c', state: 'deadbeef', fetchImpl: async () => { throw new Error('should not fetch') } })
    assert.equal(mismatch.ok, false)
    assert.match(mismatch.message, /state/)

    const missing = await completeFeishuUserAuthorization({ configFile: file, code: '', state: started.state, fetchImpl: async () => { throw new Error('should not fetch') } })
    assert.equal(missing.ok, false)
    assert.match(missing.message, /code/)
  } finally {
    clearFeishuAuthPending()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('complete：飞书返回错误时给出可读原因，且不写 token', async () => {
  clearFeishuAuthPending()
  const { dir, file } = tempConfig()
  try {
    const started = beginFeishuUserAuthorization({ configFile: file, redirectUri: 'http://127.0.0.1:1/cb' })
    const result = await completeFeishuUserAuthorization({
      configFile: file,
      code: 'bad',
      state: started.state,
      fetchImpl: async () => ({ status: 400, json: async () => ({ code: 20001, msg: 'invalid code' }) }),
    })
    assert.equal(result.ok, false)
    assert.match(result.message, /invalid code/)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.userAccessToken, undefined)
  } finally {
    clearFeishuAuthPending()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readFeishuState：过期 token 不算已授权', () => {
  const { dir, file } = tempConfig({ userAccessToken: 'u', userTokenExpiresAt: Date.now() - 1000 })
  try {
    const state = readFeishuState({ configFile: file })
    assert.equal(state.configured, true)
    assert.equal(state.authorized, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
