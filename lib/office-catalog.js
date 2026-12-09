// 办公管理：开源/源可用智能表引擎目录 + 可复制的智能表 schema 设计模板。
// 只登记能力与许可证，不安装、不写入任何外部实例。

export const OFFICE_ENGINES = Object.freeze([
  {
    id: 'apitable',
    name: 'APITable',
    name_zh: 'APITable（飞书多维表格开源替代）',
    repo: 'apitable/apitable',
    stars: 15667,
    license: { spdx: 'AGPL-3.0', label: 'AGPL-3.0', openSource: true, note: 'OSI 开源；自托管/二次分发需遵守 AGPL。' },
    deploy: 'Docker Compose + MySQL/Redis',
    api: 'REST',
    mcp: { status: 'none', label: '无官方 MCP', note: '可用 REST API 自建 MCP/代理。' },
    capabilities: { grid: true, kanban: true, calendar: true, form: true, formula: true, link: true, automation: true, api: true },
    summary: 'API 优先的协同表格，字段/视图/公式/关联/自动化完整，最接近飞书多维表格。',
    docs: 'https://github.com/apitable/apitable',
    tags: ['国内友好', 'API 优先', 'AGPL'],
  },
  {
    id: 'grist',
    name: 'Grist',
    name_zh: 'Grist（电子表格 + 数据库）',
    repo: 'gristlabs/grist-core',
    stars: 12100,
    license: { spdx: 'Apache-2.0', label: 'Apache-2.0', openSource: true, note: '宽松开源；商业托管功能另有付费版。' },
    deploy: 'Docker / Node',
    api: 'REST + Webhooks',
    mcp: { status: 'official', label: '官方 MCP', note: 'mcp-server-grist（Python），以官方文档为准。' },
    capabilities: { grid: true, kanban: false, calendar: false, form: false, formula: true, link: true, automation: true, api: true },
    summary: '公式/Python 能力最强，适合复杂计算、数据清洗与“表格里写逻辑”。',
    docs: 'https://github.com/gristlabs/grist-core',
    tags: ['公式强', 'Python', 'Apache-2.0'],
  },
  {
    id: 'teable',
    name: 'Teable',
    name_zh: 'Teable（Postgres 智能表）',
    repo: 'teableio/teable',
    stars: 21990,
    license: { spdx: 'AGPL-3.0 (core)', label: 'AGPL-3.0 core', openSource: true, note: '核心开源；GitHub 显示自定义 LICENSE，商用前核对。' },
    deploy: 'Docker + Postgres',
    api: 'REST',
    mcp: { status: 'community', label: '社区 MCP（npx teable-mcp）', note: 'Teable API Token + TEABLE_BASE_URL。' },
    capabilities: { grid: true, kanban: true, calendar: true, form: true, formula: true, link: true, automation: false, api: true },
    summary: '基于 Postgres 的高性能智能表，视图与关联强，适合作为业务数据库前端。',
    docs: 'https://github.com/teableio/teable',
    tags: ['Postgres', '高性能', 'AGPL core'],
  },
  {
    id: 'baserow',
    name: 'Baserow',
    name_zh: 'Baserow（数据库 + 应用 + 自动化）',
    repo: 'baserow/baserow',
    stars: 6341,
    license: { spdx: 'MIT (core)', label: 'MIT core + 商业附加', openSource: true, note: '核心 MIT；企业功能/托管为商业许可。' },
    deploy: 'Docker Compose + Postgres',
    api: 'REST',
    mcp: { status: 'community', label: '社区 MCP', note: 'npm 社区包，质量/维护需评估。' },
    capabilities: { grid: true, kanban: true, calendar: true, form: true, formula: true, link: true, automation: true, api: true },
    summary: '数据库 + 应用页面 + 自动化一体，适合做内部工具与轻应用。',
    docs: 'https://github.com/baserow/baserow',
    tags: ['MIT core', '自动化', '应用搭建'],
  },
  {
    id: 'nocodb',
    name: 'NocoDB',
    name_zh: 'NocoDB（给现有数据库加智能表）',
    repo: 'nocodb/nocodb',
    stars: 65536,
    license: { spdx: 'Sustainable Use License', label: 'Sustainable Use（源可用）', openSource: false, note: '非 OSI 开源；内部自托管通常可用，对外提供服务需看许可。' },
    deploy: 'Docker + Postgres/MySQL/SQLite',
    api: 'REST',
    mcp: { status: 'community', label: '社区 MCP', note: '多个社区实现，需自评质量。' },
    capabilities: { grid: true, kanban: true, calendar: true, form: true, formula: true, link: true, automation: false, api: true },
    summary: '直接连接现有 MySQL/Postgres/SQLite，把已有库变成智能表，迁移成本最低。',
    docs: 'https://github.com/nocodb/nocodb',
    tags: ['源可用', '连现有库', '社区大'],
  },
])

export const FIELD_TYPES = Object.freeze([
  { id: 'text', label: '单行文本' },
  { id: 'longtext', label: '多行文本' },
  { id: 'select', label: '单选' },
  { id: 'multiselect', label: '多选' },
  { id: 'number', label: '数字' },
  { id: 'percent', label: '百分比' },
  { id: 'date', label: '日期' },
  { id: 'user', label: '成员' },
  { id: 'link', label: '关联记录' },
  { id: 'formula', label: '公式' },
])

export const TABLE_TEMPLATES = Object.freeze([
  {
    id: 'project-tasks',
    name: '项目任务',
    summary: '状态看板 + 截止日期 + 逾期公式，适合交付型项目。',
    fields: [
      { key: 'title', label: '任务名称', type: 'text', required: true },
      { key: 'status', label: '状态', type: 'select', options: ['未开始', '进行中', '阻塞', '完成'] },
      { key: 'owner', label: '负责人', type: 'user' },
      { key: 'due', label: '截止日期', type: 'date' },
      { key: 'priority', label: '优先级', type: 'select', options: ['P0', 'P1', 'P2'] },
      { key: 'progress', label: '进度', type: 'percent' },
    ],
    views: [
      { name: '全部任务', type: 'grid' },
      { name: '按状态', type: 'kanban', groupBy: 'status' },
      { name: '按截止日期', type: 'calendar', dateField: 'due' },
    ],
    formulas: [{ name: '逾期', expression: 'IF(AND(due < TODAY(), status != "完成"), "逾期", "正常")', description: '截止日期已过且未完成。' }],
  },
  {
    id: 'crm-followup',
    name: '客户跟进',
    summary: '销售阶段看板 + 下次跟进倒计时，避免漏跟。',
    fields: [
      { key: 'company', label: '客户', type: 'text', required: true },
      { key: 'contact', label: '联系人', type: 'text' },
      { key: 'stage', label: '阶段', type: 'select', options: ['线索', '沟通', '方案', '谈判', '成交', '流失'] },
      { key: 'next_follow', label: '下次跟进', type: 'date' },
      { key: 'amount', label: '预计金额', type: 'number' },
      { key: 'owner', label: '负责人', type: 'user' },
    ],
    views: [
      { name: '全部客户', type: 'grid' },
      { name: '按阶段', type: 'kanban', groupBy: 'stage' },
    ],
    formulas: [{ name: '跟进倒计时', expression: 'DAYS(next_follow, TODAY())', description: '距离下次跟进的天数。' }],
  },
  {
    id: 'content-calendar',
    name: '内容日历',
    summary: '渠道/状态/发布日期，适合运营排期。',
    fields: [
      { key: 'title', label: '标题', type: 'text', required: true },
      { key: 'channel', label: '渠道', type: 'select', options: ['公众号', '视频号', '小红书', '官网'] },
      { key: 'status', label: '状态', type: 'select', options: ['选题', '撰写', '审核', '已发布'] },
      { key: 'publish_at', label: '发布日期', type: 'date' },
      { key: 'owner', label: '负责人', type: 'user' },
      { key: 'asset', label: '素材链接', type: 'text' },
    ],
    views: [
      { name: '发布日历', type: 'calendar', dateField: 'publish_at' },
      { name: '全部内容', type: 'grid' },
      { name: '按状态', type: 'kanban', groupBy: 'status' },
    ],
    formulas: [],
  },
  {
    id: 'inventory',
    name: '库存台账',
    summary: '库存/安全库存/补货提醒，适合轻量仓储。',
    fields: [
      { key: 'sku', label: 'SKU', type: 'text', required: true },
      { key: 'name', label: '名称', type: 'text', required: true },
      { key: 'category', label: '分类', type: 'select', options: ['原料', '包材', '成品'] },
      { key: 'stock', label: '当前库存', type: 'number' },
      { key: 'safety', label: '安全库存', type: 'number' },
      { key: 'price', label: '单价', type: 'number' },
    ],
    views: [{ name: '库存总表', type: 'grid' }],
    formulas: [{ name: '补货提醒', expression: 'IF(stock <= safety, "需补货", "充足")', description: '低于安全库存时提示。' }],
  },
])

const ENGINE_NOTES = Object.freeze({
  apitable: '字段类型按 APITable 的 FieldType 映射；关联字段需先建目标表。',
  grist: '公式使用 Grist 的 Python 公式语法；列表类型用 Ref/ReferenceList。',
  teable: '字段类型使用 Teable FieldType；视图筛选需在 API 里另建 filter。',
  baserow: '字段类型使用 Baserow field type；公式字段需在表格里创建后再填 formula。',
  nocodb: '字段类型使用 NocoDB UIDT 类型；关联字段用 LinkToAnotherRecord。',
})

export function findEngine(id) {
  return OFFICE_ENGINES.find(function (engine) { return engine.id === String(id || '') }) || null
}

export function findTemplate(id) {
  return TABLE_TEMPLATES.find(function (template) { return template.id === String(id || '') }) || null
}

/** 生成可复制的通用 schema；不调用任何外部 API。 */
export function buildPortableSchema(templateId, engineId) {
  const template = findTemplate(templateId)
  if (template === null) return { ok: false, error: '未知模板：' + String(templateId) }
  const engine = engineId === undefined || engineId === '' ? null : findEngine(engineId)
  if (engineId !== undefined && engineId !== '' && engine === null) return { ok: false, error: '未知引擎：' + String(engineId) }
  return {
    ok: true,
    schema: {
      version: 1,
      engine: engine === null ? 'generic' : engine.id,
      table: {
        name: template.name,
        fields: template.fields,
        views: template.views,
        formulas: template.formulas,
      },
      notes: engine === null ? '通用 schema；落库前按目标引擎映射字段类型与公式语法。' : ENGINE_NOTES[engine.id],
    },
  }
}

export function officeCatalog() {
  return {
    ok: true,
    engines: OFFICE_ENGINES,
    templates: TABLE_TEMPLATES,
    fieldTypes: FIELD_TYPES,
    counts: {
      engines: OFFICE_ENGINES.length,
      openSource: OFFICE_ENGINES.filter(function (engine) { return engine.license.openSource === true }).length,
      withMcp: OFFICE_ENGINES.filter(function (engine) { return engine.mcp.status !== 'none' }).length,
      templates: TABLE_TEMPLATES.length,
    },
  }
}
