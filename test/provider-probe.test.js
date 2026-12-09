// SaaS 连接器连通性探测：成功/缺凭据/错误脱敏。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeProvider } from '../lib/provider-probe.js'

function fakeFetch(status, body) {
  return async function () {
    return { ok: status >= 200 && status < 300, status, json: async () => body }
  }
}

test('github：成功返回身份', async () => {
  const result = await probeProvider('github', { GITHUB_TOKEN: 'SUPER_SECRET_TOKEN' }, {
    fetchImpl: fakeFetch(200, { login: 'octocat', name: 'Octo' }),
  })
  assert.equal(result.ok, true)
  assert.equal(result.identity, 'octocat')
})

test('缺凭据：直接失败且不联网', async () => {
  const result = await probeProvider('dropbox', {}, { fetchImpl: async () => { throw new Error('不应调用') } })
  assert.equal(result.ok, false)
  assert.match(result.error, /DROPBOX_ACCESS_TOKEN/)
})

test('错误信息会脱敏密钥', async () => {
  const result = await probeProvider('github', { GITHUB_TOKEN: 'SUPER_SECRET_TOKEN' }, {
    fetchImpl: fakeFetch(401, { message: 'Bad token SUPER_SECRET_TOKEN' }),
  })
  assert.equal(result.ok, false)
  assert.equal(result.error.includes('SUPER_SECRET_TOKEN'), false)
  assert.match(result.error, /HTTP 401/)
})
