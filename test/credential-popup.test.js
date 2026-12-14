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

test('GitHub：已有 token 时直接调用，不弹窗', async () => {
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
  const result = await executeWithCredential(entry, secrets, broker, {})
  assert.equal(broker.list().length, 0, '已有 token 不应弹窗')
  assert.equal(result.token, 'saved-token')
  assert.equal(calls, 1)
  assert.equal(secrets.GITHUB_TOKEN, 'saved-token')
  broker.dispose()
})

test('GitHub：缺 token 未配置错误不弹窗，返回可读失败', async () => {
  const broker = createCredentialBroker({ timeoutMs: 5000 })
  const secrets = {}
  const entry = {
    name: 'connector_github_whoami',
    async handler(_args, ctx) {
      if (!ctx.secrets.GITHUB_TOKEN) throw new Error('未配置 GITHUB_TOKEN，匿名模式无法识别当前账号')
      return { ok: true, login: 'octocat' }
    },
  }
  const result = await executeWithCredential(entry, secrets, broker, {})
  assert.equal(broker.list().length, 0, '未配置错误不应触发弹窗')
  assert.equal(result.ok, false)
  assert.match(result.error, /未配置 GITHUB_TOKEN/)
  broker.dispose()
})

test('GitHub：401 认证失败触发弹窗，提交后重试', async () => {
  const broker = createCredentialBroker({ timeoutMs: 5000 })
  const secrets = { GITHUB_TOKEN: 'expired-token' }
  let calls = 0
  const entry = {
    name: 'connector_github_whoami',
    async handler(_args, ctx) {
      calls += 1
      if (calls === 1) throw new Error('GitHub 查询当前用户失败（HTTP 401）')
      return { ok: true, token: ctx.secrets.GITHUB_TOKEN }
    },
  }
  const pending = executeWithCredential(entry, secrets, broker, {})
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(broker.list().length, 1, '401 应触发弹窗')
  broker.submit(broker.list()[0].id, { GITHUB_TOKEN: 'new-token' })
  const result = await pending
  assert.equal(result.ok, true)
  assert.equal(result.token, 'new-token')
  assert.equal(calls, 2)
  broker.dispose()
})
