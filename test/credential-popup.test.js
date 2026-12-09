// 凭据 Broker 与 GitHub ephemeral 流程。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCredentialBroker } from '../lib/credential-broker.js'
import { specFor } from '../lib/credential-specs.js'
import { executeWithCredential } from '../index.js'

const SPEC = specFor('github')

test('Broker：request → list（无值）→ submit 解析', async () => {
  const broker = createCredentialBroker({ timeoutMs: 5000 })
  const promise = broker.request(SPEC)
  const list = broker.list()
  assert.equal(list.length, 1)
  assert.equal(list[0].connector, 'github')
  assert.equal(list[0].values, undefined)
  const result = broker.submit(list[0].id, { GITHUB_TOKEN: 'token-1' })
  assert.equal(result.ok, true)
  assert.deepEqual(await promise, { GITHUB_TOKEN: 'token-1' })
  assert.equal(broker.list().length, 0)
  broker.dispose()
})

test('Broker：cancel 拒绝，超时拒绝', async () => {
  const broker = createCredentialBroker({ timeoutMs: 80 })
  const promise = broker.request(SPEC)
  const id = broker.list()[0].id
  assert.equal(broker.cancel(id).ok, true)
  await assert.rejects(() => promise, /取消|CANCELLED/)
  const second = broker.request(SPEC)
  await assert.rejects(() => second, /超时|TIMEOUT/)
  broker.dispose()
})

test('GitHub：ephemeral 模式即使已有 token 也每次弹窗', async () => {
  const broker = createCredentialBroker({ timeoutMs: 5000 })
  const secrets = { GITHUB_TOKEN: 'saved-token' }
  let calls = 0
  const entry = {
    name: 'connector_github_whoami',
    async handler(_args, ctx) {
      calls += 1
      return { ok: true, token: ctx.secrets.GITHUB_TOKEN }
    },
  }
  const pending = executeWithCredential(entry, secrets, broker, {})
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(broker.list().length, 1, '每次调用都应请求弹窗')
  broker.submit(broker.list()[0].id, { GITHUB_TOKEN: 'typed-token' })
  const result = await pending
  assert.equal(result.token, 'typed-token')
  assert.equal(calls, 1)
  assert.equal(secrets.GITHUB_TOKEN, 'saved-token', '调用后应恢复原值')
  broker.dispose()
})
test('GitHub：缺 token 触发请求，提交后继续调用', async () => {
  const broker = createCredentialBroker({ timeoutMs: 5000 })
  const secrets = {}
  const entry = {
    name: 'connector_github_whoami',
    async handler(_args, ctx) {
      if (!ctx.secrets.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN')
      return { ok: true, login: 'octocat' }
    },
  }
  const pending = executeWithCredential(entry, secrets, broker, {})
  await new Promise((resolve) => setTimeout(resolve, 20))
  const id = broker.list()[0].id
  broker.submit(id, { GITHUB_TOKEN: 'token-2' })
  const result = await pending
  assert.equal(result.ok, true)
  assert.equal(result.login, 'octocat')
  assert.equal(secrets.GITHUB_TOKEN, undefined, '调用结束后应清理临时 token')
  broker.dispose()
})
