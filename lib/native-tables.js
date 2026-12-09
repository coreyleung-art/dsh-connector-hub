// 自研原生智能表 P0：本地 JSON 存储、表/记录 CRUD、公式计算。
// 单用户、几千行以内；写入 0600 原子替换，不依赖任何外部引擎。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { TABLE_TEMPLATES } from './office-catalog.js'
import { evaluateFormula, validateFormula } from './formula.js'

export const NATIVE_TABLES_FILE = path.join(os.homedir(), '.connector-hub', 'native-tables.json')
export const STORE_VERSION = 2
const MAX_TABLES = 50
const MAX_RECORDS = 5000

export class NativeTableError extends Error {
  constructor(message) {
    super(message)
    this.name = 'NativeTableError'
  }
}

function target(file) { return typeof file === 'string' && file !== '' ? file : NATIVE_TABLES_FILE }

function readStore(file) {
  const source = target(file)
  try {
    if (!fs.existsSync(source)) return { version: STORE_VERSION, tables: [] }
    const parsed = JSON.parse(fs.readFileSync(source, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.tables)) throw new Error('结构不正确')
    const version = Number(parsed.version || 1)
    if (version > STORE_VERSION) throw new Error('数据版本 ' + version + ' 高于当前支持 ' + STORE_VERSION)
    const tables = parsed.tables.map(function (table) {
      return {
        id: String(table.id || ''),
        name: String(table.name || '未命名'),
        template_id: String(table.template_id || ''),
        fields: Array.isArray(table.fields) ? table.fields : [],
        views: Array.isArray(table.views) ? table.views.map(function (view) {
          return Object.assign({ filters: [], sort: null }, view)
        }) : [],
        records: Array.isArray(table.records) ? table.records : [],
        created_at: String(table.created_at || ''),
        updated_at: String(table.updated_at || ''),
      }
    })
    return { version: STORE_VERSION, tables: tables }
  } catch (error) {
    throw new NativeTableError('读取原生表失败：' + (error && error.message ? error.message : '未知错误'))
  }
}

function writeStore(store, file) {
  const source = target(file)
  fs.mkdirSync(path.dirname(source), { recursive: true, mode: 0o700 })
  const temp = source + '.tmp-' + process.pid + '-' + Date.now()
  const payload = { version: STORE_VERSION, tables: store.tables || [] }
  fs.writeFileSync(temp, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try { fs.chmodSync(temp, 0o600) } catch (error) { void error }
  fs.renameSync(temp, source)
  try { fs.chmodSync(source, 0o600) } catch (error) { void error }
}

function templateById(id) {
  return TABLE_TEMPLATES.find(function (template) { return template.id === String(id || '') }) || null
}

function normalizeFields(template) {
  const fields = template.fields.map(function (field) { return Object.assign({}, field) })
  template.formulas.forEach(function (formula, index) {
    fields.push({
      key: 'formula_' + String(index + 1),
      label: formula.name,
      type: 'formula',
      expression: formula.expression,
      description: formula.description || '',
    })
  })
  return fields
}

function recordTitle(table, record) {
  const field = (table.fields || []).find(function (item) { return item.type === 'text' })
  return field === undefined ? record.id : String(record.values[field.key] || record.id)
}

function reverseValue(record, field, table, store) {
  const source = (store && store.tables ? store.tables : []).find(function (item) { return item.id === field.link_table })
  if (source === undefined) return []
  const sourceField = (source.fields || []).find(function (item) { return item.key === field.link_field })
  if (sourceField === undefined || (sourceField.type !== 'link' && sourceField.type !== 'multilink')) return []
  return source.records.filter(function (item) {
    const value = item.values[sourceField.key]
    return Array.isArray(value) ? value.indexOf(record.id) >= 0 : value === record.id
  }).map(function (item) { return { id: item.id, title: recordTitle(source, item) } })
}

function computedRecord(record, table, store) {
  const context = { values: record.values || {} }
  const computed = {}
  for (const field of table.fields || []) {
    if (field.type === 'formula' && typeof field.expression === 'string') {
      const result = evaluateFormula(field.expression, context.values)
      computed[field.key] = result.ok === true ? result.value : '#ERROR: ' + String(result.error || '公式错误')
    } else if (field.type === 'reverse') {
      computed[field.key] = reverseValue(record, field, table, store)
    }
  }
  return computed
}

function decorateRecord(record, table, store) {
  return {
    id: record.id,
    values: record.values || {},
    computed: computedRecord(record, table, store),
    created_at: record.created_at || '',
    updated_at: record.updated_at || '',
  }
}

function decorate(table, store) {
  const records = (Array.isArray(table.records) ? table.records : []).map(function (record) { return decorateRecord(record, table, store) })
  return {
    id: table.id,
    name: table.name,
    template_id: table.template_id || '',
    fields: table.fields || [],
    views: table.views || [],
    records: records,
    created_at: table.created_at || '',
    updated_at: table.updated_at || '',
  }
}

export function listTables(file) {
  const store = readStore(file)
  return store.tables.map(function (table) {
    return {
      id: table.id,
      name: table.name,
      template_id: table.template_id || '',
      field_count: (table.fields || []).length,
      record_count: (table.records || []).length,
      created_at: table.created_at || '',
      updated_at: table.updated_at || '',
    }
  })
}

export function getTable(file, id) {
  const store = readStore(file)
  const table = store.tables.find(function (item) { return item.id === String(id || '') })
  if (table === undefined) throw new NativeTableError('表不存在：' + String(id))
  return decorate(table, store)
}

export function createTable(options = {}, file) {
  const template = templateById(options.templateId)
  if (template === null) throw new NativeTableError('未知模板：' + String(options.templateId || ''))
  const store = readStore(file)
  if (store.tables.length >= MAX_TABLES) throw new NativeTableError('最多 ' + MAX_TABLES + ' 张表')
  const now = new Date().toISOString()
  const table = {
    id: randomUUID().slice(0, 8),
    name: String(options.name || template.name).slice(0, 80),
    template_id: template.id,
    fields: normalizeFields(template),
    views: template.views.map(function (view) { return Object.assign({}, view) }),
    records: [],
    created_at: now,
    updated_at: now,
  }
  store.tables.push(table)
  writeStore(store, file)
  return decorate(table, store)
}

export function deleteTable(file, id) {
  const store = readStore(file)
  const index = store.tables.findIndex(function (item) { return item.id === String(id || '') })
  if (index < 0) throw new NativeTableError('表不存在：' + String(id))
  store.tables.splice(index, 1)
  writeStore(store, file)
  return { ok: true, id: String(id) }
}

function fieldByKey(table, key) {
  return (table.fields || []).find(function (field) { return field.key === key }) || null
}

function normalizeValue(field, value) {
  if (value === undefined || value === null || value === '') return ''
  if (field.type === 'number' || field.type === 'percent') {
    const number = Number(value)
    if (!Number.isFinite(number)) throw new NativeTableError(field.label + ' 需要数字')
    return number
  }
  if (field.type === 'multiselect' || field.type === 'multilink') {
    const list = Array.isArray(value) ? value : String(value).split(',').map(function (item) { return item.trim() }).filter(Boolean)
    if (field.type === 'multiselect') {
      for (const item of list) {
        if (Array.isArray(field.options) && field.options.length > 0 && !field.options.includes(item)) throw new NativeTableError(field.label + ' 含非法选项：' + item)
      }
    }
    return list.map(function (item) { return String(item) }).slice(0, 100)
  }
  if (field.type === 'select') {
    const text = String(value)
    if (Array.isArray(field.options) && field.options.length > 0 && !field.options.includes(text)) throw new NativeTableError(field.label + ' 含非法选项：' + text)
    return text
  }
  if (field.type === 'date') {
    const text = String(value)
    if (!/^\d{4}-\d{2}-\d{2}/.test(text)) throw new NativeTableError(field.label + ' 需要 YYYY-MM-DD')
    return text
  }
  return String(value).slice(0, 4000)
}

function normalizeValues(table, values, partial) {
  const input = values && typeof values === 'object' && !Array.isArray(values) ? values : {}
  const output = {}
  for (const field of table.fields || []) {
    if (field.type === 'formula') continue
    if (!Object.prototype.hasOwnProperty.call(input, field.key)) {
      if (!partial) output[field.key] = ''
      continue
    }
    output[field.key] = normalizeValue(field, input[field.key])
  }
  for (const key of Object.keys(input)) {
    const field = fieldByKey(table, key)
    if (field === null) throw new NativeTableError('未知字段：' + key)
    if (field.type === 'formula') throw new NativeTableError('公式字段只读：' + key)
  }
  return output
}

export function addRecord(file, tableId, values) {
  const store = readStore(file)
  const table = store.tables.find(function (item) { return item.id === String(tableId || '') })
  if (table === undefined) throw new NativeTableError('表不存在：' + String(tableId))
  if (table.records.length >= MAX_RECORDS) throw new NativeTableError('单表最多 ' + MAX_RECORDS + ' 条记录')
  const now = new Date().toISOString()
  const record = { id: randomUUID().slice(0, 8), values: normalizeValues(table, values, false), created_at: now, updated_at: now }
  table.records.push(record)
  table.updated_at = now
  writeStore(store, file)
  return decorate(table, store)
}

export function updateRecord(file, tableId, recordId, values) {
  const store = readStore(file)
  const table = store.tables.find(function (item) { return item.id === String(tableId || '') })
  if (table === undefined) throw new NativeTableError('表不存在：' + String(tableId))
  const record = table.records.find(function (item) { return item.id === String(recordId || '') })
  if (record === undefined) throw new NativeTableError('记录不存在：' + String(recordId))
  const patch = normalizeValues(table, values, true)
  record.values = Object.assign({}, record.values, patch)
  record.updated_at = new Date().toISOString()
  table.updated_at = record.updated_at
  writeStore(store, file)
  return decorate(table, store)
}

export function deleteRecord(file, tableId, recordId) {
  const store = readStore(file)
  const table = store.tables.find(function (item) { return item.id === String(tableId || '') })
  if (table === undefined) throw new NativeTableError('表不存在：' + String(tableId))
  const index = table.records.findIndex(function (item) { return item.id === String(recordId || '') })
  if (index < 0) throw new NativeTableError('记录不存在：' + String(recordId))
  table.records.splice(index, 1)
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

const EDITABLE_TYPES = new Set(['text', 'longtext', 'select', 'multiselect', 'number', 'percent', 'date', 'user', 'link', 'multilink', 'formula', 'reverse'])

function normalizeOptions(input) {
  if (input === undefined || input === null) return []
  const list = Array.isArray(input) ? input : String(input).split(',').map(function (item) { return item.trim() })
  return list.map(function (item) { return String(item).trim() }).filter(Boolean).slice(0, 50)
}

function findTableForWrite(store, tableId) {
  const table = store.tables.find(function (item) { return item.id === String(tableId || '') })
  if (table === undefined) throw new NativeTableError('表不存在：' + String(tableId))
  return table
}

export function addField(file, tableId, input) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const type = String(input && input.type || 'text')
  if (!EDITABLE_TYPES.has(type)) throw new NativeTableError('不支持的字段类型：' + type)
  const label = String(input && input.label || '').trim()
  if (label === '') throw new NativeTableError('字段名必填')
  if ((type === 'select' || type === 'multiselect')) {
    const options = normalizeOptions(input.options)
    if (options.length === 0) throw new NativeTableError('单选/多选字段需要至少一个选项')
    input = Object.assign({}, input, { options: options })
  }
  if (type === 'formula') {
    const expression = String(input && input.expression || '').trim()
    const checked = validateFormula(expression)
    if (checked.ok !== true) throw new NativeTableError('公式不合法：' + String(checked.error))
    input = Object.assign({}, input, { expression: expression })
  }
  if (type === 'reverse') {
    const sourceId = String(input && input.linkTable || '')
    const source = store.tables.find(function (item) { return item.id === sourceId })
    if (source === undefined) throw new NativeTableError('反向关联来源表不存在：' + sourceId)
    const sourceField = (source.fields || []).find(function (item) { return item.key === String(input && input.linkField || '') })
    if (sourceField === undefined || (sourceField.type !== 'link' && sourceField.type !== 'multilink')) throw new NativeTableError('反向关联字段必须是 link/multilink')
    input = Object.assign({}, input, { linkTable: source.id, linkField: sourceField.key })
  }
  if (type === 'link' || type === 'multilink') {
    const targetId = String(input && input.linkTable || '')
    const target = store.tables.find(function (item) { return item.id === targetId })
    if (target === undefined) throw new NativeTableError('关联目标表不存在：' + targetId)
    if (target.id === table.id) throw new NativeTableError('不能关联当前表')
    input = Object.assign({}, input, { linkTable: target.id })
  }
  const field = {
    key: 'field_' + String(Date.now().toString(36)) + '_' + String(table.fields.length + 1),
    label: label.slice(0, 60),
    type: type,
  }
  if (type === 'select' || type === 'multiselect') field.options = input.options
  if (type === 'formula') field.expression = input.expression
  if (type === 'link' || type === 'multilink') field.link_table = input.linkTable
  if (type === 'reverse') { field.link_table = input.linkTable; field.link_field = input.linkField }
  table.fields.push(field)
  for (const record of table.records) {
    if (type === 'multiselect' || type === 'multilink') record.values[field.key] = record.values[field.key] || []
    else if (type === 'formula' || type === 'reverse') continue
    else record.values[field.key] = record.values[field.key] || ''
  }
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

export function updateField(file, tableId, key, input) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const field = table.fields.find(function (item) { return item.key === String(key || '') })
  if (field === undefined) throw new NativeTableError('字段不存在：' + String(key))
  if (field.type === 'formula') {
    if (input && input.expression !== undefined) {
      const expression = String(input.expression || '').trim()
      const checked = validateFormula(expression)
      if (checked.ok !== true) throw new NativeTableError('公式不合法：' + String(checked.error))
      field.expression = expression
    }
    if (input && input.label !== undefined) field.label = String(input.label).trim().slice(0, 60) || field.label
  } else {
    if (input && input.label !== undefined) field.label = String(input.label).trim().slice(0, 60) || field.label
    if (input && input.options !== undefined && (field.type === 'select' || field.type === 'multiselect')) {
      const options = normalizeOptions(input.options)
      if (options.length === 0) throw new NativeTableError('单选/多选字段需要至少一个选项')
      field.options = options
    }
  }
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

export function deleteField(file, tableId, key) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const index = table.fields.findIndex(function (item) { return item.key === String(key || '') })
  if (index < 0) throw new NativeTableError('字段不存在：' + String(key))
  const removed = table.fields[index]
  table.fields.splice(index, 1)
  for (const record of table.records) delete record.values[removed.key]
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

/** 基础 CSV 解析：支持引号、逗号、CRLF、引号内换行。 */
export function parseCsv(text) {
  const source = String(text || '')
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i += 1 } else quoted = false
      } else cell += char
      continue
    }
    if (char === '"') { quoted = true; continue }
    if (char === ',') { row.push(cell); cell = ''; continue }
    if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue }
    if (char === '\r') continue
    cell += char
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
  return rows.filter(function (line) { return line.some(function (value) { return String(value).trim() !== '' }) })
}

/** 导入 CSV：首行表头，按字段 label/key 自动映射。 */
export function importCsv(file, tableId, csv, options = {}) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const text = String(csv || '')
  if (text.length > 1024 * 1024) throw new NativeTableError('CSV 过大（上限 1MB）')
  const rows = parseCsv(text)
  if (rows.length < 2) throw new NativeTableError('CSV 至少需要表头和一行数据')
  const header = rows[0].map(function (value) { return String(value).trim() })
  const mapping = options.mapping && typeof options.mapping === 'object' ? options.mapping : {}
  const byHeader = {}
  header.forEach(function (name, index) {
    const explicit = mapping[name]
    if (typeof explicit === 'string' && fieldByKey(table, explicit) !== null) { byHeader[index] = explicit; return }
    const found = (table.fields || []).find(function (field) {
      return field.type !== 'formula' && (field.label === name || field.key === name)
    })
    if (found !== undefined) byHeader[index] = found.key
  })
  const errors = []
  const imported = []
  const remaining = MAX_RECORDS - table.records.length
  for (let index = 1; index < rows.length; index += 1) {
    if (imported.length >= remaining) { errors.push({ row: index + 1, message: '超出单表记录上限' }); break }
    const cells = rows[index]
    const values = {}
    for (const key of Object.keys(byHeader)) values[byHeader[key]] = cells[Number(key)] === undefined ? '' : cells[Number(key)]
    try {
      const normalized = normalizeValues(table, values, false)
      for (const field of table.fields) {
        if (field.required === true && (normalized[field.key] === '' || normalized[field.key] === undefined)) throw new NativeTableError(field.label + ' 必填')
      }
      const now = new Date().toISOString()
      imported.push({ id: randomUUID().slice(0, 8), values: normalized, created_at: now, updated_at: now })
    } catch (error) {
      if (errors.length < 20) errors.push({ row: index + 1, message: error && error.message ? error.message : '数据不合法' })
    }
  }
  table.records = table.records.concat(imported)
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return { imported: imported.length, skipped: rows.length - 1 - imported.length, errors: errors, table: decorate(table, store) }
}

/** 更新视图筛选/排序。 */
export function updateView(file, tableId, viewName, input = {}) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const view = (table.views || []).find(function (item) { return item.name === String(viewName || '') })
  if (view === undefined) throw new NativeTableError('视图不存在：' + String(viewName))
  if (input.filters !== undefined) {
    if (!Array.isArray(input.filters)) throw new NativeTableError('filters 必须是数组')
    const filters = []
    for (const filter of input.filters) {
      if (filter === null || typeof filter !== 'object') continue
      const field = fieldByKey(table, String(filter.field || ''))
      if (field === null) throw new NativeTableError('筛选字段不存在：' + String(filter.field))
      const op = String(filter.op || 'eq')
      if (!['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'notempty'].includes(op)) throw new NativeTableError('不支持的筛选操作：' + op)
      filters.push({ field: field.key, op: op, value: filter.value === undefined || filter.value === null ? '' : String(filter.value) })
    }
    view.filters = filters.slice(0, 5)
  }
  if (input.sort !== undefined) {
    if (input.sort === null) view.sort = null
    else {
      const field = fieldByKey(table, String(input.sort.field || ''))
      if (field === null) throw new NativeTableError('排序字段不存在：' + String(input.sort.field))
      view.sort = { field: field.key, dir: String(input.sort.dir || 'asc') === 'desc' ? 'desc' : 'asc' }
    }
  }
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

function queryValue(record, table, key, store) {
  const field = fieldByKey(table, key)
  if (field === null) return undefined
  if (field.type === 'formula' || field.type === 'reverse') return computedRecord(record, table, store)[key]
  return record.values[key]
}

function queryFilter(record, table, filter, store) {
  const value = queryValue(record, table, filter.field, store)
  const text = Array.isArray(value) ? value.join(', ') : String(value === undefined || value === null ? '' : value)
  const needle = String(filter.value === undefined ? '' : filter.value)
  if (filter.op === 'empty') return text === ''
  if (filter.op === 'notempty') return text !== ''
  if (filter.op === 'contains') return text.toLowerCase().indexOf(needle.toLowerCase()) >= 0
  if (filter.op === 'eq') return text === needle
  if (filter.op === 'neq') return text !== needle
  const a = Number(value)
  const b = Number(needle)
  if (Number.isFinite(a) && Number.isFinite(b)) {
    if (filter.op === 'gt') return a > b
    if (filter.op === 'gte') return a >= b
    if (filter.op === 'lt') return a < b
    if (filter.op === 'lte') return a <= b
  }
  if (filter.op === 'gt') return text > needle
  if (filter.op === 'gte') return text >= needle
  if (filter.op === 'lt') return text < needle
  if (filter.op === 'lte') return text <= needle
  return true
}

function normalizeFilter(table, filter) {
  if (filter === null || typeof filter !== 'object') throw new NativeTableError('筛选条件不合法')
  const field = fieldByKey(table, String(filter.field || ''))
  if (field === null) throw new NativeTableError('筛选字段不存在：' + String(filter.field))
  const op = String(filter.op || 'eq')
  if (!['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'notempty'].includes(op)) throw new NativeTableError('不支持的筛选操作：' + op)
  return { field: field.key, op: op, value: filter.value === undefined || filter.value === null ? '' : String(filter.value) }
}

/** 服务端查询：筛选 + 排序 + 分页。 */
export function queryTable(file, tableId, options = {}) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const filters = Array.isArray(options.filters) ? options.filters.slice(0, 5).map(function (filter) { return normalizeFilter(table, filter) }) : []
  let records = table.records.filter(function (record) {
    return filters.every(function (filter) { return queryFilter(record, table, filter, store) })
  })
  const sort = options.sort && typeof options.sort === 'object' ? options.sort : null
  if (sort !== null) {
    const sortField = fieldByKey(table, String(sort.field || ''))
    if (sortField === null) throw new NativeTableError('排序字段不存在：' + String(sort.field))
    const dir = String(sort.dir || 'asc') === 'desc' ? -1 : 1
    records = records.slice().sort(function (a, b) {
      const av = queryValue(a, table, sortField.key, store)
      const bv = queryValue(b, table, sortField.key, store)
      const an = Number(av)
      const bn = Number(bv)
      const result = Number.isFinite(an) && Number.isFinite(bn) ? an - bn : String(av === undefined ? '' : av).localeCompare(String(bv === undefined ? '' : bv))
      return result * dir
    })
  }
  const pageSize = Math.max(1, Math.min(200, Number(options.pageSize || 50) || 50))
  const total = records.length
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.max(1, Math.min(pages, Number(options.page || 1) || 1))
  const start = (page - 1) * pageSize
  return {
    id: table.id,
    name: table.name,
    fields: table.fields || [],
    views: table.views || [],
    total: total,
    page: page,
    page_size: pageSize,
    pages: pages,
    records: records.slice(start, start + pageSize).map(function (record) { return decorateRecord(record, table, store) }),
  }
}

/** 聚合：count/sum/avg/min/max，可按字段分组。 */
export function aggregateTable(file, tableId, options = {}) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const metrics = Array.isArray(options.metrics) && options.metrics.length > 0
    ? options.metrics
    : [{ field: '*', op: 'count' }]
  const groupKey = options.groupBy ? String(options.groupBy) : ''
  if (groupKey !== '' && fieldByKey(table, groupKey) === null) throw new NativeTableError('分组字段不存在：' + groupKey)
  for (const metric of metrics) {
    const op = String(metric.op || 'count')
    if (!['count', 'sum', 'avg', 'min', 'max'].includes(op)) throw new NativeTableError('不支持的聚合：' + op)
    if (metric.field !== '*' && fieldByKey(table, String(metric.field || '')) === null) throw new NativeTableError('聚合字段不存在：' + String(metric.field))
  }
  const groups = new Map()
  for (const record of table.records) {
    const key = groupKey === '' ? '全部' : String(queryValue(record, table, groupKey, store) || '（空）')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(record)
  }
  const rows = []
  for (const [group, records] of groups) {
    const row = { group: group, count: records.length }
    for (const metric of metrics) {
      const name = String(metric.op) + '_' + String(metric.field || '*')
      if (metric.op === 'count') { row[name] = records.length; continue }
      const numbers = records.map(function (record) { return Number(queryValue(record, table, String(metric.field), store)) }).filter(function (value) { return Number.isFinite(value) })
      if (numbers.length === 0) { row[name] = 0; continue }
      if (metric.op === 'sum') row[name] = numbers.reduce(function (a, b) { return a + b }, 0)
      if (metric.op === 'avg') row[name] = numbers.reduce(function (a, b) { return a + b }, 0) / numbers.length
      if (metric.op === 'min') row[name] = Math.min.apply(null, numbers)
      if (metric.op === 'max') row[name] = Math.max.apply(null, numbers)
    }
    rows.push(row)
  }
  return { group_by: groupKey, rows: rows }
}

export function createView(file, tableId, input = {}) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const name = String(input.name || '').trim()
  if (name === '') throw new NativeTableError('视图名必填')
  if ((table.views || []).some(function (item) { return item.name === name })) throw new NativeTableError('视图已存在：' + name)
  const type = String(input.type || 'grid')
  if (!['grid', 'kanban', 'calendar'].includes(type)) throw new NativeTableError('不支持的视图类型：' + type)
  const view = { name: name.slice(0, 40), type: type, filters: [], sort: null }
  if (type === 'kanban') {
    const field = fieldByKey(table, String(input.groupBy || ''))
    if (field === null || field.type !== 'select') throw new NativeTableError('看板需要单选分组字段')
    view.group_by = field.key
  }
  if (type === 'calendar') {
    const field = fieldByKey(table, String(input.dateField || ''))
    if (field === null || field.type !== 'date') throw new NativeTableError('日历需要日期字段')
    view.date_field = field.key
  }
  table.views.push(view)
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

export function deleteView(file, tableId, viewName) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const index = (table.views || []).findIndex(function (item) { return item.name === String(viewName || '') })
  if (index < 0) throw new NativeTableError('视图不存在：' + String(viewName))
  table.views.splice(index, 1)
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

function backupDir(file) {
  return path.join(path.dirname(target(file)), 'backups')
}

function validateImport(payload) {
  if (payload === null || typeof payload !== 'object' || !Array.isArray(payload.tables)) throw new NativeTableError('备份结构不正确')
  if (payload.version !== undefined && Number(payload.version) > STORE_VERSION) throw new NativeTableError('备份版本高于当前支持')
  if (payload.tables.length > MAX_TABLES) throw new NativeTableError('备份表数量超限')
  return payload.tables.map(function (table) {
    if (table === null || typeof table !== 'object' || !Array.isArray(table.fields) || !Array.isArray(table.records)) throw new NativeTableError('备份中的表结构不正确')
    if (table.records.length > MAX_RECORDS) throw new NativeTableError('备份单表记录超限')
    return table
  })
}

/** 备份当前库，返回备份文件名。 */
export function backupStore(file) {
  const source = target(file)
  const dir = backupDir(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tables = fs.existsSync(source) ? readStore(file).tables : []
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const name = 'native-tables-' + stamp + '.json'
  const full = path.join(dir, name)
  fs.writeFileSync(full, JSON.stringify({ version: STORE_VERSION, exported_at: new Date().toISOString(), tables: tables }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  try { fs.chmodSync(full, 0o600) } catch (error) { void error }
  return { name: name, size: fs.statSync(full).size }
}

/** 列出备份。 */
export function listBackups(file) {
  const dir = backupDir(file)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(function (name) { return name.endsWith('.json') }).sort().reverse().map(function (name) {
    const stat = fs.statSync(path.join(dir, name))
    return { name: name, size: stat.size, mtime: stat.mtime.toISOString() }
  })
}

/** 恢复备份：先备份当前库，再替换。 */
export function restoreBackup(file, name) {
  const safe = String(name || '')
  if (!/^[A-Za-z0-9._-]+\.json$/.test(safe)) throw new NativeTableError('备份文件名不合法')
  const full = path.join(backupDir(file), safe)
  if (!fs.existsSync(full)) throw new NativeTableError('备份不存在：' + safe)
  let payload
  try {
    payload = JSON.parse(fs.readFileSync(full, 'utf8'))
  } catch (error) {
    throw new NativeTableError('备份不是合法 JSON')
  }
  const tables = validateImport(payload)
  backupStore(file)
  writeStore({ tables: tables }, file)
  return { ok: true, restored: tables.length }
}

/** 导出整库 JSON。 */
export function exportStore(file) {
  const store = readStore(file)
  return { version: STORE_VERSION, exported_at: new Date().toISOString(), tables: store.tables }
}

/** 导入整库 JSON（替换）；先备份当前库。 */
export function importStore(file, payload) {
  const tables = validateImport(payload)
  backupStore(file)
  writeStore({ tables: tables }, file)
  return { ok: true, imported: tables.length }
}

export function deleteRecords(file, tableId, ids) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String))
  if (wanted.size === 0) throw new NativeTableError('未选择记录')
  const before = table.records.length
  table.records = table.records.filter(function (record) { return !wanted.has(record.id) })
  if (table.records.length === before) throw new NativeTableError('没有匹配记录')
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

/** 字段上移/下移。 */
export function moveField(file, tableId, key, dir) {
  const store = readStore(file)
  const table = findTableForWrite(store, tableId)
  const index = (table.fields || []).findIndex(function (item) { return item.key === String(key || '') })
  if (index < 0) throw new NativeTableError('字段不存在：' + String(key))
  const target = String(dir) === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= table.fields.length) return decorate(table, store)
  const fields = table.fields.slice()
  const temp = fields[index]
  fields[index] = fields[target]
  fields[target] = temp
  table.fields = fields
  table.updated_at = new Date().toISOString()
  writeStore(store, file)
  return decorate(table, store)
}

export function tableToCsv(table) {
  const fields = (table.fields || []).filter(function (field) { return field.type !== 'formula' && field.type !== 'reverse' })
  const escape = function (value) {
    const text = Array.isArray(value) ? value.join('; ') : String(value === undefined || value === null ? '' : value)
    return '"' + text.replace(/"/g, '""') + '"'
  }
  const lines = [fields.map(function (field) { return escape(field.label) }).join(',')]
  for (const record of table.records || []) {
    lines.push(fields.map(function (field) { return escape(record.values[field.key]) }).join(','))
  }
  return lines.join('\n')
}
