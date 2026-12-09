// 原生智能表：建表/记录 CRUD/公式计算/持久化。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addField, addRecord, aggregateTable, backupStore, createTable, createView, deleteField, deleteRecord, deleteRecords, deleteTable, deleteView, exportStore, getTable, importCsv, importStore, listBackups, listTables, moveField, parseCsv, queryTable, restoreBackup, tableToCsv, updateField, updateRecord, updateView } from '../lib/native-tables.js'

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-tables-'))
  return { dir, file: path.join(dir, 'tables.json') }
}

test('建表：从模板生成字段/视图/公式', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'project-tasks', name: '我的任务' }, file)
    assert.equal(table.name, '我的任务')
    assert.ok(table.fields.some(function (field) { return field.type === 'formula' }))
    assert.ok(table.views.length >= 2)
    assert.equal(listTables(file).length, 1)
    assert.ok(fs.existsSync(file))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('记录：新增/更新/公式计算/删除', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'project-tasks' }, file)
    const withRecord = addRecord(file, table.id, { title: '写文档', status: '进行中', due: '2020-01-01', progress: 50 })
    assert.equal(withRecord.records.length, 1)
    const formulaKey = table.fields.find(function (field) { return field.type === 'formula' }).key
    assert.match(String(withRecord.records[0].computed[formulaKey]), /逾期/)
    const updated = updateRecord(file, table.id, withRecord.records[0].id, { status: '完成' })
    assert.match(String(updated.records[0].computed[formulaKey]), /正常/)
    assert.match(tableToCsv(updated), /写文档/)
    const deleted = deleteRecord(file, table.id, withRecord.records[0].id)
    assert.equal(deleted.records.length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('校验：非法选项/未知字段/公式只读', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'project-tasks' }, file)
    assert.throws(function () { addRecord(file, table.id, { status: '不存在的状态' }) }, /非法选项/)
    assert.throws(function () { addRecord(file, table.id, { nope: 1 }) }, /未知字段/)
    const formulaKey = table.fields.find(function (field) { return field.type === 'formula' }).key
    assert.throws(function () { addRecord(file, table.id, { [formulaKey]: 'x' }) }, /只读/)
    assert.equal(getTable(file, table.id).records.length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('字段：新增/改名/删除，记录值同步', () => {
  const { dir, file } = tempFile()
  try {
    let table = createTable({ templateId: 'inventory' }, file)
    table = addField(file, table.id, { label: '备注', type: 'text' })
    const field = table.fields.find(function (item) { return item.label === '备注' })
    assert.ok(field)
    table = updateField(file, table.id, field.key, { label: '备注2' })
    assert.ok(table.fields.some(function (item) { return item.label === '备注2' }))
    table = deleteField(file, table.id, field.key)
    assert.equal(table.fields.some(function (item) { return item.label === '备注2' }), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('CSV：解析引号/换行，导入模板表', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    const parsed = parseCsv('a,b\n"x,1","y\n2"')
    assert.deepEqual(parsed[1], ['x,1', 'y\n2'])
    const result = importCsv(file, table.id, 'SKU,名称,当前库存\nA-1,螺丝,10\nA-2,螺母,20\n', {})
    assert.equal(result.imported, 2)
    assert.equal(result.errors.length, 0)
    assert.equal(getTable(file, table.id).records.length, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('视图：保存筛选/排序并校验字段', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    const view = table.views[0]
    const updated = updateView(file, table.id, view.name, { filters: [{ field: 'stock', op: 'gte', value: '10' }], sort: { field: 'price', dir: 'desc' } })
    const saved = updated.views.find(function (item) { return item.name === view.name })
    assert.equal(saved.filters[0].field, 'stock')
    assert.equal(saved.sort.dir, 'desc')
    assert.throws(function () { updateView(file, table.id, view.name, { filters: [{ field: 'nope', op: 'eq', value: '1' }] }) }, /筛选字段不存在/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('关联字段：校验目标表并保存 link_table', () => {
  const { dir, file } = tempFile()
  try {
    const tasks = createTable({ templateId: 'project-tasks' }, file)
    const crm = createTable({ templateId: 'crm-followup' }, file)
    const updated = addField(file, tasks.id, { label: '关联客户', type: 'link', linkTable: crm.id })
    const field = updated.fields.find(function (item) { return item.label === '关联客户' })
    assert.equal(field.link_table, crm.id)
    assert.throws(function () { addField(file, tasks.id, { label: '自关联', type: 'link', linkTable: tasks.id }) }, /不能关联当前表/)
    assert.throws(function () { addField(file, tasks.id, { label: '坏关联', type: 'link', linkTable: 'nope' }) }, /目标表不存在/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('多选关联：数组值与目标表校验', () => {
  const { dir, file } = tempFile()
  try {
    const tasks = createTable({ templateId: 'project-tasks' }, file)
    const crm = createTable({ templateId: 'crm-followup' }, file)
    const target = addRecord(file, crm.id, { company: 'A 公司' })
    const updated = addField(file, tasks.id, { label: '关联客户', type: 'multilink', linkTable: crm.id })
    const field = updated.fields.find(function (item) { return item.label === '关联客户' })
    assert.equal(field.type, 'multilink')
    const withRecord = addRecord(file, tasks.id, { title: '跟进', [field.key]: [target.records[0].id] })
    assert.deepEqual(withRecord.records[0].values[field.key], [target.records[0].id])
    assert.throws(function () { addField(file, tasks.id, { label: '坏关联', type: 'multilink', linkTable: 'nope' }) }, /目标表不存在/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('查询：筛选/排序/分页/总数', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    addRecord(file, table.id, { sku: 'A', name: '低', stock: 5, price: 3 })
    addRecord(file, table.id, { sku: 'B', name: '中', stock: 10, price: 2 })
    addRecord(file, table.id, { sku: 'C', name: '高', stock: 20, price: 1 })
    const page = queryTable(file, table.id, { filters: [{ field: 'stock', op: 'gte', value: '10' }], sort: { field: 'price', dir: 'asc' }, page: 1, pageSize: 1 })
    assert.equal(page.total, 2)
    assert.equal(page.pages, 2)
    assert.equal(page.records.length, 1)
    assert.equal(page.records[0].values.sku, 'C')
    const second = queryTable(file, table.id, { filters: [{ field: 'stock', op: 'gte', value: '10' }], sort: { field: 'price', dir: 'asc' }, page: 2, pageSize: 1 })
    assert.equal(second.records[0].values.sku, 'B')
    assert.throws(function () { queryTable(file, table.id, { filters: [{ field: 'nope', op: 'eq', value: '1' }] }) }, /筛选字段不存在/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('聚合：count/sum/avg 与分组', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    addRecord(file, table.id, { sku: 'A', category: '原料', stock: 5, price: 3 })
    addRecord(file, table.id, { sku: 'B', category: '原料', stock: 10, price: 2 })
    addRecord(file, table.id, { sku: 'C', category: '包材', stock: 20, price: 1 })
    const result = aggregateTable(file, table.id, { groupBy: 'category', metrics: [{ field: 'stock', op: 'sum' }, { field: 'price', op: 'avg' }, { field: '*', op: 'count' }] })
    assert.equal(result.rows.length, 2)
    const hardware = result.rows.find(function (row) { return row.group === '原料' })
    assert.equal(hardware.sum_stock, 15)
    assert.equal(hardware.avg_price, 2.5)
    assert.equal(hardware.count, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('反向关联：来源记录按 link 字段回查', () => {
  const { dir, file } = tempFile()
  try {
    const tasks = createTable({ templateId: 'project-tasks' }, file)
    const crm = createTable({ templateId: 'crm-followup' }, file)
    const customer = addRecord(file, crm.id, { company: 'A 公司' })
    const linked = addField(file, tasks.id, { label: '客户', type: 'link', linkTable: crm.id })
    const linkField = linked.fields.find(function (item) { return item.label === '客户' })
    addRecord(file, tasks.id, { title: '跟进 A', [linkField.key]: customer.records[0].id })
    const withReverse = addField(file, crm.id, { label: '相关任务', type: 'reverse', linkTable: tasks.id, linkField: linkField.key })
    const reverseField = withReverse.fields.find(function (item) { return item.label === '相关任务' })
    const detail = getTable(file, crm.id)
    assert.equal(detail.records[0].computed[reverseField.key][0].title, '跟进 A')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('视图：新建/删除', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'project-tasks' }, file)
    const created = createView(file, table.id, { name: '我的看板', type: 'kanban', groupBy: 'status' })
    assert.ok(created.views.some(function (view) { return view.name === '我的看板' }))
    assert.throws(function () { createView(file, table.id, { name: '我的看板', type: 'grid' }) }, /视图已存在/)
    const deleted = deleteView(file, table.id, '我的看板')
    assert.equal(deleted.views.some(function (view) { return view.name === '我的看板' }), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('备份/恢复：删表后可恢复', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    addRecord(file, table.id, { sku: 'A', name: '螺丝', stock: 1 })
    const backup = backupStore(file)
    assert.ok(listBackups(file).some(function (item) { return item.name === backup.name }))
    deleteTable(file, table.id)
    assert.equal(listTables(file).length, 0)
    restoreBackup(file, backup.name)
    assert.equal(listTables(file).length, 1)
    assert.equal(getTable(file, table.id).records.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('JSON 导出/导入整库', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'project-tasks' }, file)
    const exported = exportStore(file)
    assert.equal(exported.version, 2)
    deleteTable(file, table.id)
    importStore(file, exported)
    assert.equal(listTables(file).length, 1)
    assert.throws(function () { importStore(file, { tables: [{ id: 'x' }] }) }, /结构不正确/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('迁移：无 version 的旧文件可读，写入后升到 v2', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    delete raw.version
    fs.writeFileSync(file, JSON.stringify(raw))
    assert.equal(getTable(file, table.id).name, '库存台账')
    addRecord(file, table.id, { sku: 'A', name: '旧数据', stock: 1 })
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('批量删除与字段移动', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    addRecord(file, table.id, { sku: 'A', name: 'a', stock: 1 })
    addRecord(file, table.id, { sku: 'B', name: 'b', stock: 2 })
    const ids = getTable(file, table.id).records.map(function (record) { return record.id })
    const after = deleteRecords(file, table.id, ids)
    assert.equal(after.records.length, 0)
    const moved = moveField(file, table.id, table.fields[1].key, 'up')
    assert.equal(moved.fields[0].key, table.fields[1].key)
    assert.throws(function () { deleteRecords(file, table.id, ['nope']) }, /没有匹配记录/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('性能：1000 行导入后分页查询', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    const lines = ['SKU,名称,当前库存']
    for (let i = 0; i < 1000; i += 1) lines.push('SKU-' + String(i) + ',物料' + String(i) + ',' + String(i))
    const result = importCsv(file, table.id, lines.join('\n'))
    assert.equal(result.imported, 1000)
    const page = queryTable(file, table.id, { page: 10, pageSize: 50 })
    assert.equal(page.total, 1000)
    assert.equal(page.pages, 20)
    assert.equal(page.records.length, 50)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('删除表', () => {
  const { dir, file } = tempFile()
  try {
    const table = createTable({ templateId: 'inventory' }, file)
    deleteTable(file, table.id)
    assert.equal(listTables(file).length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
