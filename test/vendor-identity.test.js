// M6 厂商身份：解析各厂商输出，且模板必须存在、只读。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDENTITY_VENDORS, parseIdentity } from '../lib/vendor-identity.js'
import { COMMAND_TEMPLATES } from '../lib/scoped-exec.js'

test('身份模板：每个 vendor 的 templateId 都存在且只读', () => {
  for (const vendor of IDENTITY_VENDORS) {
    const commands = COMMAND_TEMPLATES[vendor.id] || []
    const template = commands.find((item) => item.id === vendor.templateId)
    assert.ok(template !== undefined, vendor.id + ' 缺身份模板：' + vendor.templateId)
    assert.equal(template.write, false, vendor.id + ' 身份命令必须只读')
  }
})

test('parseIdentity：AWS 提取账号与 ARN 用户，账号做掩码', () => {
  const result = parseIdentity('aws', JSON.stringify({ Account: '123456789012', Arn: 'arn:aws:iam::123456789012:user/deploy', UserId: 'AIDAXXXX' }))
  assert.equal(result.ok, true)
  assert.equal(result.fields.user, 'deploy')
  assert.ok(result.fields.account.includes('…'))
  assert.equal(result.fields.account.includes('123456789012'), false)
})

test('parseIdentity：Azure 提取订阅与用户', () => {
  const result = parseIdentity('az', JSON.stringify({ id: 'abcd-1234', name: 'prod-subscription', user: { name: 'dev@example.com' } }))
  assert.equal(result.ok, true)
  assert.equal(result.fields.account, 'prod-subscription')
  assert.equal(result.fields.user, 'dev@example.com')
})

test('parseIdentity：gcloud 取第一行账号；空输出视为未登录', () => {
  assert.equal(parseIdentity('gcloud', 'dev@example.com\nother@example.com\n').fields.user, 'dev@example.com')
  assert.equal(parseIdentity('gcloud', '   ').ok, false)
})

test('parseIdentity：阿里云 / 腾讯云 STS 输出', () => {
  const aliyun = parseIdentity('aliyun', JSON.stringify({ AccountId: '1234567890123456', Arn: 'acs:ram::1:user/ops' }))
  assert.equal(aliyun.ok, true)
  assert.equal(aliyun.fields.user, 'ops')
  assert.ok(aliyun.fields.account.includes('…'))
})

test('parseIdentity：非法 JSON 不抛错，返回可读原因', () => {
  const result = parseIdentity('aws', 'not json')
  assert.equal(result.ok, false)
  assert.match(result.note, /JSON/)
})

test('parseIdentity：GitHub 纯文本登录名', () => {
  const result = parseIdentity('gh', 'octocat\n')
  assert.equal(result.ok, true)
  assert.equal(result.fields.user, 'octocat')
})
