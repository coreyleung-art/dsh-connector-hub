// 办公管理：智能表引擎目录与通用 schema 生成。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OFFICE_ENGINES, TABLE_TEMPLATES, buildPortableSchema, officeCatalog, findEngine } from '../lib/office-catalog.js'

test('引擎目录：字段完整、许可证与 MCP 状态明确', () => {
  assert.ok(OFFICE_ENGINES.length >= 5)
  for (const engine of OFFICE_ENGINES) {
    assert.ok(engine.id.length > 0)
    assert.ok(engine.name.length > 0)
    assert.ok(engine.license.label.length > 0)
    assert.equal(typeof engine.license.openSource, 'boolean')
    assert.ok(['official', 'community', 'none'].includes(engine.mcp.status))
    assert.ok(engine.repo.indexOf('/') > 0)
  }
  assert.equal(findEngine('grist').license.spdx, 'Apache-2.0')
  assert.equal(findEngine('nocodb').license.openSource, false)
})

test('schema 生成：模板 + 引擎提示', () => {
  const result = buildPortableSchema('project-tasks', 'apitable')
  assert.equal(result.ok, true)
  assert.equal(result.schema.engine, 'apitable')
  assert.ok(result.schema.table.fields.length >= 5)
  assert.ok(result.schema.table.views.length >= 2)
  assert.match(result.schema.notes, /APITable/)
  assert.equal(buildPortableSchema('nope', '').ok, false)
  assert.equal(buildPortableSchema('project-tasks', 'nope').ok, false)
})

test('目录统计与模板完整性', () => {
  const catalog = officeCatalog()
  assert.equal(catalog.counts.engines, OFFICE_ENGINES.length)
  assert.equal(catalog.counts.templates, TABLE_TEMPLATES.length)
  assert.ok(catalog.counts.openSource >= 2)
  for (const template of TABLE_TEMPLATES) {
    assert.ok(template.fields.length >= 3)
    assert.ok(template.views.length >= 1)
  }
})
