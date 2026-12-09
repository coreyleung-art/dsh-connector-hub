// 凭据写入路由的单元验证：用假 ctx 装真实 index.js，直接打 HTTP 处理器。
// 覆盖：正常写入、未知密钥名、跨源拒绝、跨站拒绝、GET 状态不含密钥值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.js'

const ORIGIN = 'http://127.0.0.1:60459'

function makeContext() {
  const registered = []
  const ctx = {
    tools: {
      register(definition) {
        registered.push(definition)
        return () => {}
      },
    },
    effect(factory) {
      return factory()
    },
    webServer: {
      getOrigin() {
        return ORIGIN
      },
      register(route) {
        ctx.__route = route
        return () => {}
      },
    },
  }
  return { ctx, registered }
}

function makeRequest({ method, url, headers = {}, body }) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')])
  stream.method = method
  stream.url = url
  stream.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  return stream
}

function makeResponse() {
  const state = { statusCode: 200, headers: {}, body: '', headersSent: false }
  const response = {
    get statusCode() {
      return state.statusCode
    },
    set statusCode(value) {
      state.statusCode = value
    },
    get headersSent() {
      return state.headersSent
    },
    setHeader(name, value) {
      state.headers[String(name).toLowerCase()] = value
    },
    end(chunk) {
      state.headersSent = true
      if (chunk !== undefined) state.body += String(chunk)
    },
  }
  return { state, response }
}

async function call(route, request) {
  const { state, response } = makeResponse()
  await route.handler(request, response)
  return { status: state.statusCode, json: JSON.parse(state.body || '{}'), headers: state.headers }
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'connector-hub-test-'))
  const configPath = join(dir, 'credentials.json')
  const { ctx, registered } = makeContext()
  apply(ctx, { credentialsFile: configPath })
  return { dir, configPath, ctx, registered, route: ctx.__route }
}

test('POST 写入合法凭据后文件出现，且 GET 状态不回显值', async () => {
  const { dir, configPath, route } = setup()
  try {
    const saved = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ key: 'GITHUB_TOKEN', value: 'ghp_unit_test_value_1234567890' }),
    }))
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.json.updated, ['GITHUB_TOKEN'])
    assert.equal(saved.json.ok, true)

    const written = JSON.parse(readFileSync(configPath, 'utf8'))
    assert.equal(written.GITHUB_TOKEN, 'ghp_unit_test_value_1234567890')

    const status = await call(route, makeRequest({ method: 'GET', url: '/connector-hub/status' }))
    assert.equal(status.status, 200)
    assert.equal(status.json.providers.find((p) => p.id === 'github').configured, true)
    assert.equal(status.json.providers.find((p) => p.id === 'github').requiredSecrets[0].present, true)
    assert.ok(!JSON.stringify(status.json).includes('ghp_unit_test_value'), '状态响应不得包含密钥值')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('清除某个密钥（空值）会删除文件里的键', async () => {
  const { dir, configPath, route } = setup()
  try {
    await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'GITEE_TOKEN', value: 'glpat-abcdefghijklmnop' }),
    }))
    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).GITEE_TOKEN, 'glpat-abcdefghijklmnop')

    const cleared = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'GITEE_TOKEN', value: '' }),
    }))
    assert.equal(cleared.status, 200)
    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).GITEE_TOKEN, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('未知密钥名被拒绝，且不落盘', async () => {
  const { dir, configPath, route } = setup()
  try {
    const result = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'AWS_SECRET_ACCESS_KEY', value: 'nope' }),
    }))
    assert.equal(result.status, 400)
    assert.match(result.json.error, /不认识的凭据名/)
    assert.equal(existsSync(configPath), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('跨源 Origin 被拒绝，文件不落盘', async () => {
  const { dir, configPath, route } = setup()
  try {
    const result = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ key: 'GITHUB_TOKEN', value: 'x' }),
    }))
    assert.equal(result.status, 403)
    assert.equal(existsSync(configPath), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('跨站 Sec-Fetch-Site 被拒绝', async () => {
  const { dir, route } = setup()
  try {
    const result = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ key: 'GITHUB_TOKEN', value: 'x' }),
    }))
    assert.equal(result.status, 403)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('非 JSON content-type 被拒绝', async () => {
  const { dir, route } = setup()
  try {
    const result = await call(route, makeRequest({
      method: 'POST',
      url: '/connector-hub/credentials',
      headers: { 'content-type': 'text/plain' },
      body: 'GITHUB_TOKEN=x',
    }))
    assert.equal(result.status, 415)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('GET 凭据路由不写入（405），未知路径 404', async () => {
  const { dir, route } = setup()
  try {
    const getResult = await call(route, makeRequest({ method: 'GET', url: '/connector-hub/credentials' }))
    assert.equal(getResult.status, 405)
    const unknown = await call(route, makeRequest({ method: 'GET', url: '/connector-hub/nope' }))
    assert.equal(unknown.status, 404)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('apply 注册了 28 个工具（21 个 connector_* + toolkit + 领用/归还 + 办公管理 4 个）', async () => {
  const { dir, registered } = setup()
  try {
    assert.equal(registered.length, 28)
    assert.ok(registered.some((tool) => tool.name === 'connector_status'))
    assert.ok(registered.some((tool) => tool.name === 'connector_toolkit'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
