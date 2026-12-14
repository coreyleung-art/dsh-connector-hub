/**
 * 视觉预览：把 client.js 的 HubPanel 用 mock 数据 SSR 成静态 HTML，
 * 再用无头 Edge 截图（tools/shots.ps1），用于人工/模型目视验收。
 *
 * 用法：node tools/preview.mjs   → tools/preview/hub-light.html / hub-dark.html
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { officeCatalog, buildPortableSchema } from '../lib/office-catalog.js'

const root = new URL('../', import.meta.url)
const outDir = new URL('./preview/', import.meta.url)
const depsDir = process.env.DSH_RENDER_DEPS
  || 'C:/Users/YOUR_USERNAME/Documents/deepseek-harness/default-workspace/connector-hub/tools/preview-deps'
const requireDeps = createRequire('file:///' + depsDir.replace(/\\/g, '/') + '/package.json')
const React = requireDeps('react')
const { renderToStaticMarkup } = requireDeps('react-dom/server')
const h = React.createElement

const source = readFileSync(new URL('client.js', root), 'utf8')
let definition
const windowStub = {
  __ModuleLoader__: { load(config) { definition = config } },
  addEventListener() {}, removeEventListener() {}, open() { return {} }, setTimeout, clearTimeout,
}
const sandbox = {
  window: windowStub,
  document: { activeElement: null, createElement() { return { style: {}, select() {}, value: '' } }, body: { appendChild() {}, removeChild() {} }, execCommand() { return true } },
  navigator: { clipboard: { writeText: async () => {} } },
  fetch: async () => { throw new Error('preview 不发请求') },
  console, setTimeout, clearTimeout,
}
vm.createContext(sandbox)
vm.runInNewContext(source, sandbox, { filename: 'client.js' })
const plugin = definition.factory(function (name) {
  if (name === 'react') return React
  throw new Error('unexpected require ' + name)
})

const now = new Date().toISOString()
const ENV_ZH = {
  GITHUB_TOKEN: 'GitHub 个人访问令牌',
  GITEE_TOKEN: 'Gitee 私人令牌',
  TAILSCALE_API_KEY: 'Tailscale API 密钥',
  TAILSCALE_TAILNET: 'Tailnet 名称（如 example.com）',
  DROPBOX_ACCESS_TOKEN: 'Dropbox 访问令牌',
  AWS_ACCESS_KEY_ID: 'AWS 访问密钥 ID',
  AWS_SECRET_ACCESS_KEY: 'AWS 访问密钥 Secret',
  AWS_PROFILE: 'AWS 配置档案名',
  AWS_REGION: 'AWS 区域',
  TELEGRAM_BOT_TOKEN: 'Telegram Bot 令牌',
  TELEGRAM_CHAT_ID: 'Telegram 会话 ID',
  FEISHU_APP_ID: '飞书 App ID',
  FEISHU_APP_SECRET: '飞书 App Secret',
  FEISHU_RECEIVE_ID: '飞书接收方 ID',
  ALIBABA_CLOUD_ACCESS_KEY_ID: '阿里云 AccessKey ID',
  ALIBABA_CLOUD_ACCESS_KEY_SECRET: '阿里云 AccessKey Secret',
  DOCKER_HOST: 'Docker 守护进程地址',
  VERCEL_TOKEN: 'Vercel 令牌',
  KUBECONFIG: 'Kubernetes 配置文件路径',
  BAIDU_NETDISK_ACCESS_TOKEN: '百度网盘开放平台 Access Token',
  BAIDU_ACCESS_TOKEN: '百度网盘 Access Token',
  ALIYUNPAN_CONFIG_DIR: '阿里云盘配置目录',
}
const provider = (id, title, configured, mode, detail, keys, tools) => ({
  id, title, configured, mode, detail,
  requiredSecrets: keys.map((key) => ({ key, label: ENV_ZH[key] || '', present: configured })),
  tools: new Array(tools).fill(0).map((_, i) => 'tool_' + i),
})
const previewData = {
  status: {
    ok: true,
    generated_at: now,
    config_path: 'C:\\Users\\YOUR_USERNAME\\.connector-hub\\credentials.json',
    providers: [
      provider('github', 'GitHub', true, 'token', '已配置 GITHUB_TOKEN，额度 5000/h', ['GITHUB_TOKEN'], 5),
      provider('gitee', 'Gitee', false, 'unconfigured', '缺少 GITEE_TOKEN', ['GITEE_TOKEN'], 4),
      provider('tailscale', 'Tailscale', false, 'unconfigured', '缺少 TAILSCALE_API_KEY / TAILSCALE_TAILNET', ['TAILSCALE_API_KEY', 'TAILSCALE_TAILNET'], 3),
      provider('dropbox', 'Dropbox', false, 'anonymous', '未配置 DROPBOX_ACCESS_TOKEN', ['DROPBOX_ACCESS_TOKEN'], 4),
      provider('baidu', '百度网盘', false, 'unconfigured', '缺少 BAIDU_ACCESS_TOKEN', ['BAIDU_ACCESS_TOKEN'], 4),
    ],
    summary: { providers: 5, configured: 1, tools: 22 },
  },
  mcp: {
    ok: true,
    items: [
      { rowId: 'mcp-notion', serverName: 'notion', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-firecrawl', serverName: 'firecrawl', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-yuque', serverName: 'yuque', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-dingtalk', serverName: 'dingtalk', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-mastergo', serverName: 'mastergo', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-sentry', serverName: 'sentry', transport: 'stdio', target: 'node.exe', enabled: false, fiberPhase: 'pending' },
      { rowId: 'mcp-linear', serverName: 'linear', transport: 'streamable-http', target: 'mcp.linear.app', enabled: false, fiberPhase: 'pending' },
    ],
  },
  experts: { ok: true, recommended: [
    { id: 'builtin-code-review', name: '代码审查', tagline: '逐行找问题，不改代码', description: '按严重度排序的审查意见', tags: ['review', 'diff'], category: 'quality', prompt: '你是资深代码审查者……' },
    { id: 'builtin-architect', name: '架构设计', tagline: '先定边界，再谈技术', description: '模块、接口、数据流与取舍', tags: ['arch'], category: 'engineering', prompt: '你是系统架构师……' },
    { id: 'builtin-debug', name: '故障排查', tagline: '先证据，后假设', description: '从现象与日志定位根因', tags: ['debug'], category: 'quality', prompt: '你是故障排查专家……' },
    { id: 'builtin-backend', name: '后端工程师', tagline: '接口、事务与失败重试', description: '接口契约与一致性', tags: ['backend', 'api'], category: 'engineering', prompt: '你是后端工程师……' },
    { id: 'builtin-frontend', name: '前端工程师', tagline: '状态、边界与可维护性', description: '组件与交互实现', tags: ['frontend', 'ui'], category: 'engineering', prompt: '你是前端工程师……' },
    { id: 'builtin-sre', name: 'SRE / DevOps', tagline: '可观测、可回滚', description: '部署、故障应急与容量', tags: ['devops', 'incident'], category: 'quality', prompt: '你是 SRE……' },
    { id: 'community-plexpt-test1', name: '担任雅思写作考官', tagline: '按雅思标准评分', description: '评分与修改意见', tags: ['community'], category: 'community', prompt: '我希望你假定自己是雅思写作考官……', source: { id: 'plexpt-zh', name: 'awesome-chatgpt-prompts-zh', license: 'MIT', url: 'https://github.com/PlexPt/awesome-chatgpt-prompts-zh' } },
    { id: 'community-plexpt-test2', name: '充当 Linux 终端', tagline: '只回终端输出', description: '模拟终端交互', tags: ['community'], category: 'community', prompt: '我想让你充当 Linux 终端……', source: { id: 'plexpt-zh', name: 'awesome-chatgpt-prompts-zh', license: 'MIT', url: 'https://github.com/PlexPt/awesome-chatgpt-prompts-zh' } },
    { id: 'community-chatdev-test', name: '首席执行官（CEO）', tagline: 'ChatDev 团队角色 · Chief Executive Officer', description: '多智能体协作团队中的决策者', tags: ['community', 'team'], category: 'team', prompt: '你是 ChatDev 多智能体团队中的「首席执行官（CEO）」……', source: { id: 'chatdev', name: 'ChatDev', license: 'Apache-2.0', url: 'https://github.com/OpenBMB/ChatDev' } },
  ], sources: [{ id: 'plexpt-zh', name: 'awesome-chatgpt-prompts-zh', repo: 'PlexPt/awesome-chatgpt-prompts-zh', license: 'MIT', url: 'https://github.com/PlexPt/awesome-chatgpt-prompts-zh' }, { id: 'chatdev', name: 'ChatDev', repo: 'OpenBMB/ChatDev', license: 'Apache-2.0', url: 'https://github.com/OpenBMB/ChatDev' }], items: [
    { id: 'standard', name: '标准', description: '默认角色，适合日常任务', isDefault: true, pluginCount: 12 },
    { id: 'ptc', name: 'PTC', description: '带程序化工具调用的组合', pluginCount: 9 },
    { id: 'event-manager', name: '活动管家', description: '活动排期与场地管理', pluginCount: 15 },
    { id: 'minimal', name: '极简', description: '只保留核心工具', pluginCount: 6 },
    { id: 'cordis', name: 'Cordis', description: '插件开发调试组合', pluginCount: 11, broken: '激活失败：row missing' },
  ] },
  skills: { ok: true, items: Array.from({ length: 12 }).map((_, i) => ({
    name: i < 5 ? 'lark-' + ['im', 'doc', 'base', 'calendar', 'mail'][i % 5] : 'wecomcli-' + ['message', 'doc', 'sheet', 'todo', 'contact', 'meeting', 'disk'][i % 7],
    description: i < 5 ? '飞书业务能力：' + ['消息', '文档', '多维表格', '日历', '邮箱'][i % 5] : '企业微信业务能力',
    source: 'user-agents', provider: 'filesystem-scan', modelInvocable: i !== 3, whenToUse: '用户提到对应业务时', path: 'C:/Users/YOUR_USERNAME/.agents/skills/x/SKILL.md',
  })) },
  machine: {
    revision: 3,
    updated_at: now,
    feishu: {
      phase: 'created',
      since: now,
      last_error: '',
      artifacts: { app_id_masked: 'cli_abc…1234' },
      live: { app_id: 'cli_abc123', domain: 'https://open.feishu.cn', token_expires_at: '', authorized: false },
      redirect_uri: 'http://127.0.0.1:60459/connector-hub/feishu/oauth/callback',
    },
    counts: { providers: 4, connected: 1, mcp: 7, parked: 7 },
    cli_phases: {
      'lark-cli': { phase: 'installed', checked_at: now },
      'wecom-cli': { phase: 'installed', checked_at: now },
      gh: { phase: 'reachable', checked_at: now, version: 'gh version 2.103.3' },
      git: { phase: 'installed', checked_at: now },
      aws: { phase: 'absent', checked_at: now },
      aliyun: { phase: 'absent', checked_at: now },
      docker: { phase: 'authenticated', checked_at: now },
      vercel: { phase: 'needs_login', checked_at: now },
    },
  },
  channelForm: 'telegram',
  channels: {
    ok: true,
    note: '只验证连通性；发送消息请让 agent 走 MCP/CLI 并审批。',
    counts: { total: 6, configured: 2 },
    event_url: 'http://127.0.0.1:60459/connector-hub/channels/event/',
    channels: [
      { id: 'feishu', name: '飞书', kind: '自建应用（机器人 + 用户授权）', admin_url: 'https://open.feishu.cn/app', configured: true, missing: [], target_ready: false, target_missing: ['FEISHU_RECEIVE_ID'], phase: 'configured', identity: '' },
      { id: 'wecom', name: '企业微信', kind: '自建应用', admin_url: 'https://work.weixin.qq.com/wework_admin/frame', configured: false, missing: ['WECOM_CORP_ID', 'WECOM_SECRET', 'WECOM_AGENT_ID'], target_ready: true, target_missing: [], phase: 'absent', identity: '' },
      { id: 'dingtalk', name: '钉钉', kind: '自建应用', admin_url: 'https://open.dingtalk.com/', configured: false, missing: ['DINGTALK_APP_KEY', 'DINGTALK_APP_SECRET'], target_ready: false, target_missing: ['DINGTALK_WEBHOOK'], phase: 'absent', identity: '' },
      { id: 'slack', name: 'Slack', kind: 'Bot Token', admin_url: 'https://api.slack.com/apps', configured: true, missing: [], target_ready: true, target_missing: [], phase: 'configured', identity: 'Acme Workspace', verified: true },
      { id: 'telegram', name: 'Telegram', kind: 'Bot Token', admin_url: 'https://t.me/BotFather', configured: true, missing: [], target_ready: false, target_missing: ['TELEGRAM_CHAT_ID'], phase: 'configured', identity: '',
        keys: [{ key: 'TELEGRAM_BOT_TOKEN', present: true, source: 'store' }],
        target_keys: [{ key: 'TELEGRAM_CHAT_ID', label: 'chat_id（先给 bot 发一条 /start）', optional: false, present: false }] },
      { id: 'discord', name: 'Discord', kind: 'Bot Token', admin_url: 'https://discord.com/developers/applications', configured: false, missing: ['DISCORD_BOT_TOKEN'], target_ready: false, target_missing: ['DISCORD_CHANNEL_ID'], phase: 'absent', identity: '' },
    ],
  },
  vendors: {
    ok: true,
    note: '安装/登录命令只展示与复制，不代执行；档案写入 profile <vendor>:default。',
    counts: { total: 6, installed: 2, authenticated: 1, ready: 1, profiles: 1 },
    vendors: [
      { id: 'aws', label: 'AWS CLI', phase: 'ready', installed: true, version: 'aws-cli/2.17.0', auth: 'authenticated', reach: 'reachable', identity: { account: '1234…9012', user: 'deploy', arn: 'arn:aws:iam::123456789012:user/deploy' }, identity_error: '', profile_id: 'aws:default', profile_ready: true, keys: [{ key: 'AWS_ACCESS_KEY_ID', optional: false, present: true }, { key: 'AWS_SECRET_ACCESS_KEY', optional: false, present: true }, { key: 'AWS_REGION', optional: true, present: true }], instructions: { install: 'winget install --id Amazon.AWSCLI', auth: 'aws configure', docs: 'https://docs.aws.amazon.com/cli/', config_paths: ['~/.aws/credentials', '~/.aws/config'] }, note: '链路已就绪（身份可达）' },
      { id: 'az', label: 'Azure CLI', phase: 'authenticated', installed: true, version: 'azure-cli 2.65.0', auth: 'authenticated', reach: 'unknown', identity: { account: 'prod-subscription', user: 'dev@example.com', subscription: 'abcd…wxyz' }, identity_error: '', profile_id: 'az:default', profile_ready: false, keys: [{ key: 'AZURE_SUBSCRIPTION_ID', optional: false, present: false }, { key: 'AZURE_TENANT_ID', optional: false, present: false }], instructions: { install: 'winget install --id Microsoft.AzureCLI', auth: 'az login', docs: 'https://learn.microsoft.com/cli/azure/', config_paths: ['~/.azure'] }, note: '已登录' },
      { id: 'gcloud', label: 'Google Cloud CLI', phase: 'needs_login', installed: true, version: 'Google Cloud SDK 502.0.0', auth: 'needs_login', reach: 'unknown', identity: {}, identity_error: '未登录或凭据已过期', profile_id: 'gcloud:default', profile_ready: false, keys: [{ key: 'GOOGLE_APPLICATION_CREDENTIALS', optional: false, present: false }], instructions: { install: 'winget install --id Google.CloudSDK', auth: 'gcloud auth login', docs: 'https://cloud.google.com/sdk/docs', config_paths: ['~/.config/gcloud'] }, note: '已安装，等待登录' },
      { id: 'aliyun', label: '阿里云 CLI', phase: 'absent', installed: false, version: '', auth: 'unknown', reach: 'unknown', identity: {}, identity_error: '', profile_id: 'aliyun:default', profile_ready: false, keys: [{ key: 'ALIBABA_CLOUD_ACCESS_KEY_ID', optional: false, present: false }], instructions: { install: 'pip install aliyuncli', auth: 'aliyun configure', docs: 'https://help.aliyun.com/zh/cli/', config_paths: ['~/.aliyun/config.json'] }, note: '先复制安装命令，装完再登录' },
      { id: 'tccli', label: '腾讯云 CLI', phase: 'absent', installed: false, version: '', auth: 'unknown', reach: 'unknown', identity: {}, identity_error: '', profile_id: 'tccli:default', profile_ready: false, keys: [{ key: 'TENCENTCLOUD_SECRET_ID', optional: false, present: false }], instructions: { install: 'pip install tccli', auth: 'tccli configure', docs: 'https://cloud.tencent.com/document/product/440', config_paths: ['~/.tccli'] }, note: '先复制安装命令，装完再登录' },
      { id: 'gh', label: 'GitHub CLI', phase: 'ready', installed: true, version: 'gh version 2.103.3', auth: 'authenticated', reach: 'reachable', identity: { user: 'octocat' }, identity_error: '', profile_id: 'gh:default', profile_ready: false, keys: [{ key: 'GH_TOKEN', optional: false, present: false }], instructions: { install: 'winget install --id GitHub.cli', auth: 'gh auth login', docs: 'https://cli.github.com/', config_paths: [] }, note: '链路已就绪（身份可达）' },
    ],
  },
  templates: {
    ok: true,
    templates: [
      { vendor: 'aws', commands: [{ id: 'identity', label: '查看当前身份', argv: ['sts', 'get-caller-identity'], write: false }] },
      { vendor: 'gh', commands: [{ id: 'user', label: '查看登录用户', argv: ['api', 'user', '--jq', '.login'], write: false }] },
      { vendor: 'docker', commands: [{ id: 'ps', label: '列出容器', argv: ['ps'], write: false }] },
      { vendor: 'kubectl', commands: [{ id: 'context', label: '当前 context', argv: ['config', 'current-context'], write: false }] },
    ],
  },
  store: {
    ok: true,
    version: 2,
    profiles: [
      { id: 'aws:prod', keys: [{ key: 'AWS_PROFILE', present: true }, { key: 'AWS_REGION', present: true }], rotated_at: '', age_days: 120, needs_rotation: true },
      { id: 'aliyun:readonly', keys: [{ key: 'ALIBABA_CLOUD_ACCESS_KEY_ID', present: true }, { key: 'ALIBABA_CLOUD_ACCESS_KEY_SECRET', present: true }], rotated_at: now, age_days: 0, needs_rotation: false },
    ],
    refs: [{ key: 'KUBECONFIG', source: 'file', path: '~/.kube/config', pointer: 'current-context', resolved: true }],
    secrets: [{ key: 'GITHUB_TOKEN', present: true }],
  },
  env: {
    ok: true,
    scanned_at: now,
    counts: { vendors: 6, with_files: 3, env_present: 2 },
    vendors: [
      { id: 'aws', name: 'AWS', category: 'cloud', env: [{ key: 'AWS_ACCESS_KEY_ID', present: true, empty: false }, { key: 'AWS_PROFILE', present: false, empty: false }], files: [{ label: '凭据 profiles', path: '~/.aws/credentials', exists: true, bytes: 2048, profiles: ['default', 'prod'], entries: 0, note: '' }, { label: '配置 profiles', path: '~/.aws/config', exists: true, bytes: 812, profiles: ['profile default'], entries: 0, note: '' }] },
      { id: 'aliyun', name: '阿里云', category: 'cloud', env: [{ key: 'ALIBABA_CLOUD_ACCESS_KEY_ID', present: false, empty: false }], files: [{ label: 'CLI profiles', path: '~/.aliyun/config.json', exists: false, bytes: 0, profiles: [], entries: 0, note: '' }] },
      { id: 'kube', name: 'Kubernetes', category: 'devops', env: [{ key: 'KUBECONFIG', present: true, empty: true }], files: [{ label: 'kubeconfig', path: '~/.kube/config', exists: true, bytes: 3360, profiles: ['ctx-dev', 'ctx-prod'], entries: 0, note: '' }] },
      { id: 'docker', name: 'Docker', category: 'devops', env: [{ key: 'DOCKER_HOST', present: false, empty: false }], files: [{ label: '登录仓库', path: '~/.docker/config.json', exists: true, bytes: 420, profiles: ['ghcr.io'], entries: 1, note: '' }] },
      { id: 'feishu', name: '飞书', category: 'collab', env: [], files: [{ label: 'DSH 飞书配置', path: '~/.dsh/dsh-feishu.json', exists: true, bytes: 560, profiles: ['appId', 'appSecret', 'userAccessToken'], entries: 0, note: '' }] },
      { id: 'gitee', name: 'Gitee', category: 'vcs', env: [{ key: 'GITEE_TOKEN', present: false, empty: false }], files: [] },
    ],
  },
  toolkit: {
    ok: true,
    cli: [
      { id: 'lark-cli', name: '飞书 CLI', bin: 'lark-cli', install: 'npm i -g @larksuite/cli', authHint: 'lark-cli auth login', consoleUrl: 'https://open.feishu.cn/app', detected: { installed: true, version: 'lark-cli version 1.0.98', path: 'C:/opt/lark-cli.cmd' } },
      { id: 'wecom-cli', name: '企业微信 CLI', bin: 'wecom-cli', install: 'npm i -g @wecom/cli', authHint: 'wecom-cli auth init', detected: { installed: true, version: 'wecom-cli 1.3.4', path: 'C:/opt/wecom-cli.cmd' } },
      { id: 'gh', name: 'GitHub CLI', bin: 'gh', install: 'winget install GitHub.cli', consoleUrl: 'https://github.com/settings/tokens', detected: { installed: true, version: 'gh version 2.103.3', path: 'C:/opt/gh.exe' } },
      { id: 'git', name: 'Git', bin: 'git', install: 'winget install Git.Git', detected: { installed: true, version: 'git version 2.56.0', path: 'C:/opt/git.exe' } },
    ],
    mcp: [
      { id: 'feishu-dsh-bundle', name: '飞书 MCP（DSH 插件）', kind: 'bundle', trust: '社区 · 适配 DSH', envKeys: ['appId', 'appSecret'], consoleUrl: 'https://open.feishu.cn/app', authUrl: 'https://github.com/zhengjy01/dsh-feishu-mcp', note: '点按钮走飞书官方设备授权流：直接新建应用，机器人能力与权限已预置，确认后自动写入配置。' },
      { id: 'notion-mcp', name: 'Notion MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['NOTION_TOKEN'], consoleUrl: 'https://www.notion.so/my-integrations', authUrl: 'https://developers.notion.com' },
      { id: 'linear-mcp', name: 'Linear MCP', kind: 'guide', trust: '官方', envKeys: ['LINEAR_ACCESS_TOKEN'], consoleUrl: 'https://linear.app/settings/api', authUrl: 'https://linear.app/docs/mcp' },
      { id: 'firecrawl-mcp', name: 'Firecrawl MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['FIRECRAWL_API_KEY'], consoleUrl: 'https://www.firecrawl.dev/app/api-keys', authUrl: 'https://docs.firecrawl.dev' },
      { id: 'yuque-mcp', name: '语雀 MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['YUQUE_TOKEN'], consoleUrl: 'https://www.yuque.com/settings/tokens', authUrl: 'https://www.yuque.com/yuque/developer' },
      { id: 'dingtalk-mcp', name: '钉钉 MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['DINGTALK_APP_KEY', 'DINGTALK_APP_SECRET'], consoleUrl: 'https://open.dingtalk.com/', authUrl: 'https://open.dingtalk.com/document' },
      { id: 'mastergo-magic-mcp', name: 'MasterGo MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['MASTERGO_TOKEN'], consoleUrl: 'https://mastergo.com', authUrl: 'https://github.com/mastergo-design/mastergo-magic-mcp' },
      { id: 'sentry-mcp', name: 'Sentry MCP', kind: 'mcp-stdio', trust: '官方', envKeys: ['SENTRY_ACCESS_TOKEN'], consoleUrl: 'https://sentry.io/settings/account/api/auth-tokens/', authUrl: 'https://docs.sentry.io/product/sentry-mcp/' },
      { id: 'aliyun-ops-mcp', name: '阿里云 CloudOps MCP', kind: 'guide', trust: '官方', envKeys: ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET'], consoleUrl: 'https://ram.console.aliyun.com/manage/ak', authUrl: 'https://github.com/aliyun/alibaba-cloud-ops-mcp-server' },
      { id: 'baidu-netdisk-mcp', name: '百度网盘 MCP（netdisk-mcp-server）', kind: 'mcp-stdio', trust: '社区', envKeys: ['BAIDU_NETDISK_ACCESS_TOKEN'], consoleUrl: 'https://pan.baidu.com/union/', authUrl: 'https://pan.baidu.com/union/doc/', installHint: 'pip install netdisk-mcp-server', note: '仅上传，0.1.0。' },
      { id: 'flowerclaw-mcp', name: 'Flowerclaw MCP（自建供应链）', kind: 'mcp-stdio', trust: '自建', envKeys: ['FLOWERCLAW_MCP_KEY', 'FLOWERCLAW_USERNAME', 'FLOWERCLAW_PASSWORD'], consoleUrl: 'https://flowerclaw.example.com', authUrl: 'https://flowerclaw.example.com', installHint: 'Hub 自带 stdio→HTTP 代理' },
      { id: 'wecom-mcp', name: '企业微信 MCP', kind: 'mcp-stdio', trust: '社区', envKeys: ['WECOM_CORP_ID', 'WECOM_AGENT_ID', 'WECOM_SECRET'], consoleUrl: 'https://work.weixin.qq.com/wework_admin/frame', authUrl: 'https://github.com/code-tinker/wecom-mcp', note: '企微一键创建机器人只对服务商/云厂商开放，本地工具没有同等接口。' },
    ],
  },
}

const CLI_CATEGORY = { 'lark-cli': 'collab', 'wecom-cli': 'collab', gh: 'vcs', git: 'vcs', aws: 'cloud', aliyun: 'cloud', tcb: 'cloud-product', sam: 'cloud-product', func: 'cloud-product', firebase: 'cloud-product', docker: 'devops', vercel: 'deploy', aliyunpan: 'storage' }
previewData.status.providers.find(function (provider) { return provider.id === 'tailscale' }).requiredSecrets[0].present = true
const TAG_ZH = { review: '代码审查', diff: '差异', arch: '架构', debug: '调试', backend: '后端', api: '接口', frontend: '前端', ui: '界面', devops: '运维', incident: '故障', community: '社区精选', team: '团队协作' }
const CLI_ZH = {
  'lark-cli': '飞书官方命令行', 'wecom-cli': '企业微信官方命令行', gh: 'GitHub 官方命令行', git: '版本控制工具',
  aws: '亚马逊云科技命令行', az: '微软 Azure 命令行', gcloud: '谷歌云命令行', aliyun: '阿里云命令行', tccli: '腾讯云命令行',
  vercel: 'Vercel 部署命令行', docker: 'Docker 容器命令行', kubectl: 'Kubernetes 命令行', tcb: '腾讯云开发 CloudBase 命令行',
  aliyunpan: '阿里云盘命令行',
}
const MCP_ZH = { notion: 'Notion 协作笔记', firecrawl: 'Firecrawl 网页抓取', yuque: '语雀文档', dingtalk: '钉钉', mastergo: 'MasterGo 设计稿', sentry: 'Sentry 错误监控', linear: 'Linear 项目管理' }
const MCP_ID_ZH = { 'notion-mcp': 'Notion 协作笔记 MCP', 'linear-mcp': 'Linear 项目管理 MCP', 'firecrawl-mcp': 'Firecrawl 网页抓取 MCP', 'yuque-mcp': '语雀文档 MCP', 'dingtalk-mcp': '钉钉 MCP', 'mastergo-magic-mcp': 'MasterGo 设计稿 MCP', 'sentry-mcp': 'Sentry 错误监控 MCP', 'aliyun-ops-mcp': '阿里云运维 MCP', 'wecom-mcp': '企业微信 MCP', 'baidu-netdisk-mcp': '百度网盘 MCP', 'flowerclaw-mcp': 'Flowerclaw 供应链 MCP' }
for (const entry of previewData.toolkit.cli) entry.name_zh = CLI_ZH[entry.id] || ''
for (const row of previewData.mcp.items) row.name_zh = MCP_ZH[row.serverName] || ''
for (const entry of previewData.toolkit.mcp) entry.name_zh = MCP_ID_ZH[entry.id] || ''
for (const vendor of previewData.vendors.vendors) vendor.label_zh = CLI_ZH[vendor.id] || ''
for (const vendor of previewData.env.vendors) for (const item of vendor.env) item.label = ENV_ZH[item.key] || item.label || ''
for (const channel of previewData.channels.channels) {
  for (const key of channel.keys || []) key.label = ENV_ZH[key.key] || key.label || ''
}
for (const vendor of previewData.vendors.vendors) for (const key of vendor.keys || []) key.label = ENV_ZH[key.key] || key.label || ''
for (const expert of previewData.experts.recommended || []) {
  expert.tags_display = (expert.tags || []).map(function (tag) { return TAG_ZH[tag] ? tag + '（' + TAG_ZH[tag] + '）' : tag })
}
for (const entry of previewData.toolkit.cli) {
  entry.envKeyLabels = Object.fromEntries((entry.envKeys || []).map(function (key) { return [key, ENV_ZH[key] || ''] }))
}
previewData.products = {
  ok: true,
  count: 4,
  vendors: [
    {
      id: 'aws', name: 'AWS', name_zh: '亚马逊云科技', console_root: 'https://console.aws.amazon.com',
      products: [
        { id: 'lambda', name: 'Lambda', name_zh: '无服务器函数', cliBin: 'sam', console_url: 'https://console.aws.amazon.com/lambda/home', state: 'ready', cli: { bin: 'sam', installed: true, version: '1.120.0', auth: 'authenticated', envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], action_vendor: 'aws', actions: { install: true, login: true } }, profile: { id: 'aws:default', ready: true }, query: { vendor: 'aws', templateId: 'lambda-list', label: '函数列表', available: true } },
        { id: 's3', name: 'S3', name_zh: '对象存储', cliBin: 'aws', console_url: 'https://console.aws.amazon.com/s3', state: 'ready', cli: { bin: 'aws', installed: true, version: 'aws-cli/2.17.0', auth: 'authenticated' }, query: { vendor: 'aws', templateId: 's3-ls', label: '存储桶列表', available: true } },
      ],
    },
    {
      id: 'tencent', name: 'Tencent Cloud', name_zh: '腾讯云', console_root: 'https://console.cloud.tencent.com',
      products: [
        { id: 'cloudbase', name: 'CloudBase', name_zh: '云开发', cliBin: 'tcb', console_url: 'https://console.cloud.tencent.com/tcb', state: 'needs_login', cli: { bin: 'tcb', installed: true, version: '2.6.0', auth: 'needs_login', envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'TCB_ENV_ID'], action_vendor: 'tcb', actions: { install: true, login: true } }, profile: { id: 'tcb:default', ready: false }, query: { vendor: 'tcb', templateId: 'envs', label: '环境列表', available: false } },
        { id: 'lighthouse', name: 'Lighthouse', name_zh: '轻量应用服务器', cliBin: 'tccli', console_url: 'https://console.cloud.tencent.com/lighthouse', state: 'cli_absent', cli: { bin: 'tccli', installed: false, version: '', auth: 'unknown', envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY'], action_vendor: 'tccli', actions: { install: true, login: true } }, profile: { id: 'tccli:default', ready: false }, query: { vendor: 'tccli', templateId: 'lighthouse', label: '实例列表', available: false } },
      ],
    },
  ],
}
for (const entry of previewData.toolkit.cli) entry.category = CLI_CATEGORY[entry.id] || 'other'
previewData.toolkit.cli.push(
  { id: 'aliyunpan', name: '阿里云盘 CLI', name_zh: '阿里云盘命令行', bin: 'aliyunpan', category: 'storage', install: 'winget install tickstep.aliyunpan --source winget --silent', authHint: 'aliyunpan login', configPaths: ['~/.aliyunpan'], envKeys: ['ALIYUNPAN_CONFIG_DIR'], docs: 'https://github.com/tickstep/aliyunpan', detected: { installed: false } },
  { id: 'aws', name: 'AWS CLI', name_zh: '亚马逊云科技命令行', bin: 'aws', category: 'cloud', install: 'winget install --id Amazon.AWSCLI', authHint: 'aws configure', configPaths: ['~/.aws/credentials'], envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE'], docs: 'https://docs.aws.amazon.com/cli/', detected: { installed: false } },
  { id: 'aliyun', name: '阿里云 CLI', name_zh: '阿里云命令行', bin: 'aliyun', category: 'cloud', install: 'pip install aliyuncli', authHint: 'aliyun configure', configPaths: ['~/.aliyun/config.json'], envKeys: ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET'], docs: 'https://help.aliyun.com/zh/cli/', detected: { installed: false } },
  { id: 'tcb', name: '腾讯云 CloudBase CLI', name_zh: '腾讯云开发 CloudBase 命令行', bin: 'tcb', category: 'cloud-product', install: 'npm install -g @cloudbase/cli', authHint: 'tcb login', configPaths: ['~/.cloudbase'], envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'TCB_ENV_ID'], docs: 'https://docs.cloudbase.net/cli-v1/intro', detected: { installed: false } },
  { id: 'sam', name: 'AWS SAM CLI', name_zh: 'AWS SAM 无服务器命令行', bin: 'sam', category: 'cloud-product', install: 'winget install --id Amazon.SAM-CLI -e', authHint: 'sam deploy --guided', configPaths: ['~/.aws'], envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_REGION'], docs: 'https://docs.aws.amazon.com/serverless-application-model/', detected: { installed: false } },
  { id: 'func', name: 'Azure Functions Core Tools', name_zh: 'Azure Functions 命令行', bin: 'func', category: 'cloud-product', install: 'winget install --id Microsoft.Azure.FunctionsCoreTools -e', authHint: 'func azure functionapp publish', configPaths: ['~/.azure'], envKeys: ['AZURE_SUBSCRIPTION_ID', 'AZURE_TENANT_ID'], docs: 'https://learn.microsoft.com/azure/azure-functions/functions-run-local', detected: { installed: false } },
  { id: 'firebase', name: 'Firebase CLI', name_zh: 'Firebase 部署命令行', bin: 'firebase', category: 'cloud-product', install: 'npm install -g firebase-tools', authHint: 'firebase login', configPaths: ['~/.config/configstore/firebase-tools.json'], envKeys: ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_PROJECT_ID'], docs: 'https://firebase.google.com/docs/cli', detected: { installed: false } },
  { id: 'docker', name: 'Docker CLI', name_zh: 'Docker 容器命令行', bin: 'docker', category: 'devops', install: 'winget install --id Docker.DockerDesktop', authHint: 'docker login', configPaths: ['~/.docker/config.json'], envKeys: ['DOCKER_HOST'], docs: 'https://docs.docker.com/reference/cli/docker/', detected: { installed: true, version: 'Docker version 27.4.1', path: 'C:/bin/docker.exe', auth: { status: 'unknown' } } },
  { id: 'vercel', name: 'Vercel CLI', name_zh: 'Vercel 部署命令行', bin: 'vercel', category: 'deploy', install: 'npm install -g vercel', authHint: 'vercel login', configPaths: ['~/.vercel'], envKeys: ['VERCEL_TOKEN'], docs: 'https://vercel.com/docs/cli', detected: { installed: true, version: 'Vercel CLI 39.2.0', path: 'C:/bin/vercel.cmd', auth: { status: 'needs_login' } } },
)
previewData.toolkit.cli[2].detected.auth = { status: 'authenticated', checked_at: now, elapsed_ms: 132 }

const tokens = {
  light: {
    '--dsw-alias-bg-base': '#ffffff', '--dsw-alias-bg-layer-1': '#f6f6f7', '--dsw-alias-bg-layer-2': '#ffffff',
    '--dsw-alias-border-l1': 'rgba(0,0,0,0.08)', '--dsw-alias-border-l2': 'rgba(0,0,0,0.16)',
    '--dsw-alias-label-primary': '#18181b', '--dsw-alias-label-secondary': '#71717a',
    '--dsw-alias-brand-primary': '#4d5bfe', '--dsw-alias-state-success-primary': '#17915e',
    '--dsw-alias-state-warn-primary': '#b06d00', '--dsw-alias-state-idle-primary': '#a1a1aa',
    '--dsw-alias-state-error-primary': '#d33b3b',
  },
  dark: {
    '--dsw-alias-bg-base': '#0c0c0e', '--dsw-alias-bg-layer-1': '#131316', '--dsw-alias-bg-layer-2': '#18181c',
    '--dsw-alias-border-l1': 'rgba(255,255,255,0.08)', '--dsw-alias-border-l2': 'rgba(255,255,255,0.16)',
    '--dsw-alias-label-primary': '#f2f2f4', '--dsw-alias-label-secondary': '#a1a1aa',
    '--dsw-alias-brand-primary': '#7f8cff', '--dsw-alias-state-success-primary': '#3ecf8e',
    '--dsw-alias-state-warn-primary': '#e0b23c', '--dsw-alias-state-idle-primary': '#71717a',
    '--dsw-alias-state-error-primary': '#f16a6a',
  },
}

function popupPage(mode, device) {
  const vars = Object.entries(tokens[mode]).map(([k, v]) => k + ':' + v).join(';')
  const body = renderToStaticMarkup(h(plugin.__internals.CredentialPopup, {
    initialRequest: device ? {
      id: 'req-demo-device',
      connector: 'github',
      displayName: 'GitHub',
      usage: '读取仓库、Issue 或代码搜索结果，完成本次 Agent 任务。',
      fields: [],
      device: { user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900 },
    } : {
      id: 'req-demo',
      connector: 'github',
      displayName: 'GitHub',
      usage: '读取仓库、Issue 或代码搜索结果，完成本次 Agent 任务。',
      fields: [{ key: 'GITHUB_TOKEN', label: 'GitHub Personal Access Token', type: 'password', placeholder: 'ghp_... 或 github_pat_...' }],
    },
  }))
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=1280">'
    + '<style>html,body{margin:0;padding:0;min-height:720px;}:root{' + vars + '}'
    + 'body{background:var(--dsw-alias-bg-base);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",Inter,sans-serif;}'
    + '*{box-sizing:border-box;}</style></head><body data-mode="' + mode + '">' + body + '</body></html>'
}

function page(mode, tab) {
  const vars = Object.entries(tokens[mode]).map(([k, v]) => k + ':' + v).join(';')
  const body = renderToStaticMarkup(h(plugin.__internals.HubPanel, { view: 'main', previewData, previewTab: tab || 'connectors' }))
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=1280">'
    + '<style>'
    + 'html,body{margin:0;padding:0;}' + ':root{' + vars + '}'
    + 'body{background:var(--dsw-alias-bg-base);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",Inter,sans-serif;}'
    + '*{box-sizing:border-box;}'
    + '</style></head><body data-mode="' + mode + '">' + body + '</body></html>'
}

mkdirSync(outDir, { recursive: true })
for (const mode of ['light', 'dark']) {
  writeFileSync(new URL('hub-' + mode + '.html', outDir), page(mode), 'utf8')
}
writeFileSync(new URL('hub-env.html', outDir), page('light', 'env'), 'utf8')
writeFileSync(new URL('hub-vendors.html', outDir), page('light', 'vendors'), 'utf8')
writeFileSync(new URL('hub-channels.html', outDir), page('light', 'channels'), 'utf8')
previewData.productsResults = {
  lambda: {
    ok: true,
    structured: {
      title: 'Lambda 函数',
      columns: [{ key: 'name', label: '名称' }, { key: 'runtime', label: '运行时' }, { key: 'updated', label: '更新时间' }],
      rows: [
        { name: 'api', runtime: 'nodejs20.x', updated: '2026-11-01T10:00:00Z' },
        { name: 'worker', runtime: 'python3.12', updated: '2026-10-30T08:00:00Z' },
      ],
      truncated: false,
    },
  },
}
previewData.deps = {
  ok: true,
  note: '只读盘点 + 白名单安装/升级；受管运行时只读；安装可能触发 UAC。',
  admin: false,
  counts: { ok: 5, absent: 3, outdated: 1, managed: 1, unknown: 0 },
  items: [
    { id: 'node', name: 'Node.js', name_zh: 'Node.js 运行时', bin: 'node', category: 'runtime', required: '20.0.0', version: '24.21.0', path: 'C:\\Users\\YOUR_USERNAME\\opt\\node-v24.21.0\\node.exe', status: 'ok', managed: false, docs: 'https://nodejs.org', install: 'winget install --id OpenJS.NodeJS.LTS -e', error: '' },
    { id: 'dsh-node', name: 'DSH Node', name_zh: 'DSH 自带 Node', bin: 'node', category: 'runtime', required: '20.0.0', version: '24.21.0', path: 'C:\\Users\\YOUR_USERNAME\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\node\\bin\\node.exe', status: 'managed', managed: true, docs: 'https://nodejs.org', install: 'winget install --id OpenJS.NodeJS.LTS -e', error: '' },
    { id: 'pnpm', name: 'pnpm', name_zh: 'pnpm 包管理器', bin: 'pnpm', category: 'package', required: '8.0.0', version: '7.0.0', path: 'C:\\Users\\YOUR_USERNAME\\opt\\node-v24.21.0\\pnpm.cmd', status: 'outdated', managed: false, docs: 'https://pnpm.io', install: 'npm install -g pnpm', error: '' },
    { id: 'python', name: 'Python', name_zh: 'Python 运行时', bin: 'python', category: 'runtime', required: '3.10.0', version: '3.12.10', path: 'C:\\Users\\YOUR_USERNAME\\AppData\\Local\\Programs\\Python\\Python312\\python.exe', status: 'ok', managed: false, docs: 'https://www.python.org', install: 'winget install --id Python.Python.3.12 -e', error: '' },
    { id: 'pip', name: 'pip', name_zh: 'Python 包管理器', bin: 'pip', category: 'package', required: '23.0.0', version: '25.0.1', path: 'C:\\Users\\YOUR_USERNAME\\AppData\\Local\\Programs\\Python\\Python312\\Scripts\\pip.exe', status: 'ok', managed: false, docs: 'https://pip.pypa.io', install: 'python -m ensurepip --upgrade', error: '' },
    { id: 'git', name: 'Git', name_zh: '版本控制', bin: 'git', category: 'vcs', required: '2.30.0', version: '2.56.0', path: 'C:\\Program Files\\Git\\cmd\\git.exe', status: 'ok', managed: false, docs: 'https://git-scm.com', install: 'winget install --id Git.Git -e', error: '' },
    { id: 'winget', name: 'winget', name_zh: 'Windows 包管理器', bin: 'winget', category: 'package', required: '1.6.0', version: '1.29.380', path: 'C:\\Users\\YOUR_USERNAME\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe', status: 'ok', managed: false, docs: 'https://learn.microsoft.com/windows/package-manager/', install: '', error: '' },
    { id: 'docker', name: 'Docker', name_zh: '容器运行时', bin: 'docker', category: 'container', required: '24.0.0', version: '', path: '', status: 'absent', managed: false, docs: 'https://docs.docker.com', install: 'winget install --id Docker.DockerDesktop -e', error: '未安装' },
    { id: 'uv', name: 'uv', name_zh: 'Python 极速包管理器', bin: 'uv', category: 'package', required: '0.4.0', version: '', path: '', status: 'absent', managed: false, docs: 'https://docs.astral.sh/uv/', install: 'winget install --id astral-sh.uv -e', error: '未安装' },
    { id: 'rg', name: 'ripgrep', name_zh: 'ripgrep 搜索工具', bin: 'rg', category: 'tool', required: '13.0.0', version: '', path: '', status: 'absent', managed: false, docs: 'https://github.com/BurntSushi/ripgrep', install: 'winget install --id BurntSushi.ripgrep.MSVC -e', error: '未安装' },
  ],
}
previewData.depsVerify = {
  node: { ok: true, latency_ms: 12, output: 'ok', error: '' },
  pnpm: { ok: false, latency_ms: 40, output: '', error: '退出码 1：版本低于要求' },
}
previewData.skills.recommended = [{
  id: 'quarkclouddrive',
  name: '夸克网盘官方 Skill',
  license: 'Apache-2.0',
  summary: '上传/下载、分享转存、搜索、批量重命名、相册整理、AI 文件总结。',
  requires: ['Node.js >= 16'],
  install: 'git clone --depth 1 https://github.com/quark-clouddrive/quarkclouddrive_offical.git && bash quarkclouddrive_offical/skills/quarkclouddrive/scripts/install.sh',
  docs: 'https://github.com/quark-clouddrive/quarkclouddrive_offical',
  repo: 'quark-clouddrive/quarkclouddrive_offical',
  stars: 78,
  tags: ['storage', 'quark'],
}]
writeFileSync(new URL('hub-experts.html', outDir), page('light', 'experts'), 'utf8')
writeFileSync(new URL('hub-products.html', outDir), page('light', 'products'), 'utf8')
writeFileSync(new URL('hub-deps.html', outDir), page('light', 'deps'), 'utf8')
previewData.versions = {
  ok: true,
  hub: { version: '6.26.0', plugin: 'dsh-connector-hub' },
  runtime: { dsh: '0.2.1-rc.5', node: '24.21.0', platform: 'win32', arch: 'x64' },
  managers: { pnpm: '11.7.0', python: '3.12.10' },
  deps: { counts: { ok: 6, outdated: 1, absent: 3, managed: 1 } },
}
previewData.logs = {
  ok: true, source: 'all',
  stats: { total: 4, success: 2, failed: 1, other: 1, sources: { audit: 2, event: 1, channel: 1 } },
  entries: [
    { source: 'event', at: '2026-11-05T01:05:00.000Z', title: 'mcp.test', message: 'notion 连接通过', status: 'success', elapsed_ms: 0 },
    { source: 'audit', at: '2026-11-05T01:00:00.000Z', title: 'action:aliyunpan · install', message: 'exit 0', status: 'success', elapsed_ms: 8450 },
    { source: 'audit', at: '2026-11-05T00:55:00.000Z', title: 'action:aliyunpan · login', message: 'exit 1', status: 'failed', elapsed_ms: 1200 },
    { source: 'channel', at: '2026-11-05T00:50:00.000Z', title: 'channel · feishu', message: '收到 verification 回调', status: 'received', elapsed_ms: 0 },
  ],
}
previewData.office = officeCatalog()
previewData.officeSchema = buildPortableSchema('project-tasks', '').schema
previewData.nativeTables = [{ id: 'demo01', name: '项目任务（原生）', template_id: 'project-tasks', field_count: 7, record_count: 2, updated_at: '' }]
previewData.nativeTable = {
  id: 'demo01', name: '项目任务（原生）', template_id: 'project-tasks',
  fields: [
    { key: 'title', label: '任务名称', type: 'text' },
    { key: 'status', label: '状态', type: 'select', options: ['未开始', '进行中', '完成'] },
    { key: 'due', label: '截止日期', type: 'date' },
    { key: 'formula_1', label: '逾期', type: 'formula', expression: '' },
  ],
  views: [{ name: '网格', type: 'grid' }],
  records: [
    { id: 'r1', values: { title: '整理需求', status: '进行中', due: '2026-11-20' }, computed: { formula_1: '正常' } },
    { id: 'r2', values: { title: '评审方案', status: '未开始', due: '2026-11-18' }, computed: { formula_1: '正常' } },
  ],
}
writeFileSync(new URL('hub-ops.html', outDir), page('light', 'ops'), 'utf8')
writeFileSync(new URL('hub-office.html', outDir), page('light', 'office'), 'utf8')
writeFileSync(new URL('hub-popup.html', outDir), popupPage('light'), 'utf8')
writeFileSync(new URL('hub-popup-device.html', outDir), popupPage('light', true), 'utf8')
writeFileSync(new URL('hub-skills.html', outDir), page('light', 'skills'), 'utf8')
console.log('preview written: hub-light.html, hub-dark.html, hub-env.html, hub-vendors.html, hub-channels.html, hub-experts.html, hub-products.html, hub-deps.html')
