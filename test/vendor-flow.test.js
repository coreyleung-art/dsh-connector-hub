// M8 云厂商闭环：阶段推导、档案就绪、指令透传。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildVendorFlows } from '../lib/vendor-flow.js'

const SECRET = 'SUPER_SECRET_VALUE_1234567890'

function tempStore(data) {
  const dir = mkdtempSync(join(tmpdir(), 'vendor-flow-'))
  const file = join(dir, 'credentials.json')
  writeFileSync(file, JSON.stringify(data), 'utf8')
  return { dir, file }
}

function toolkit(cli) {
  return { cli: cli }
}

test('闭环阶段：未安装 / 已装未登录 / 已登录 / 就绪', () => {
  const { dir, file } = tempStore({ version: 2, secrets: {}, profiles: {}, refs: {}, meta: {} })
  try {
    const data = buildVendorFlows({
      storeFile: file,
      toolkit: toolkit([
        { id: 'aws', name: 'AWS CLI', install: 'x', authHint: 'y', docs: 'https://docs.aws.amazon.com/cli/', configPaths: [], envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], detected: { installed: false } },
        { id: 'az', name: 'Azure CLI', install: 'x', authHint: 'y', docs: 'https://learn.microsoft.com/cli/azure/', configPaths: [], envKeys: [], detected: { installed: true, auth: { status: 'needs_login' } } },
        { id: 'gcloud', name: 'GCP', install: 'x', authHint: 'y', docs: 'https://cloud.google.com/sdk/docs', configPaths: [], envKeys: [], detected: { installed: true, auth: { status: 'authenticated' }, reach: { status: 'reachable' } } },
      ]),
      identities: { vendors: [{ id: 'gcloud', label: 'GCP', ok: true, fields: { user: 'dev@example.com' }, note: '', checked_at: '' }] },
    })
    const byId = Object.fromEntries(data.vendors.map((item) => [item.id, item]))
    assert.equal(byId.aws.phase, 'absent')
    assert.equal(byId.az.phase, 'needs_login')
    assert.equal(byId.gcloud.phase, 'ready')
    assert.equal(byId.aws.instructions.install, 'x')
    assert.equal(byId.aws.instructions.docs.startsWith('https://'), true)
    assert.equal(JSON.stringify(data).includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('档案就绪：必填键齐全才算 ready，可选键不阻塞', () => {
  const { dir, file } = tempStore({
    version: 2,
    secrets: {},
    profiles: { 'aws:default': { AWS_ACCESS_KEY_ID: SECRET, AWS_SECRET_ACCESS_KEY: SECRET, AWS_REGION: 'us-east-1' } },
    refs: {}, meta: {},
  })
  try {
    const data = buildVendorFlows({
      storeFile: file,
      toolkit: toolkit([{ id: 'aws', name: 'AWS', install: 'x', authHint: 'y', docs: 'https://docs.aws.amazon.com/cli/', configPaths: ['~/.aws/credentials'], envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION'] /* REGION 视为可选 */, detected: { installed: true, auth: { status: 'authenticated' }, reach: { status: 'reachable' } } }]),
      identities: { vendors: [] },
    })
    const aws = data.vendors.find((item) => item.id === 'aws')
    assert.equal(aws.profile_ready, true)
    assert.equal(aws.phase, 'ready')
    assert.equal(aws.keys.find((item) => item.key === 'AWS_REGION').optional, true)
    assert.deepEqual(aws.instructions.config_paths, ['~/.aws/credentials'])
    assert.equal(JSON.stringify(data).includes(SECRET), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('身份优先于探测：CLI 未装但 identity 成功也算已登录', () => {
  const { dir, file } = tempStore({ version: 2, secrets: {}, profiles: {}, refs: {}, meta: {} })
  try {
    const data = buildVendorFlows({
      storeFile: file,
      toolkit: toolkit([{ id: 'gh', name: 'GitHub CLI', install: 'x', authHint: 'y', docs: 'https://cli.github.com/', configPaths: [], envKeys: ['GH_TOKEN'], detected: { installed: false } }]),
      identities: { vendors: [{ id: 'gh', label: 'GitHub', ok: true, fields: { user: 'octocat' }, note: '', checked_at: '' }] },
    })
    assert.equal(data.vendors.find((item) => item.id === 'gh').phase, 'authenticated')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
