// M3 凭据发现：只读、只出名字、绝不返回值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverCredentials, scanEnv, VENDORS } from '../lib/credential-discovery.js'

const SECRET = 'SUPER_SECRET_VALUE_1234567890'

function makeHome() {
  const home = mkdtempSync(join(tmpdir(), 'cred-home-'))
  mkdirSync(join(home, '.aws'), { recursive: true })
  writeFileSync(join(home, '.aws', 'credentials'), [
    '[default]',
    'aws_access_key_id = ' + SECRET,
    'aws_secret_access_key = ' + SECRET,
    '[prod]',
    'aws_access_key_id = ' + SECRET,
  ].join('\n'), 'utf8')
  writeFileSync(join(home, '.aws', 'config'), '[profile default]\nregion = us-east-1\n', 'utf8')
  mkdirSync(join(home, '.aliyun'), { recursive: true })
  writeFileSync(join(home, '.aliyun', 'config.json'), JSON.stringify({ profiles: [{ name: 'default' }, { name: 'test' }] }), 'utf8')
  mkdirSync(join(home, '.tccli'), { recursive: true })
  writeFileSync(join(home, '.tccli', 'default.json'), JSON.stringify({ secretId: SECRET }), 'utf8')
  mkdirSync(join(home, '.kube'), { recursive: true })
  writeFileSync(join(home, '.kube', 'config'), [
    'contexts:',
    '- context:',
    '    cluster: c1',
    '    user: u1',
    '  name: ctx-a',
    '- context:',
    '    cluster: c2',
    '    user: u2',
    '  name: ctx-b',
    'current-context: ctx-a',
  ].join('\n'), 'utf8')
  mkdirSync(join(home, '.docker'), { recursive: true })
  writeFileSync(join(home, '.docker', 'config.json'), JSON.stringify({ auths: { 'ghcr.io': {}, 'registry.example.com': {} } }), 'utf8')
  mkdirSync(join(home, '.dsh'), { recursive: true })
  writeFileSync(join(home, '.dsh', 'dsh-feishu.json'), JSON.stringify({ appId: SECRET, appSecret: SECRET, userAccessToken: SECRET }), 'utf8')
  return home
}

test('scanEnv：只判断存在/为空，不保留值', () => {
  const result = scanEnv({ A: 'x', B: '' }, ['A', 'B', 'C'])
  assert.deepEqual(result, [
    { key: 'A', label: '', present: true, empty: false },
    { key: 'B', label: '', present: true, empty: true },
    { key: 'C', label: '', present: false, empty: false },
  ])
  assert.equal(JSON.stringify(result).includes('"x"'), false)
})

test('发现：profile / context / 变量名齐全，且返回值里没有凭据值', async () => {
  const home = makeHome()
  try {
    const result = await discoverCredentials({ homeDir: home, env: { AWS_ACCESS_KEY_ID: SECRET, AWS_REGION: '' } })
    const serialized = JSON.stringify(result)
    assert.equal(serialized.includes(SECRET), false, '发现结果不得包含任何凭据值')

    const aws = result.vendors.find((vendor) => vendor.id === 'aws')
    assert.equal(aws.files.find((file) => file.path === '~/.aws/credentials').exists, true)
    assert.deepEqual(aws.files.find((file) => file.path === '~/.aws/credentials').profiles, ['default', 'prod'])
    assert.deepEqual(aws.files.find((file) => file.path === '~/.aws/config').profiles, ['profile default'])
    assert.equal(aws.env.find((item) => item.key === 'AWS_ACCESS_KEY_ID').present, true)
    assert.equal(aws.env.find((item) => item.key === 'AWS_REGION').empty, true)

    const aliyun = result.vendors.find((vendor) => vendor.id === 'aliyun')
    assert.deepEqual(aliyun.files[0].profiles, ['default', 'test'])

    const tencent = result.vendors.find((vendor) => vendor.id === 'tencent')
    assert.deepEqual(tencent.files[0].profiles, ['default'])

    const kube = result.vendors.find((vendor) => vendor.id === 'kube')
    assert.deepEqual(kube.files[0].profiles, ['ctx-a', 'ctx-b'])

    const docker = result.vendors.find((vendor) => vendor.id === 'docker')
    assert.equal(docker.files[0].entries, 2)

    const feishu = result.vendors.find((vendor) => vendor.id === 'feishu')
    assert.deepEqual(feishu.files[0].profiles, ['appId', 'appSecret', 'userAccessToken'])

    assert.ok(result.counts.with_files >= 5)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('发现：缺失文件只标记不存在，不报错', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cred-empty-'))
  try {
    const result = await discoverCredentials({ homeDir: home, env: {} })
    assert.equal(result.ok, true)
    const gcp = result.vendors.find((vendor) => vendor.id === 'gcp')
    assert.equal(gcp.files.every((file) => file.exists === false), true)
    assert.equal(result.counts.with_files, 0)
    assert.equal(result.counts.env_present, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('发现：超过 1MB 的凭据文件跳过读取', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cred-big-'))
  try {
    mkdirSync(join(home, '.aws'), { recursive: true })
    writeFileSync(join(home, '.aws', 'credentials'), '[default]\n' + 'x'.repeat(1024 * 1024 + 10), 'utf8')
    const result = await discoverCredentials({ homeDir: home, env: {} })
    const aws = result.vendors.find((vendor) => vendor.id === 'aws')
    const file = aws.files.find((item) => item.path === '~/.aws/credentials')
    assert.equal(file.exists, true)
    assert.match(file.note, /文件过大/)
    assert.deepEqual(file.profiles, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('目录清单：厂商规格只列出白名单路径', () => {
  for (const vendor of VENDORS) {
    for (const file of vendor.files) {
      assert.ok(file.path.startsWith('~/'), vendor.id + ' 只允许 home 下的白名单路径')
      assert.ok(file.path.indexOf('..') < 0, vendor.id + ' 不允许路径穿越')
    }
  }
})
