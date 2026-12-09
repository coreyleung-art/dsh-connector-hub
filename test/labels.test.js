// M12 中文化覆盖率：所有展示给用户的英文键/枚举都必须有中文说明。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SECRET_KEYS } from '../lib/config.js'
import { CLI_CATALOG, MCP_CATALOG } from '../lib/toolkit.js'
import { CHANNELS, TARGET_KEYS } from '../lib/channels.js'
import { EXPERT_LIBRARY } from '../lib/expert-library.js'
import {
  ACTION_LABELS, ENV_LABELS, KIND_LABELS, MCP_ROW_LABELS, STATUS_LABELS, TAG_LABELS, TRANSPORT_LABELS,
  labelCliName, labelEnv, labelMcpName,
} from '../lib/labels.js'

test('名称：CLI 与 MCP 目录都有中文别名', () => {
  for (const entry of CLI_CATALOG) {
    assert.ok(entry.name_zh && entry.name_zh.length > 0, entry.id + ' 缺中文名称')
    assert.equal(entry.name_zh, labelCliName(entry.id))
  }
  for (const entry of MCP_CATALOG) {
    assert.ok(entry.name_zh && entry.name_zh.length > 0, entry.id + ' 缺中文名称')
    assert.equal(entry.name_zh, labelMcpName(entry.id))
  }
  for (const name of ['notion', 'firecrawl', 'yuque', 'dingtalk', 'mastergo', 'sentry', 'linear']) {
    assert.ok(MCP_ROW_LABELS[name], 'MCP 行缺中文：' + name)
  }
})

test('环境变量：SaaS 密钥全部有中文', () => {
  for (const key of SECRET_KEYS) assert.ok(labelEnv(key).length > 0, key + ' 缺中文')
})

test('环境变量：通道凭据与目标全部有中文', () => {
  for (const channel of CHANNELS) {
    for (const key of channel.env_keys) assert.ok(labelEnv(key).length > 0, channel.id + ' 的 ' + key + ' 缺中文')
    for (const spec of TARGET_KEYS[channel.id] || []) {
      assert.ok(typeof spec.label === 'string' && spec.label.length > 0, channel.id + ' 目标 ' + spec.key + ' 缺中文')
    }
  }
})

test('环境变量：CLI 目录里出现的 envKeys 全部有中文', () => {
  const missing = []
  for (const entry of CLI_CATALOG) {
    for (const key of entry.envKeys) {
      if (labelEnv(key).length === 0) missing.push(entry.id + ':' + key)
      assert.equal(entry.envKeyLabels[key], labelEnv(key), entry.id + ' envKeyLabels 与标签表不一致')
    }
  }
  assert.deepEqual(missing, [], '这些键缺中文：' + missing.join(', '))
})

test('环境变量：MCP 目录里的 envKeys 全部有中文', () => {
  const missing = []
  for (const entry of MCP_CATALOG) {
    for (const raw of entry.envKeys || []) {
      const key = String(raw).replace(/（.*$/, '')
      if (labelEnv(key).length === 0) missing.push(entry.id + ':' + raw)
    }
  }
  assert.deepEqual(missing, [], '这些 MCP 键缺中文：' + missing.join(', '))
})

test('CLI 分类：按平台/产品/部署/基础设施分层', () => {
  const allowed = new Set(['collab', 'vcs', 'cloud', 'cloud-product', 'deploy', 'devops', 'storage'])
  for (const entry of CLI_CATALOG) assert.ok(allowed.has(entry.category), entry.id + ' 分类非法：' + entry.category)
  assert.ok(CLI_CATALOG.some((entry) => entry.category === 'cloud-product'), '缺少云产品 / Serverless 层')
  assert.ok(CLI_CATALOG.some((entry) => entry.category === 'deploy'), '缺少部署平台层')
})

test('专家标签、传输、类型、状态、动作都有中文', () => {
  for (const expert of EXPERT_LIBRARY) {
    for (const tag of expert.tags) assert.ok(TAG_LABELS[tag] !== undefined, expert.id + ' 标签缺中文：' + tag)
  }
  for (const key of ['stdio', 'streamable-http']) assert.ok(TRANSPORT_LABELS[key] !== undefined, key + ' 缺中文')
  for (const key of ['bundle', 'mcp-stdio', 'guide']) assert.ok(KIND_LABELS[key] !== undefined, key + ' 缺中文')
  for (const key of ['running', 'ok', 'failed', 'started']) assert.ok(STATUS_LABELS[key] !== undefined, key + ' 缺中文')
  for (const key of ['install', 'login', 'send_test']) assert.ok(ACTION_LABELS[key] !== undefined, key + ' 缺中文')
  // 标签表里不允许空值
  for (const [table, name] of [[ENV_LABELS, 'ENV'], [TAG_LABELS, 'TAG'], [KIND_LABELS, 'KIND'], [STATUS_LABELS, 'STATUS'], [ACTION_LABELS, 'ACTION']]) {
    for (const [key, value] of Object.entries(table)) assert.ok(String(value).trim().length > 0, name + ' 标签为空：' + key)
  }
})
