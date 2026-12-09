// ChatDev 角色解析：中文名、占位符清理、许可证白名单。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeChatDev, normalizePlexpt, canImport, findSource } from '../lib/expert-import.js'

test('ChatDev：解析角色数组并生成中文角色名', () => {
  const raw = {
    'Chief Executive Officer': ['{chatdev_prompt}', 'You are Chief Executive Officer at ChatDev.', 'Your task: {task}'],
    'Code Review': ['You are a reviewer at ChatDev. Check the code carefully, list blocking issues first, then suggest fixes.'],
  }
  const items = normalizeChatDev(raw)
  assert.equal(items.length, 2)
  const ceo = items.find((item) => item.id.indexOf('chief-executive-officer') !== -1)
  assert.ok(ceo.name.indexOf('首席执行官') === 0)
  assert.equal(ceo.source.license, 'Apache-2.0')
  assert.ok(ceo.prompt.indexOf('{task}') === -1, '占位符应被替换')
  assert.ok(ceo.prompt.indexOf('（用户任务）') !== -1)
  assert.equal(ceo.tags.includes('team'), true)
})

test('许可证：ChatDev 允许，prompts.chat 拒绝', () => {
  assert.equal(canImport(findSource('chatdev')), true)
  assert.equal(canImport(findSource('prompts-chat')), false)
  assert.throws(() => normalizePlexpt({}), /数组/)
})
