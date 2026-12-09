// M4 统一凭据存储 v2：迁移、profiles 写入/删除、轮换、refs 解析、掩码不泄值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteProfile, deleteProfileKeys, listStoreMasked, loadStore, markRotated, upsertProfile } from '../lib/credential-store.js'
import { loadConfig } from '../lib/config.js'

const SECRET = 'SUPER_SECRET_VALUE_1234567890'

function tempStore(initial) {
  const dir = mkdtempSync(join(tmpdir(), 'cred-store-'))
  const file = join(dir, 'credentials.json')
  if (initial !== undefined) writeFileSync(file, JSON.stringify(initial, null, 2), 'utf8')
  return { dir, file }
}

test('v1 扁平文件：按 secrets 读取，list 只回存在性', async () => {
  const { dir, file } = tempStore({ GITHUB_TOKEN: SECRET })
  try {
    const store = loadStore(file)
    assert.equal(store.version, 2)
    assert.equal(store.secrets.GITHUB_TOKEN, SECRET)
    const masked = await listStoreMasked(file)
    assert.deepEqual(masked.secrets, [{ key: 'GITHUB_TOKEN', label: 'GitHub 个人访问令牌', present: true }])
    assert.equal(JSON.stringify(masked).includes(SECRET), false, '掩码视图不得含值')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('写入 profile：值落盘、键校验、空值被忽略', async () => {
  const { dir, file } = tempStore()
  try {
    const result = upsertProfile(file, { profile: 'aliyun:prod', values: { ALIBABA_CLOUD_ACCESS_KEY_ID: SECRET, ALIBABA_CLOUD_ACCESS_KEY_SECRET: '', ALIBABA_CLOUD_REGION_ID: 'cn-hangzhou' } })
    assert.equal(result.ok, true)
    assert.deepEqual(result.keys.sort(), ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_REGION_ID'])

    const raw = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(raw.version, 2)
    assert.equal(raw.profiles['aliyun:prod'].ALIBABA_CLOUD_ACCESS_KEY_ID, SECRET)

    const masked = await listStoreMasked(file)
    assert.equal(masked.profiles.length, 1)
    assert.equal(masked.profiles[0].id, 'aliyun:prod')
    assert.equal(masked.profiles[0].needs_rotation, true)
    assert.equal(JSON.stringify(masked).includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('写入校验：非法 profile / 键 / 空值集合', () => {
  const { dir, file } = tempStore()
  try {
    assert.throws(() => upsertProfile(file, { profile: 'Bad Name', values: { A: 'x' } }), /vendor:name/)
    assert.throws(() => upsertProfile(file, { profile: 'aws:prod', values: { 'bad-key': 'x' } }), /变量名不合法/)
    assert.throws(() => upsertProfile(file, { profile: 'aws:prod', values: {} }), /至少需要一个非空变量/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('轮换与删除：age 归零、profile 移除后不再出现', async () => {
  const { dir, file } = tempStore()
  try {
    upsertProfile(file, { profile: 'aws:prod', values: { AWS_PROFILE: 'prod' } })
    const rotated = markRotated(file, 'aws:prod')
    assert.equal(rotated.ok, true)
    const after = await listStoreMasked(file)
    assert.equal(after.profiles[0].age_days, 0)
    assert.equal(after.profiles[0].needs_rotation, false)

    deleteProfile(file, 'aws:prod')
    const emptied = await listStoreMasked(file)
    assert.equal(emptied.profiles.length, 0)
    assert.equal(loadStore(file).profiles['aws:prod'], undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('refs：解析 INI 段/键与 JSON pointer，只回布尔', async () => {
  const { dir, file } = tempStore()
  try {
    const home = join(dir, 'home')
    mkdirSync(join(home, '.aws'), { recursive: true })
    writeFileSync(join(home, '.aws', 'credentials'), '[default]\naws_access_key_id = ' + SECRET + '\n', 'utf8')
    const write = {
      version: 2,
      secrets: {},
      profiles: {},
      refs: {
        AWS_ACCESS_KEY_ID: { source: 'file', path: '~/.aws/credentials', pointer: 'default/aws_access_key_id' },
        ALIYUN_AK: { source: 'file', path: '~/.aliyun/config.json', pointer: '/profiles/0/access_key_id' },
      },
      meta: {},
    }
    writeFileSync(file, JSON.stringify(write), 'utf8')
    mkdirSync(join(home, '.aliyun'), { recursive: true })
    writeFileSync(join(home, '.aliyun', 'config.json'), JSON.stringify({ profiles: [{ access_key_id: 'ak' }] }), 'utf8')
    // 让 ~ 指向临时 home：临时改 HOME 会污染并行测试，这里用绝对路径的等价副本
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    raw.refs.AWS_ACCESS_KEY_ID.path = join(home, '.aws', 'credentials')
    raw.refs.ALIYUN_AK.path = join(home, '.aliyun', 'config.json')
    writeFileSync(file, JSON.stringify(raw), 'utf8')

    const masked = await listStoreMasked(file)
    assert.equal(masked.refs.length, 2)
    assert.equal(masked.refs.find((item) => item.key === 'AWS_ACCESS_KEY_ID').resolved, true)
    assert.equal(masked.refs.find((item) => item.key === 'ALIYUN_AK').resolved, true)
    assert.equal(JSON.stringify(masked).includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('deleteProfileKeys：只删指定键；删空后 profile 移除', () => {
  const { dir, file } = tempStore()
  try {
    upsertProfile(file, { profile: 'telegram:default', values: { TELEGRAM_BOT_TOKEN: SECRET, TELEGRAM_CHAT_ID: '123', OTHER: 'x' } })
    const removed = deleteProfileKeys(file, 'telegram:default', ['TELEGRAM_CHAT_ID'])
    assert.equal(removed.removed, 1)
    assert.deepEqual(Object.keys(loadStore(file).profiles['telegram:default']).sort(), ['OTHER', 'TELEGRAM_BOT_TOKEN'])
    deleteProfileKeys(file, 'telegram:default', ['TELEGRAM_BOT_TOKEN', 'OTHER'])
    assert.equal(loadStore(file).profiles['telegram:default'], undefined)
    assert.throws(() => deleteProfileKeys(file, 'telegram:default', ['X']), /profile 不存在/)
    assert.throws(() => deleteProfileKeys(file, 'bad', ['X']), /profile 名不合法/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('v2 写回后 loadConfig 仍能读到 secrets（provider 不受影响）', () => {
  const { dir, file } = tempStore()
  try {
    upsertProfile(file, { profile: 'gitee:default', values: { GITEE_TOKEN: SECRET } })
    const store = loadStore(file)
    store.secrets.GITHUB_TOKEN = SECRET
    writeFileSync(file, JSON.stringify(store), 'utf8')
    const loaded = loadConfig({ credentialsFile: file, env: {} })
    assert.equal(loaded.secrets.GITHUB_TOKEN, SECRET)
    assert.equal(loaded.secrets.GITEE_TOKEN, undefined, 'profile 里的键不冒充 provider secret')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
