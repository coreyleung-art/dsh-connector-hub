/**
 * 资源查询结果解析（M15）：把 CLI 输出转成结构化卡片。
 * 输入是只读模板的 stdout（字符串），不信任内容；解析失败时回退为文本行。
 */

const MAX_ROWS = 50

function unwrap(value) {
  let current = value
  if (current && typeof current === 'object' && current.Response && typeof current.Response === 'object') current = current.Response
  return current
}

function pick(obj, keys) {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key]
  }
  return ''
}

/** 已知列表容器，按顺序取第一个数组。 */
const LIST_KEYS = ['Functions', 'InstanceSet', 'functionSet', 'services', 'items', 'apps', 'projects', 'Instances', 'data']

function findList(parsed) {
  const root = unwrap(parsed)
  if (Array.isArray(root)) return root
  for (const key of LIST_KEYS) {
    if (Array.isArray(root[key])) return root[key]
  }
  for (const value of Object.values(root)) {
    if (value && Array.isArray(value.value)) return value.value
  }
  return null
}

const COLUMNS = {
  name: ['名称', ['FunctionName', 'name', 'InstanceName', 'InstanceId', 'ServiceName', 'functionName', 'projectId']],
  status: ['状态', ['State', 'InstanceStatus', 'Status', 'state', 'status', 'FunctionStatus']],
  runtime: ['运行时', ['Runtime', 'runtime', 'Engine']],
  updated: ['更新时间', ['LastModified', 'UpdateTime', 'UpdatedAt', 'updateTime', 'ModifyTime']],
  region: ['地域', ['Region', 'Location', 'location', 'region']],
  detail: ['详情', ['Description', 'description', 'ProjectId', 'project_id', 'MemorySize']],
}

export const RESOURCE_TEMPLATE_LABELS = Object.freeze({
  'lambda-list': 'Lambda 函数',
  's3-ls': 'S3 存储桶',
  'funcapp-list': 'Azure 函数应用',
  'run-list': 'Cloud Run 服务',
  projects: 'Firebase 项目',
  lighthouse: 'Lighthouse 实例',
  'scf-list': 'SCF 函数',
  'cvm-list': 'CVM 实例',
  envs: 'CloudBase 环境',
})

/**
 * @param {string} templateId
 * @param {string|string[]} stdout
 * @returns {{ title:string, columns:{key:string,label:string}[], rows:Record<string,string>[], truncated:boolean } | null}
 */
export function parseResources(templateId, stdout) {
  const text = Array.isArray(stdout) ? stdout.join('\n') : String(stdout || '')
  const trimmed = text.trim()
  if (trimmed === '') return null
  let parsed = null
  try {
    parsed = JSON.parse(trimmed)
  } catch (error) {
    parsed = null
  }
  const title = RESOURCE_TEMPLATE_LABELS[String(templateId || '')] || '资源'
  if (parsed !== null) {
    const list = findList(parsed)
    if (Array.isArray(list) && list.length > 0 && typeof list[0] === 'object' && list[0] !== null) {
      const keys = Object.keys(COLUMNS).filter(function (group) {
        return list.some(function (item) { return pick(item, COLUMNS[group][1]) !== '' })
      })
      const columns = keys.map(function (key) { return { key: key, label: COLUMNS[key][0] } })
      const rows = list.slice(0, MAX_ROWS).map(function (item) {
        const row = {}
        for (const key of keys) row[key] = String(pick(item, COLUMNS[key][1])).slice(0, 120)
        return row
      })
      return { title: title, columns: columns, rows: rows, truncated: list.length > MAX_ROWS }
    }
  }
  // 回退：按行展示（过滤空行），保留前 50 行
  const lines = trimmed.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)
  if (lines.length === 0) return null
  return {
    title: title,
    columns: [{ key: 'line', label: '输出' }],
    rows: lines.slice(0, MAX_ROWS).map(function (line) { return { line: line.slice(0, 160) } }),
    truncated: lines.length > MAX_ROWS,
  }
}
