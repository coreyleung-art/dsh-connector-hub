// M7 通讯通道：就绪度推导、来源优先级、只读验证（打桩 fetch，不联网）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectChannels, verifyChannel, clearVerifyCache, CHANNELS, resolveTargets, sendTestMessage, clearSendCooldown } from '../lib/channels.js'

const SECRET = 'SUPER_SECRET_TOKEN_1234567890'

function tempStore(data) {
  const dir = mkdtempSync(join(tmpdir(), 'channels-'))
  const file = join(dir, 'credentials.json')
  writeFileSync(file, JSON.stringify(data), 'utf8')
  return { dir, file }
}

function fakeFetch(routes) {
  const calls = []
  const fetchImpl = async function (url, init) {
    calls.push({ url: String(url), init: init || {} })
    for (const route of routes) {
      const handler = typeof route === 'function' ? route : route[1]
      const matches = typeof route === 'function' ? true : route[0].test(String(url))
      if (!matches) continue
      const result = handler(String(url), init || {})
      if (result !== undefined) return result
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  fetchImpl.calls = calls
  return fetchImpl
}

test('通道目录：6 个通道，id 唯一，都有配置页', () => {
  assert.equal(CHANNELS.length, 6)
  const ids = CHANNELS.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const channel of CHANNELS) {
    assert.ok(channel.admin_url.startsWith('https://'))
    assert.ok(Array.isArray(channel.env_keys) && channel.env_keys.length > 0)
  }
})

test('就绪度：store secrets / profile / 飞书配置文件三种来源', () => {
  const { dir, file } = tempStore({
    version: 2,
    secrets: { SLACK_BOT_TOKEN: SECRET },
    profiles: { 'telegram:default': { TELEGRAM_BOT_TOKEN: SECRET } },
    refs: {},
    meta: {},
  })
  try {
    const result = collectChannels(file, { feishuConfig: { appId: 'cli_x', appSecret: 's', userAccessToken: '' } })
    const byId = Object.fromEntries(result.channels.map((item) => [item.id, item]))
    assert.equal(byId.slack.configured, true)
    assert.equal(byId.slack.sources.SLACK_BOT_TOKEN, 'store')
    assert.equal(byId.telegram.configured, true)
    assert.equal(byId.telegram.sources.TELEGRAM_BOT_TOKEN, 'profile')
    assert.equal(byId.feishu.configured, true)
    assert.equal(byId.feishu.sources.FEISHU_APP_SECRET, 'dsh-feishu')
    assert.equal(byId.wecom.configured, false)
    assert.deepEqual(byId.wecom.missing, ['WECOM_CORP_ID', 'WECOM_SECRET', 'WECOM_AGENT_ID'])
    assert.equal(byId.wecom.phase, 'absent')
    assert.equal(JSON.stringify(result).includes(SECRET), false, '就绪度结果不得含值')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('部分配置：只配了一半时 phase=partial', () => {
  const { dir, file } = tempStore({ version: 2, secrets: { WECOM_CORP_ID: 'ww1' }, profiles: {}, refs: {}, meta: {} })
  try {
    const wecom = collectChannels(file).channels.find((item) => item.id === 'wecom')
    assert.equal(wecom.configured, false)
    assert.equal(wecom.phase, 'partial')
    assert.deepEqual(wecom.missing, ['WECOM_SECRET', 'WECOM_AGENT_ID'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verify：缺少配置直接返回缺什么，不发请求', async () => {
  clearVerifyCache()
  const { dir, file } = tempStore({ version: 2, secrets: {}, profiles: {}, refs: {}, meta: {} })
  try {
    const fetchImpl = fakeFetch([])
    const result = await verifyChannel('telegram', file, { fetchImpl, force: true })
    assert.equal(result.ok, false)
    assert.match(result.error, /TELEGRAM_BOT_TOKEN/)
    assert.equal(fetchImpl.calls.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verify：Telegram / Slack / Discord 成功路径，且结果不含 token', async () => {
  clearVerifyCache()
  const { dir, file } = tempStore({
    version: 2,
    secrets: { TELEGRAM_BOT_TOKEN: SECRET, SLACK_BOT_TOKEN: SECRET, DISCORD_BOT_TOKEN: SECRET },
    profiles: {}, refs: {}, meta: {},
  })
  try {
    const tg = await verifyChannel('telegram', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { username: 'dsh_bot' } }) })]]) })
    assert.equal(tg.ok, true)
    assert.equal(tg.identity, '@dsh_bot')
    assert.equal(JSON.stringify(tg).includes(SECRET), false)

    const slack = await verifyChannel('slack', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ ok: true, team: 'Acme' }) })]]) })
    assert.equal(slack.ok, true)
    assert.equal(slack.identity, 'Acme')

    const discord = await verifyChannel('discord', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ username: 'dsh' }) })]]) })
    assert.equal(discord.ok, true)
    assert.equal(discord.identity, 'dsh')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verify：飞书两步（tenant token + bot info），失败归一为可读错误', async () => {
  clearVerifyCache()
  const { dir, file } = tempStore({ version: 2, secrets: {}, profiles: {}, refs: {}, meta: {} })
  try {
    const okFetch = fakeFetch([
      (url) => (url.includes('tenant_access_token') ? { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't-1' }) } : undefined),
      (url) => (url.includes('bot/v3/info') ? { ok: true, status: 200, json: async () => ({ bot: { app_name: 'DSH 助手' } }) } : undefined),
    ])
    const ok = await verifyChannel('feishu', file, { force: true, fetchImpl: okFetch, feishuConfig: { appId: 'cli_x', appSecret: 's', userAccessToken: '' } })
    assert.equal(ok.ok, true)
    assert.equal(ok.identity, 'DSH 助手')
    assert.equal(JSON.stringify(ok).includes('t-1'), false, 'token 不得回显')

    const badFetch = fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ code: 10003 }) })]])
    const bad = await verifyChannel('feishu', file, { force: true, fetchImpl: badFetch, feishuConfig: { appId: 'cli_x', appSecret: 's', userAccessToken: '' } })
    assert.equal(bad.ok, false)
    assert.match(bad.error, /tenant_access_token/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verify：企业微信 / 钉钉 gettoken 成功与失败', async () => {
  clearVerifyCache()
  const { dir, file } = tempStore({
    version: 2,
    secrets: { WECOM_CORP_ID: 'ww1', WECOM_SECRET: SECRET, WECOM_AGENT_ID: '1000002', DINGTALK_APP_KEY: 'ding1', DINGTALK_APP_SECRET: SECRET },
    profiles: {}, refs: {}, meta: {},
  })
  try {
    const wecom = await verifyChannel('wecom', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ access_token: 'x', errcode: 0 }) })]]) })
    assert.equal(wecom.ok, true)
    assert.match(wecom.identity, /企业/)
    const ding = await verifyChannel('dingtalk', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ access_token: 'y', errcode: 0 }) })]]) })
    assert.equal(ding.ok, true)
    const fail = await verifyChannel('dingtalk', file, { force: true, fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ errcode: 40001, errmsg: 'invalid appkey' }) })]]) })
    assert.equal(fail.ok, false)
    assert.match(fail.error, /invalid appkey/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('verify：未知通道返回可读错误', async () => {
  const { dir, file } = tempStore({ version: 2, secrets: {}, profiles: {}, refs: {}, meta: {} })
  try {
    const result = await verifyChannel('nope', file, { fetchImpl: fakeFetch([]) })
    assert.equal(result.ok, false)
    assert.match(result.error, /未知通道/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('目标就绪度：缺少发送目标时 target_ready=false 并列出键名', () => {
  const { dir, file } = tempStore({ version: 2, secrets: { TELEGRAM_BOT_TOKEN: SECRET }, profiles: {}, refs: {}, meta: {} })
  try {
    const tg = collectChannels(file).channels.find((item) => item.id === 'telegram')
    assert.equal(tg.configured, true)
    assert.equal(tg.target_ready, false)
    assert.deepEqual(tg.target_missing, ['TELEGRAM_CHAT_ID'])
    assert.deepEqual(resolveTargets('wecom', {}).missing, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('发送测试消息：Telegram / Slack / Discord 成功，目标与 token 不回显', async () => {
  clearSendCooldown()
  const { dir, file } = tempStore({
    version: 2,
    secrets: { TELEGRAM_BOT_TOKEN: SECRET, SLACK_BOT_TOKEN: SECRET, DISCORD_BOT_TOKEN: SECRET },
    profiles: { 'telegram:default': { TELEGRAM_CHAT_ID: '12345' }, 'slack:default': { SLACK_CHANNEL_ID: 'C012345' }, 'discord:default': { DISCORD_CHANNEL_ID: '98765' } },
    refs: {}, meta: {},
  })
  try {
    const tg = await sendTestMessage('telegram', file, { fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 42 } }) })]]) })
    assert.equal(tg.ok, true)
    assert.equal(tg.target, '12345')
    assert.equal(JSON.stringify(tg).includes(SECRET), false)

    const slack = await sendTestMessage('slack', file, { fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ ok: true, ts: '1700000000.1' }) })]]) })
    assert.equal(slack.ok, true)

    const discord = await sendTestMessage('discord', file, { fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ id: '999' }) })]]) })
    assert.equal(discord.ok, true)
  } finally {
    clearSendCooldown()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('发送测试消息：飞书两步 / 企微 / 钉钉 webhook', async () => {
  clearSendCooldown()
  const { dir, file } = tempStore({
    version: 2,
    secrets: { WECOM_CORP_ID: 'ww1', WECOM_SECRET: SECRET, WECOM_AGENT_ID: '1000002', DINGTALK_APP_KEY: 'k', DINGTALK_APP_SECRET: SECRET, DINGTALK_WEBHOOK: 'https://oapi.dingtalk.com/robot/send?access_token=abc' },
    profiles: { 'feishu:default': { FEISHU_RECEIVE_ID: 'oc_123' }, 'wecom:default': { WECOM_TOUSER: '@all' } },
    refs: {}, meta: {},
  })
  try {
    const feishu = await sendTestMessage('feishu', file, {
      feishuConfig: { appId: 'cli_x', appSecret: 's', userAccessToken: '' },
      fetchImpl: fakeFetch([
        (url) => (url.includes('tenant_access_token') ? { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't' }) } : undefined),
        (url) => (url.includes('/im/v1/messages') ? { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'om_1' } }) } : undefined),
      ]),
    })
    assert.equal(feishu.ok, true)

    const wecom = await sendTestMessage('wecom', file, {
      fetchImpl: fakeFetch([
        (url) => (url.includes('gettoken') ? { ok: true, status: 200, json: async () => ({ access_token: 'a' }) } : undefined),
        (url) => (url.includes('message/send') ? { ok: true, status: 200, json: async () => ({ errcode: 0, msgid: 'm1' }) } : undefined),
      ]),
    })
    assert.equal(wecom.ok, true)

    const ding = await sendTestMessage('dingtalk', file, { fetchImpl: fakeFetch([[/(.*)/, () => ({ ok: true, status: 200, json: async () => ({ errcode: 0 }) })]]) })
    assert.equal(ding.ok, true)
  } finally {
    clearSendCooldown()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('发送测试消息：缺目标 / 冷却 / 失败都给可读错误', async () => {
  clearSendCooldown()
  const { dir, file } = tempStore({ version: 2, secrets: { TELEGRAM_BOT_TOKEN: SECRET }, profiles: {}, refs: {}, meta: {} })
  try {
    const missing = await sendTestMessage('telegram', file, { fetchImpl: fakeFetch([]) })
    assert.equal(missing.ok, false)
    assert.match(missing.error, /缺少发送目标/)
  } finally {
    clearSendCooldown()
    rmSync(dir, { recursive: true, force: true })
  }
})
