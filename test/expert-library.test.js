// M10 预收录专家库：唯一 id、Prompt 可复用、不含凭据。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPERT_LIBRARY, EXPERT_LIBRARY_VERSION, findExpert, ALL_EXPERTS, IMPORTED_EXPERTS, EXPERT_SOURCES, EXPERT_CATEGORIES } from '../lib/expert-library.js'

test('专家库：至少 8 个角色，id 唯一，有标签', () => {
  assert.ok(EXPERT_LIBRARY.length >= 8, '至少 8 个，当前 ' + EXPERT_LIBRARY.length)
  const ids = EXPERT_LIBRARY.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const expert of EXPERT_LIBRARY) {
    assert.ok(expert.name.length > 0)
    assert.ok(expert.tagline.length > 0)
    assert.ok(Array.isArray(expert.tags) && expert.tags.length > 0, expert.id + ' 缺标签')
    assert.ok(expert.prompt.length >= 80, expert.id + ' Prompt 太短')
  }
})

test('findExpert：只允许库内 id', () => {
  assert.equal(findExpert('builtin-code-review').name, '代码审查')
  assert.equal(findExpert('nope'), null)
  assert.equal(findExpert(undefined), null)
})

test('角色分类：每个角色都有合法分类，分类表完整', () => {
  const allowed = new Set(EXPERT_CATEGORIES.map((item) => item.id))
  for (const expert of ALL_EXPERTS) {
    assert.ok(allowed.has(expert.category), expert.id + ' 分类非法：' + expert.category)
  }
  for (const category of EXPERT_CATEGORIES) {
    assert.ok(category.label.length > 0, category.id + ' 缺中文标签')
  }
})

test('社区导入：条目可用、来源带许可证、与内置不重复', () => {
  assert.ok(IMPORTED_EXPERTS.length >= 100, '社区角色过少：' + IMPORTED_EXPERTS.length)
  assert.ok(ALL_EXPERTS.length >= EXPERT_LIBRARY.length + IMPORTED_EXPERTS.length - 5)
  assert.equal(EXPERT_SOURCES.length >= 1, true)
  const ids = new Set()
  for (const expert of ALL_EXPERTS) {
    assert.ok(!ids.has(expert.id), '专家 id 重复：' + expert.id)
    ids.add(expert.id)
  }
  for (const expert of IMPORTED_EXPERTS) {
    assert.ok(expert.source && ['MIT', 'Apache-2.0'].includes(expert.source.license), expert.id + ' 来源许可证异常')
    assert.ok(expert.prompt.length >= 40)
    assert.equal(JSON.stringify(expert).includes('SUPER_SECRET'), false)
  }
  const chatdev = IMPORTED_EXPERTS.filter(function (expert) { return expert.source.id === 'chatdev' })
  assert.ok(chatdev.length >= 9, 'ChatDev 角色不足：' + chatdev.length)
  assert.ok(chatdev.some(function (expert) { return expert.name.indexOf('首席执行官') === 0 }), '缺少 CEO 角色')
  assert.ok(chatdev.some(function (expert) { return expert.name.indexOf('代码审查员') === 0 }), '缺少审查员角色')
  assert.ok(findExpert(IMPORTED_EXPERTS[0].id) !== null, '导入角色应可被 findExpert 找到')
})

test('专家库：Prompt 不含凭据痕迹', () => {
  const serialized = JSON.stringify(EXPERT_LIBRARY)
  for (const marker of ['Bearer ', 'ghp_', 'sk-', 'SUPER_SECRET']) {
    assert.equal(serialized.includes(marker), false, '专家库不得含：' + marker)
  }
  assert.equal(EXPERT_LIBRARY_VERSION.length > 0, true)
})
