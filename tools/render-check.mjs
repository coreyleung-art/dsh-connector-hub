/**
 * 离屏渲染检查 V3：真实 React SSR 渲染 client.js 的每个界面，不需要浏览器。
 *
 * 覆盖：模块注册、apply 槽位/快捷键、HubPanel 三种视图、四个 Provider 卡、
 * MCP 行两态、专家/技能行、CLI 卡两态、MCP 推荐卡三态、飞书一键卡、空态/搜索/按钮/图标。
 *
 * 用法：node tools/render-check.mjs
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { officeCatalog, buildPortableSchema } from '../lib/office-catalog.js'

const root = new URL('../', import.meta.url)
const depsDir = process.env.DSH_RENDER_DEPS
  || 'C:/Users/YOUR_USERNAME/Documents/deepseek-harness/default-workspace/connector-hub/tools/preview-deps'
const requireDeps = createRequire('file:///' + depsDir.replace(/\\/g, '/') + '/package.json')
const React = requireDeps('react')
const { renderToStaticMarkup } = requireDeps('react-dom/server')
const h = React.createElement

const source = readFileSync(new URL('client.js', root), 'utf8')
let definition
const listeners = { keydown: [] }
const windowStub = {
  __ModuleLoader__: { load(config) { definition = config } },
  addEventListener(type, handler) { if (listeners[type] === undefined) listeners[type] = []; listeners[type].push(handler) },
  removeEventListener(type, handler) { listeners[type] = (listeners[type] || []).filter((entry) => entry !== handler) },
  open() { return {} },
  setTimeout,
  clearTimeout,
}
const sandbox = {
  window: windowStub,
  document: {
    activeElement: null,
    createElement() { return { style: {}, select() {}, value: '' } },
    body: { appendChild() {}, removeChild() {} },
    execCommand() { return true },
  },
  navigator: { clipboard: { writeText: async () => {} } },
  fetch: async () => { throw new Error('render-check 不应发网络请求') },
  console,
  setTimeout,
  clearTimeout,
}
vm.createContext(sandbox)
vm.runInNewContext(source, sandbox, { filename: 'client.js' })

if (definition === undefined || typeof definition.factory !== 'function') throw new Error('client.js 没有注册模块定义')
if (definition.id !== 'dsh-connector-hub') throw new Error('模块 id 不对：' + definition.id)
const plugin = definition.factory(function fakeRequire(name) {
  if (name === 'react') return React
  throw new Error('未预期的 require：' + name)
})
if (!plugin.__internals) throw new Error('缺少 __internals')
const I = plugin.__internals

const problems = []
function check(condition, message) { if (!condition) problems.push(message) }

// ------------------------------------------------------------ apply 断言
const registrations = []
const disposers = []
const ctx = {
  effect(run) { const dispose = run(); if (typeof dispose === 'function') disposers.push(dispose); return () => { if (typeof dispose === 'function') dispose() } },
  slots: { inject(slot, factory) { return factory() }, register(options, component) { registrations.push({ options, component }); return () => {} } },
  locale: { current: () => 'zh', t: (key) => key, subscribe: () => () => {} },
  layout: { selectPanel() {} },
}
plugin.apply(ctx)
check(registrations.length === 4, '期望注册 4 个槽位，实际 ' + registrations.length)
const slotNames = registrations.map((entry) => entry.options.name).sort()
check(slotNames.join(',') === 'main,plugins.bundle.config,shell.overlay,sidebar.panellist', '槽位不对：' + slotNames.join(','))
check((listeners.keydown || []).length === 1, '期望 1 个 keydown 监听')
for (const dispose of disposers) dispose()
check((listeners.keydown || []).length === 0, 'dispose 后快捷键监听未移除')

// ---------------------------------------------------------------- 渲染
const surfaces = []
function render(label, element) {
  try {
    const html = renderToStaticMarkup(element)
    surfaces.push({ label, bytes: html.length })
    check(html.length > 0, label + ' 渲染为空')
    return html
  } catch (error) {
    problems.push(label + ' 渲染失败：' + (error && error.message ? error.message : String(error)))
    return ''
  }
}

const panel = render('HubPanel 主视图', h(I.HubPanel, { view: 'main' }))
check(panel.includes('中枢'), 'HubPanel 缺少标题「中枢」')
check(panel.includes('连接器') && panel.includes('专家') && panel.includes('技能'), 'HubPanel 三 tab 缺失')
check(panel.includes('MCP 服务器') && panel.includes('SaaS 账号') && panel.includes('推荐 MCP'), 'HubPanel 分区缺失')
render('HubPanel summary', h(I.HubPanel, { view: 'summary' }))
render('HubPanel 插件详情页', h(I.HubPanel, { view: 'page' }))

const PROVIDERS = [
  { id: 'github', title: 'GitHub', configured: false, mode: 'anonymous', detail: '未配置 GITHUB_TOKEN：匿名只读。', requiredSecrets: [{ key: 'GITHUB_TOKEN', present: false }], tools: ['a', 'b'] },
  { id: 'gitee', title: 'Gitee', configured: true, detail: '已配置。', requiredSecrets: [{ key: 'GITEE_TOKEN', present: true }], tools: ['a'] },
  { id: 'tailscale', title: 'Tailscale', configured: false, detail: '缺 key。', requiredSecrets: [{ key: 'TAILSCALE_API_KEY', label: 'Tailscale API 密钥', present: true }, { key: 'TAILSCALE_TAILNET', label: 'Tailnet 名称（如 example.com）', present: false }], tools: ['a'] },
  { id: 'dropbox', title: 'Dropbox', configured: false, detail: '缺 token。', requiredSecrets: [{ key: 'DROPBOX_ACCESS_TOKEN', present: false }], tools: ['a'] },
]
for (const provider of PROVIDERS) {
  const html = render('ProviderCard ' + provider.id, h(I.ProviderCard, { provider }))
  check(html.includes('授权页'), provider.id + ' 缺少授权页按钮')
  check(html.includes('配置'), provider.id + ' 缺少配置按钮')
}
const tailscaleHtml = render('ProviderCard tailscale 部分配置', h(I.ProviderCard, { provider: PROVIDERS.find((item) => item.id === 'tailscale') }))
check(tailscaleHtml.includes('还差 1 项'), 'Tailscale 部分配置缺少「还差 1 项」')
check(tailscaleHtml.includes('TAILSCALE_TAILNET'), 'Tailscale 部分配置缺少缺失键名')
check(tailscaleHtml.includes('Tailnet 名称'), 'Tailscale 部分配置缺少中文说明')
check(tailscaleHtml.includes('测试'), 'ProviderCard 缺少连接测试')

check(render('McpRow 运行中', h(I.McpRow, { row: { rowId: 'mcp-x', serverName: 'notion', name_zh: 'Notion 协作笔记', transport: 'stdio', target: 'node.exe', enabled: true, fiberPhase: 'active' }, onCopied() {} })).includes('运行中'), 'McpRow 缺少运行中状态')
const mcpRowHtml = render('McpRow 中文名', h(I.McpRow, { row: { rowId: 'mcp-x', serverName: 'notion', name_zh: 'Notion 协作笔记', transport: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], envKeys: ['NOTION_TOKEN'], enabled: true, fiberPhase: 'active' }, onCopied() {} }))
check(mcpRowHtml.includes('协作笔记'), 'McpRow 缺少中文名')
check(mcpRowHtml.includes('测试') && mcpRowHtml.includes('停用'), 'McpRow 缺少测试/启停操作')
const mcpDetailHtml = render('McpRow 展开详情', h(I.McpRow, {
  open: true,
  row: { rowId: 'mcp-x', serverName: 'notion', name_zh: 'Notion 协作笔记', transport: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], envKeys: ['NOTION_TOKEN'], enabled: true, fiberPhase: 'active' },
  result: { ok: true, latency_ms: 120, server: { name: 'notion', version: '1.0.0' }, tools: [{ name: 'search' }, { name: 'fetch' }] },
  onCopied() {},
}))
check(mcpDetailHtml.includes('npx -y @notionhq/notion-mcp-server'), 'McpRow 详情缺少命令')
check(mcpDetailHtml.includes('连接成功'), 'McpRow 详情缺少测试结果')
check(mcpDetailHtml.includes('search'), 'McpRow 详情缺少工具列表')
check(render('McpRow 待启用', h(I.McpRow, { row: { rowId: 'mcp-y', serverName: 'firecrawl', transport: 'stdio', enabled: false }, onCopied() {} })).includes('待启用'), 'McpRow 缺少待启用状态')

check(render('ExpertRow 默认', h(I.ExpertRow, { expert: { id: 'standard', name: '标准', description: '默认角色', isDefault: true, pluginCount: 12 }, onCopied() {} })).includes('默认'), 'ExpertRow 缺少默认徽标')
check(render('ExpertRow 异常', h(I.ExpertRow, { expert: { id: 'x', name: '坏角色', broken: '激活失败' }, onCopied() {} })).includes('异常'), 'ExpertRow 缺少异常徽标')
const skillRow = render('SkillRow', h(I.SkillRow, { skill: { name: 'office-xlsx', description: '读写 Excel', source: 'bundled', provider: 'dsh-skill-office', modelInvocable: false, path: 'C:/skills/office' }, onCopied() {} }))
check(skillRow.includes('仅用户'), 'SkillRow 缺少仅用户徽标')
check(skillRow.includes('内置'), 'SkillRow 缺少来源徽标')
const skillCatalogHtml = render('SkillCatalogCard', h(I.SkillCatalogCard, {
  skill: { id: 'quarkclouddrive', name: '夸克网盘官方 Skill', license: 'Apache-2.0', summary: '上传/下载/搜索', requires: ['Node.js >= 16'], install: 'bash install.sh', repo: 'quark-clouddrive/quarkclouddrive_offical' },
  onCopied() {}, onInstall() {},
}))
check(skillCatalogHtml.includes('Apache-2.0'), 'SkillCatalogCard 缺少许可证')
check(skillCatalogHtml.includes('让 agent 安装'), 'SkillCatalogCard 缺少安装动作')

const cliOn = render('CliRow 已装', h(I.CliRow, { entry: { id: 'lark-cli', bin: 'lark-cli', name_zh: '飞书官方命令行', install: 'npm i -g @larksuite/cli', authHint: 'lark-cli auth', consoleUrl: 'https://open.feishu.cn/app', detected: { installed: true, version: 'lark-cli/1.0.98', path: 'C:/bin/lark.exe' } }, onCopied() {} }))
check(cliOn.includes('已安装'), 'CliRow 缺少已安装徽标')
check(cliOn.includes('1.0.98'), 'CliRow 缺少版本号')
check(cliOn.includes('飞书官方命令行'), 'CliRow 缺少中文名称')
check(render('CliRow 未装', h(I.CliRow, { entry: { id: 'wecom-cli', bin: 'wecom-cli', install: 'npm i -g @wecom/cli', detected: { installed: false } }, onCopied() {} })).includes('未安装'), 'CliRow 缺少未安装徽标')
check(render('CliRow 可达', h(I.CliRow, { entry: { id: 'aws', bin: 'aws', detected: { installed: true, version: 'aws-cli/2.17.0' } }, phase: 'reachable', onCopied() {} })).includes('可达'), 'CliRow 缺少可达徽标')

const officialCard = render('McpCatalogCard 官方', h(I.McpCatalogCard, { entry: { id: 'notion-mcp', name: 'Notion MCP', name_zh: 'Notion 协作笔记 MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['NOTION_TOKEN'], envKeyLabels: { NOTION_TOKEN: 'Notion 集成令牌' }, installHint: 'npx -y @notionhq/notion-mcp-server', consoleUrl: 'https://www.notion.so/my-integrations', authUrl: 'https://developers.notion.com' }, onCopied() {} }))
check(officialCard.includes('复制配置'), 'McpCatalogCard 缺少复制配置')
check(officialCard.includes('Notion 集成令牌'), 'McpCatalogCard 缺少中文变量说明')
check(officialCard.includes('Notion 协作笔记 MCP'), 'McpCatalogCard 缺少中文名称')
check(officialCard.includes('生成补丁'), 'McpCatalogCard 缺少生成补丁')
check(!officialCard.includes('官方'), '官方卡片不应再出现冗余「官方」徽标（V4 降噪）')
check(render('McpCatalogCard 社区', h(I.McpCatalogCard, { entry: { id: 'wecom-mcp', name: '企微 MCP', kind: 'mcp-stdio', trust: '社区', envKeys: ['WECOM_SECRET'], installHint: 'npx -y wecom-mcp', note: '企微一键创建只对服务商开放。' }, onCopied() {} })).includes('社区'), 'McpCatalogCard 缺少社区徽标')

const feishuCard = render('McpCatalogCard 飞书（一键创建）', h(I.McpCatalogCard, {
  entry: { id: 'feishu-dsh-bundle', name: '飞书 MCP（DSH 插件）', kind: 'bundle', trust: '社区 · 适配 DSH', installHint: 'plugin_manager action=install_bundle', envKeys: ['appId', 'appSecret'], note: '设备授权流：直接新建应用。' },
  onCopied() {},
}))
check(feishuCard.includes('复制配置'), '飞书卡缺少复制配置')
check(feishuCard.includes('说明'), '飞书卡缺少说明折叠')
const machineSnapshot = {
  feishu: {
    phase: 'created',
    since: new Date().toISOString(),
    last_error: '',
    artifacts: { app_id_masked: 'cli_abc…1234' },
    live: { app_id: 'cli_abc123', domain: 'https://open.feishu.cn', token_expires_at: '' },
    redirect_uri: 'http://127.0.0.1:60459/connector-hub/feishu/oauth/callback',
  },
}
const feishuMachine = render('FeishuMachine 已创建待回调', h(I.FeishuMachine, { snapshot: machineSnapshot }))
for (const label of ['已创建，待登记回调', '发起用户授权', '回调地址']) {
  check(feishuMachine.includes(label), 'FeishuMachine 缺少：' + label)
}
const feishuDone = render('FeishuMachine 已完成', h(I.FeishuMachine, { snapshot: { feishu: Object.assign({}, machineSnapshot.feishu, { phase: 'authorized' }) } }))
check(feishuDone.includes('闭环完成'), 'FeishuMachine 完成态缺少闭环提示')

render('EmptyState', h(I.EmptyState, { text: '还没有 MCP 服务器', actionLabel: '刷新', onAction() {} }))
const keyRowHtml = render('KeyRow 中文标签', h(I.KeyRow, { secretKey: 'TAILSCALE_TAILNET', label: 'Tailnet 名称（如 example.com）', present: false }))
check(keyRowHtml.includes('Tailnet 名称'), 'KeyRow 缺少中文标签')
const envHtml = render('EnvPanel', h(I.EnvPanel, {
  initialOpen: { aws: true, gitee: true },
  data: {
    ok: true,
    counts: { vendors: 2, with_files: 1, env_present: 1 },
    vendors: [
      { id: 'aws', name: 'AWS', category: 'cloud', env: [{ key: 'AWS_ACCESS_KEY_ID', label: 'AWS 访问密钥 ID', present: true, empty: false }], files: [{ label: '凭据 profiles', path: '~/.aws/credentials', exists: true, bytes: 2048, profiles: ['default', 'prod'], entries: 0, note: '' }] },
      { id: 'gitee', name: 'Gitee', category: 'vcs', env: [{ key: 'GITEE_TOKEN', label: 'Gitee 私人令牌', present: false, empty: false }], files: [] },
    ],
  },
}))
check(envHtml.includes('AWS'), 'EnvPanel 缺少厂商')
check(envHtml.includes('AWS 访问密钥 ID'), 'EnvPanel 缺少中文标签')
check(envHtml.includes('已设置 · ••••'), 'EnvPanel 缺少掩码')
check(envHtml.includes('未设置'), 'EnvPanel 缺少未设置状态')
const profileHtml = render('ProfilePanel', h(I.ProfilePanel, {
  storeData: {
    ok: true,
    profiles: [{ id: 'aws:prod', keys: [{ key: 'AWS_PROFILE', present: true }], rotated_at: '', age_days: null, needs_rotation: true }],
    refs: [{ key: 'AWS_ACCESS_KEY_ID', source: 'file', path: '~/.aws/credentials', pointer: 'default/aws_access_key_id', resolved: true }],
    secrets: [],
  },
}))
check(profileHtml.includes('aws:prod'), 'ProfilePanel 缺少 profile')
check(profileHtml.includes('建议轮换'), 'ProfilePanel 缺少轮换提醒')
const execHtml = render('ExecPanel', h(I.ExecPanel, {
  templatesData: { ok: true, templates: [{ vendor: 'gh', commands: [{ id: 'user', label: '查看登录用户', argv: ['api', 'user'], write: false }] }] },
  profiles: [{ id: 'gh:default', keys: [{ key: 'GH_TOKEN', present: true }], age_days: 0, needs_rotation: false }],
}))
check(execHtml.includes('运行（只读）'), 'ExecPanel 缺少标题')
check(execHtml.includes('gh'), 'ExecPanel 缺少厂商模板')
const vendorsHtml = render('VendorsPanel', h(I.VendorsPanel, {
  data: {
    ok: true,
    note: '安装/登录命令只展示与复制',
    counts: { total: 2, installed: 1, authenticated: 1, ready: 1, profiles: 1 },
    vendors: [
      { id: 'aws', label: 'AWS CLI', label_zh: '亚马逊云科技命令行', phase: 'ready', installed: true, version: 'aws-cli/2.17.0', auth: 'authenticated', reach: 'reachable', identity: { account: '1234…9012', user: 'deploy' }, identity_error: '', profile_id: 'aws:default', profile_ready: true, keys: [{ key: 'AWS_ACCESS_KEY_ID', optional: false, present: true }], instructions: { install: 'winget install --id Amazon.AWSCLI', auth: 'aws configure', docs: 'https://docs.aws.amazon.com/cli/', config_paths: [] }, note: '' },
      { id: 'aliyun', label: '阿里云 CLI', phase: 'absent', installed: false, version: '', auth: 'unknown', reach: 'unknown', identity: {}, identity_error: '', profile_id: 'aliyun:default', profile_ready: false, keys: [{ key: 'ALIBABA_CLOUD_ACCESS_KEY_ID', optional: false, present: false }], instructions: { install: 'pip install aliyuncli', auth: 'aliyun configure', docs: 'https://help.aliyun.com/zh/cli/', config_paths: [] }, note: '' },
    ],
  },
}))
check(vendorsHtml.includes('AWS CLI'), 'VendorsPanel 缺少厂商')
check(vendorsHtml.includes('就绪') && vendorsHtml.includes('未安装'), 'VendorsPanel 缺少阶段')
check(vendorsHtml.includes('配置档案') && vendorsHtml.includes('安装'), 'VendorsPanel 缺少闭环动作')
check(vendorsHtml.includes('亚马逊云科技命令行'), 'VendorsPanel 缺少 CLI 中文名称')
const channelsHtml = render('ChannelsPanel', h(I.ChannelsPanel, {
  initialForm: 'telegram',
  data: {
    ok: true,
    note: '只验证连通性',
    counts: { total: 2, configured: 1 },
    channels: [
      { id: 'feishu', name: '飞书', kind: '自建应用', admin_url: 'https://open.feishu.cn/app', configured: true, missing: [], target_ready: false, target_missing: ['FEISHU_RECEIVE_ID'], target_keys: [{ key: 'FEISHU_RECEIVE_ID', label: '接收方', optional: false, present: false }], keys: [{ key: 'FEISHU_APP_ID', present: true }], phase: 'configured', identity: '', verified: true },
      { id: 'wecom', name: '企业微信', kind: '自建应用', admin_url: 'https://work.weixin.qq.com/wework_admin/frame', configured: false, missing: ['WECOM_CORP_ID'], target_ready: true, target_missing: [], target_keys: [], keys: [{ key: 'WECOM_CORP_ID', present: false }], phase: 'partial', identity: '' },
      { id: 'telegram', name: 'Telegram', kind: 'Bot Token', admin_url: 'https://t.me/BotFather', configured: true, missing: [], target_ready: false, target_missing: ['TELEGRAM_CHAT_ID'], target_keys: [{ key: 'TELEGRAM_CHAT_ID', label: 'chat_id', optional: false, present: false }], keys: [{ key: 'TELEGRAM_BOT_TOKEN', present: true }], phase: 'configured', identity: '' },
    ],
  },
}))
check(channelsHtml.includes('飞书'), 'ChannelsPanel 缺少通道')
check(channelsHtml.includes('已验证'), 'ChannelsPanel 缺少已验证状态')
check(channelsHtml.includes('缺：WECOM_CORP_ID'), 'ChannelsPanel 缺少缺失项提示')
for (const label of ['凭据变量', '测试消息目标', '清除目标', '留空表示不修改']) {
  check(channelsHtml.includes(label), 'ChannelsPanel 表单缺少：' + label)
}
const opsHtml = render('OpsPanel', h(I.OpsPanel, {
  versions: { hub: { version: '6.26.0', plugin: 'dsh-connector-hub' }, runtime: { dsh: '0.2.1-rc.5', node: '24.21.0', platform: 'win32', arch: 'x64' }, managers: { pnpm: '11.7.0', python: '3.12.10' }, deps: { counts: { ok: 6, outdated: 1, absent: 3, managed: 1 } } },
  logs: { ok: true, stats: { total: 2, success: 1, failed: 1, other: 0, sources: { audit: 1, event: 1, channel: 0 } }, total_scanned: 2, entries: [{ source: 'audit', at: '2026-11-05T01:00:00.000Z', title: 'action:aws · install', message: 'exit 0', status: 'success', elapsed_ms: 1200 }, { source: 'event', at: '2026-11-05T01:01:00.000Z', title: 'mcp.test', message: 'notion 连接失败', status: 'failed', elapsed_ms: 0 }] },
  onCopied() {},
}))
check(opsHtml.includes('版本管理'), 'OpsPanel 缺少版本管理')
check(opsHtml.includes('审计日志'), 'OpsPanel 缺少审计日志')
check(opsHtml.includes('成功 1'), 'OpsPanel 缺少成功统计')
check(opsHtml.includes('action:aws'), 'OpsPanel 缺少日志行')
const popupHtml = render('CredentialPopup', h(I.CredentialPopup, {
  initialRequest: {
    id: 'req-1', connector: 'github', displayName: 'GitHub',
    usage: '读取仓库、Issue 或代码搜索结果，完成本次 Agent 任务。',
    fields: [{ key: 'GITHUB_TOKEN', label: 'GitHub Personal Access Token', type: 'password', placeholder: 'ghp_...' }],
  },
}))
check(popupHtml.includes('GitHub 需要登录'), 'CredentialPopup 缺少标题')
check(popupHtml.includes('仅本次任务'), 'CredentialPopup 缺少范围提示')
check(popupHtml.includes('继续'), 'CredentialPopup 缺少提交按钮')
const devicePopupHtml = render('CredentialPopup Device', h(I.CredentialPopup, {
  initialRequest: {
    id: 'req-2', connector: 'github', displayName: 'GitHub',
    usage: '读取仓库、Issue 或代码搜索结果，完成本次 Agent 任务。',
    fields: [],
    device: { user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900 },
  },
}))
check(devicePopupHtml.includes('ABCD-1234'), 'CredentialPopup 缺少 device code')
check(devicePopupHtml.includes('打开授权页'), 'CredentialPopup 缺少打开授权页')
const officeHtml = render('OfficePanel', h(I.OfficePanel, {
  data: officeCatalog(),
  initialSchema: buildPortableSchema('project-tasks', '').schema,
  initialNative: [{ id: 'demo01', name: '项目任务（原生）', record_count: 1 }],
  initialNativeTable: {
    id: 'demo01', name: '项目任务（原生）',
    fields: [{ key: 'title', label: '任务名称', type: 'text' }, { key: 'formula_1', label: '逾期', type: 'formula' }],
    records: [{ id: 'r1', values: { title: '整理需求' }, computed: { formula_1: '正常' } }],
  },
  onCopied() {},
}))
check(officeHtml.includes('智能表引擎'), 'OfficePanel 缺少引擎目录')
check(officeHtml.includes('APITable'), 'OfficePanel 缺少 APITable')
check(officeHtml.includes('智能表逻辑设计器'), 'OfficePanel 缺少设计器')
check(officeHtml.includes('原生智能表'), 'OfficePanel 缺少原生表')
check(officeHtml.includes('项目任务'), 'OfficePanel 缺少模板')
const productsHtml = render('ProductsPanel', h(I.ProductsPanel, {
  data: {
    ok: true, count: 2,
    vendors: [
      { id: 'aws', name: 'AWS', name_zh: '亚马逊云科技', console_root: 'https://console.aws.amazon.com', products: [
        { id: 'lambda', name: 'Lambda', name_zh: '无服务器函数', cliBin: 'sam', console_url: 'https://console.aws.amazon.com/lambda/home', state: 'ready', cli: { bin: 'sam', installed: true, version: '1.120.0', auth: 'authenticated', envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], action_vendor: 'aws', actions: { install: true, login: true } }, profile: { id: 'aws:default', ready: true }, query: { vendor: 'aws', templateId: 'lambda-list', label: '函数列表', available: true } },
        { id: 's3', name: 'S3', name_zh: '对象存储', cliBin: 'aws', console_url: 'https://console.aws.amazon.com/s3', state: 'ready', cli: { bin: 'aws', installed: true, version: 'aws-cli/2.17.0', auth: 'authenticated' }, query: null },
      ] },
      { id: 'tencent', name: 'Tencent Cloud', name_zh: '腾讯云', console_root: 'https://console.cloud.tencent.com', products: [
        { id: 'lighthouse', name: 'Lighthouse', name_zh: '轻量应用服务器', cliBin: 'tccli', console_url: 'https://console.cloud.tencent.com/lighthouse', state: 'cli_absent', cli: { bin: 'tccli', installed: false, version: '', auth: 'unknown' }, query: { vendor: 'tccli', templateId: 'lighthouse', label: '实例列表', available: false } },
      ] },
    ],
  },
}))
check(productsHtml.includes('产品目录'), 'ProductsPanel 缺少标题')
check(productsHtml.includes('Lambda（无服务器函数）'), 'ProductsPanel 缺少产品中文名')
check(productsHtml.includes('可查询'), 'ProductsPanel 缺少可查询状态')
check(productsHtml.includes('资源未接入'), 'ProductsPanel 缺少未接入状态')
check(productsHtml.includes('只看已就绪'), 'ProductsPanel 缺少「只看已就绪」')
check(productsHtml.includes('搜索产品 / CLI'), 'ProductsPanel 缺少搜索框')
const depsHtml = render('DepsPanel', h(I.DepsPanel, {
  data: {
    ok: true, note: '只读盘点 + 白名单安装/升级',
    counts: { ok: 1, absent: 1, outdated: 1, managed: 1, unknown: 0 },
    items: [
      { id: 'node', name: 'Node.js', name_zh: 'Node.js 运行时', bin: 'node', category: 'runtime', required: '20.0.0', version: '24.21.0', path: 'C:\\opt\\node.exe', status: 'ok', managed: false, docs: 'https://nodejs.org', install: 'winget install --id OpenJS.NodeJS.LTS -e', error: '' },
      { id: 'pnpm', name: 'pnpm', name_zh: 'pnpm 包管理器', bin: 'pnpm', category: 'package', required: '8.0.0', version: '7.0.0', path: 'C:\\opt\\pnpm.cmd', status: 'outdated', managed: false, docs: 'https://pnpm.io', install: 'npm install -g pnpm', error: '' },
      { id: 'dsh-node', name: 'DSH Node', name_zh: 'DSH 自带 Node', bin: 'node', category: 'runtime', required: '20.0.0', version: '24.21.0', path: 'C:\\Users\\x\\.dsh\\dsh-runtimes\\node.exe', status: 'managed', managed: true, docs: 'https://nodejs.org', install: 'winget install --id OpenJS.NodeJS.LTS -e', error: '' },
      { id: 'docker', name: 'Docker', name_zh: '容器运行时', bin: 'docker', category: 'container', required: '24.0.0', version: '', path: '', status: 'absent', managed: false, docs: 'https://docs.docker.com', install: 'winget install --id Docker.DockerDesktop -e', error: '未安装' },
    ],
  },
  initialVerify: {
    node: { ok: true, latency_ms: 12, output: 'ok', error: '' },
    pnpm: { ok: false, latency_ms: 40, output: '', error: '退出码 1：版本低于要求' },
  },
}))
check(depsHtml.includes('环境依赖库'), 'DepsPanel 缺少标题')
check(depsHtml.includes('受管（只读）'), 'DepsPanel 缺少受管状态')
check(depsHtml.includes('复制安装命令'), 'DepsPanel 缺少复制安装命令')
check(depsHtml.includes('验证全部'), 'DepsPanel 缺少验证全部')
check(depsHtml.includes('验证通过'), 'DepsPanel 缺少验证结果')
check(depsHtml.includes('版本偏低'), 'DepsPanel 缺少版本偏低状态')
check(depsHtml.includes('验证通过 1/2'), 'DepsPanel 缺少验证汇总')
check(productsHtml.includes('登录') && productsHtml.includes('配置密钥'), 'ProductsPanel 缺少登录/配置密钥入口')
const productsWithResult = render('ProductsPanel 结构化结果', h(I.ProductsPanel, {
  data: { ok: true, count: 1, vendors: [{ id: 'aws', name: 'AWS', name_zh: '亚马逊云科技', console_root: 'https://console.aws.amazon.com', products: [{ id: 'lambda', name: 'Lambda', name_zh: '无服务器函数', cliBin: 'sam', console_url: 'https://console.aws.amazon.com/lambda/home', state: 'ready', cli: { bin: 'sam', installed: true, version: '1.120.0', auth: 'authenticated' }, query: { vendor: 'aws', templateId: 'lambda-list', label: '函数列表', available: true } }] }] },
  initialResults: { lambda: { ok: true, structured: { title: 'Lambda 函数', columns: [{ key: 'name', label: '名称' }, { key: 'runtime', label: '运行时' }], rows: [{ name: 'api', runtime: 'nodejs20.x' }], truncated: false } } },
}))
check(productsWithResult.includes('Lambda 函数'), 'ProductsPanel 结构化卡片缺少标题')
check(productsWithResult.includes('nodejs20.x'), 'ProductsPanel 结构化卡片缺少行数据')
const progressHtml = render('ActionProgress 百分比', h(I.ActionProgress, { action: { kind: 'install', status: 'running', phase: '下载中', percent: 40, elapsed_ms: 4200, log: 'Downloading tcb 40%' } }))
check(progressHtml.includes('40%'), 'ActionProgress 缺少百分比')
check(progressHtml.includes('下载中'), 'ActionProgress 缺少阶段')
check(progressHtml.includes('已运行 4s'), 'ActionProgress 缺少已运行时长')
const progressUnknown = render('ActionProgress 不确定', h(I.ActionProgress, { action: { kind: 'install', status: 'running', phase: '安装中', percent: null, elapsed_ms: 1000, log: '' } }))
check(progressUnknown.includes('进度未知'), 'ActionProgress 缺少不确定状态说明')
const promptHtml = render('ExpertPromptCard', h(I.ExpertPromptCard, {
  expert: { id: 'e1', name: '代码审查', tagline: '逐行找问题', description: '审查意见', tags: ['review'], tags_display: ['review（代码审查）'], prompt: '你是资深代码审查者……', source: { name: 'awesome-chatgpt-prompts-zh', license: 'MIT', url: 'https://github.com/PlexPt/awesome-chatgpt-prompts-zh' } },
  onCopied() {},
}))
check(promptHtml.includes('激活'), 'ExpertPromptCard 缺少激活按钮')
check(promptHtml.includes('预览'), 'ExpertPromptCard 缺少预览按钮')
check(promptHtml.includes('代码审查'), 'ExpertPromptCard 缺少名称')
check(promptHtml.includes('review（代码审查）'), 'ExpertPromptCard 标签缺少中文')
check(promptHtml.includes('MIT'), 'ExpertPromptCard 缺少来源许可证')
check(promptHtml.includes('审查意见'), 'ExpertPromptCard 缺少悬停描述')
render('SearchBox', h(I.SearchBox, { value: '', placeholder: '搜索', onChange() {} }))
render('Button primary', h(I.Button, { variant: 'primary' }, '保存'))
render('Button icon-only', h(I.Button, { iconOnly: true, icon: 'copy', title: '复制' }))
render('Icon', h(I.Icon, { name: 'plug' }))

if (problems.length > 0) {
  console.error('渲染检查失败：')
  for (const problem of problems) console.error('  - ' + problem)
  process.exit(1)
}
const total = surfaces.reduce((sum, surface) => sum + surface.bytes, 0)
console.log('渲染检查通过：' + surfaces.length + ' 个界面，共 ' + total + ' 字节 HTML')
for (const surface of surfaces) console.log('  ✓ ' + surface.label + ' (' + surface.bytes + ' B)')
console.log('槽位注册：' + slotNames.join(', '))
console.log('快捷键监听：apply 后 1 个，dispose 后 0 个')
