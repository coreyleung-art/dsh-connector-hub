/**
 * 统一中文标签（M12）：凡是展示给用户的英文键/枚举，都配一个中文说明。
 * 原则：英文原名永远保留，中文作为补充；查不到时回退为空串（界面只显示原名）。
 */

/** 环境变量 / 密钥键 → 中文说明。 */
export const ENV_LABELS = Object.freeze({
  // SaaS 账号
  GITHUB_TOKEN: 'GitHub 个人访问令牌',
  GITEE_TOKEN: 'Gitee 私人令牌',
  TAILSCALE_API_KEY: 'Tailscale API 密钥',
  TAILSCALE_TAILNET: 'Tailnet 名称（如 example.com）',
  DROPBOX_ACCESS_TOKEN: 'Dropbox 访问令牌',

  // AWS
  AWS_ACCESS_KEY_ID: 'AWS 访问密钥 ID',
  AWS_SECRET_ACCESS_KEY: 'AWS 访问密钥 Secret',
  AWS_PROFILE: 'AWS 配置档案名',
  AWS_REGION: 'AWS 区域',
  AWS_SESSION_TOKEN: 'AWS 临时会话令牌',

  // Azure
  AZURE_SUBSCRIPTION_ID: 'Azure 订阅 ID',
  AZURE_TENANT_ID: 'Azure 租户 ID',
  AZURE_CLIENT_ID: 'Azure 客户端 ID',
  AZURE_CLIENT_SECRET: 'Azure 客户端 Secret',

  // Google Cloud
  GOOGLE_APPLICATION_CREDENTIALS: 'GCP 服务账号 JSON 路径',
  GCLOUD_PROJECT: 'GCP 项目 ID',
  GOOGLE_CLOUD_PROJECT: 'GCP 项目 ID',
  CLOUDSDK_CORE_PROJECT: 'gcloud 默认项目',

  // 阿里云
  ALIBABA_CLOUD_ACCESS_KEY_ID: '阿里云 AccessKey ID',
  ALIBABA_CLOUD_ACCESS_KEY_SECRET: '阿里云 AccessKey Secret',
  ALIBABA_CLOUD_REGION_ID: '阿里云区域',
  ALIYUN_ACCESS_KEY_ID: '阿里云 AccessKey ID（旧名）',
  ALIYUN_ACCESS_KEY_SECRET: '阿里云 AccessKey Secret（旧名）',

  // 腾讯云
  TENCENTCLOUD_SECRET_ID: '腾讯云 SecretId',
  TENCENTCLOUD_SECRET_KEY: '腾讯云 SecretKey',
  TENCENTCLOUD_REGION: '腾讯云区域',
  TENCENTCLOUD_SESSION_TOKEN: '腾讯云临时令牌',
  TCCLI_SECRET_ID: '腾讯云 SecretId（tccli）',
  TCCLI_SECRET_KEY: '腾讯云 SecretKey（tccli）',
  TCB_ENV_ID: 'CloudBase 环境 ID',
  FIREBASE_PROJECT_ID: 'Firebase 项目 ID',

  // 华为云
  HUAWEICLOUD_SDK_AK: '华为云 AccessKey',
  HUAWEICLOUD_SDK_SK: '华为云 SecretKey',
  HUAWEICLOUD_SDK_PROJECT_ID: '华为云项目 ID',

  // 火山引擎
  VOLCENGINE_ACCESS_KEY: '火山引擎 AccessKey',
  VOLCENGINE_SECRET_KEY: '火山引擎 SecretKey',
  VOLCENGINE_REGION: '火山引擎区域',

  // 部署平台
  VERCEL_TOKEN: 'Vercel 令牌',
  VERCEL_ORG_ID: 'Vercel 组织 ID',
  VERCEL_PROJECT_ID: 'Vercel 项目 ID',
  CLOUDFLARE_API_TOKEN: 'Cloudflare API 令牌',
  CLOUDFLARE_ACCOUNT_ID: 'Cloudflare 账户 ID',
  SUPABASE_ACCESS_TOKEN: 'Supabase 访问令牌',
  FLY_API_TOKEN: 'Fly.io API 令牌',
  FLY_ORG: 'Fly.io 组织',
  DIGITALOCEAN_ACCESS_TOKEN: 'DigitalOcean 访问令牌',

  // 基础设施
  DOCKER_HOST: 'Docker 守护进程地址',
  DOCKER_CONFIG: 'Docker 配置目录',
  DOCKER_AUTH_CONFIG: 'Docker 登录配置（JSON）',
  KUBECONFIG: 'Kubernetes 配置文件路径',
  TF_CLI_CONFIG_FILE: 'Terraform CLI 配置路径',
  PULUMI_ACCESS_TOKEN: 'Pulumi 访问令牌',
  HELM_REPOSITORY_CONFIG: 'Helm 仓库配置路径',
  HELM_REPOSITORY_CACHE: 'Helm 仓库缓存目录',

  // 版本控制
  GH_TOKEN: 'GitHub 令牌（gh CLI）',
  GH_HOST: 'GitHub 企业域名',
  GITLAB_TOKEN: 'GitLab 令牌',
  GITLAB_HOST: 'GitLab 实例地址',

  // 通道：飞书
  FEISHU_APP_ID: '飞书 App ID',
  FEISHU_APP_SECRET: '飞书 App Secret',
  FEISHU_RECEIVE_ID: '飞书接收方 ID（chat_id / open_id）',
  FEISHU_RECEIVE_ID_TYPE: '飞书接收方 ID 类型（默认 chat_id）',
  FEISHU_VERIFICATION_TOKEN: '飞书事件校验 Token',

  // 通道：企业微信
  WECOM_CORP_ID: '企业微信 CorpID',
  WECOM_SECRET: '企业微信应用 Secret',
  WECOM_AGENT_ID: '企业微信应用 AgentID',
  WECOM_TOUSER: '企业微信接收人（userid 或 @all）',

  // 通道：钉钉
  DINGTALK_APP_KEY: '钉钉 AppKey',
  DINGTALK_APP_SECRET: '钉钉 AppSecret',
  DINGTALK_WEBHOOK: '钉钉群机器人 Webhook',
  DINGTALK_SECRET: '钉钉加签密钥',

  // 通道：Slack / Telegram / Discord
  SLACK_BOT_TOKEN: 'Slack Bot 令牌',
  SLACK_CHANNEL_ID: 'Slack 频道 ID',
  TELEGRAM_BOT_TOKEN: 'Telegram Bot 令牌',
  TELEGRAM_CHAT_ID: 'Telegram 会话 ID',
  DISCORD_BOT_TOKEN: 'Discord Bot 令牌',
  DISCORD_CHANNEL_ID: 'Discord 频道 ID',
  BAIDU_NETDISK_ACCESS_TOKEN: '百度网盘开放平台 Access Token',
  BAIDU_ACCESS_TOKEN: '百度网盘 Access Token',
  ALIYUNPAN_CONFIG_DIR: '阿里云盘配置目录',
  FLOWERCLAW_MCP_KEY: 'Flowerclaw MCP 密钥（X-MCP-Key）',
  FLOWERCLAW_USERNAME: 'Flowerclaw 账号',
  FLOWERCLAW_PASSWORD: 'Flowerclaw 密码',
  LARK_APP_ID: '飞书应用 App ID',
  LARK_APP_SECRET: '飞书应用 App Secret',
  WECOM_CORP_ID: '企业微信 Corp ID',
  WECOM_AGENT_ID: '企业微信 Agent ID',
  WECOM_SECRET: '企业微信 Secret',
  NOTION_TOKEN: 'Notion 集成令牌',
  FIRECRAWL_API_KEY: 'Firecrawl API Key',
  YUQUE_TOKEN: '语雀 Token',
  SENTRY_ACCESS_TOKEN: 'Sentry 访问令牌',
  GITHUB_OAUTH_CLIENT_ID: 'GitHub OAuth App Client ID（Device Flow）',

  // MCP 目录里出现的键
  NOTION_TOKEN: 'Notion 集成令牌',
  LINEAR_ACCESS_TOKEN: 'Linear 访问令牌',
  FIRECRAWL_API_KEY: 'Firecrawl API Key',
  YUQUE_TOKEN: '语雀 Token',
  MASTERGO_TOKEN: 'MasterGo 令牌',
  SENTRY_ACCESS_TOKEN: 'Sentry 访问令牌',
  LARK_APP_ID: '飞书 App ID（lark-mcp）',
  LARK_APP_SECRET: '飞书 App Secret（lark-mcp）',
  appId: '应用 App ID',
  appSecret: '应用 App Secret',
  userAccessToken: '用户访问令牌',
})

/** 传输 / 类型 / 状态 / 动作 / 标签的中文说明。 */
export const TRANSPORT_LABELS = Object.freeze({
  stdio: 'stdio（标准输入输出）',
  'streamable-http': 'HTTP（流式）',
  http: 'HTTP',
})

export const KIND_LABELS = Object.freeze({
  bundle: 'DSH 插件',
  'mcp-stdio': 'stdio MCP',
  guide: '接入指引',
})

export const STATUS_LABELS = Object.freeze({
  running: '运行中',
  ok: '成功',
  failed: '失败',
  started: '已启动',
  queued: '排队中',
  pending: '等待中',
  active: '运行中',
  parked: '待启用',
  installed: '已安装',
  absent: '未安装',
  needs_login: '待登录',
  authenticated: '已登录',
  reachable: '可达',
})

export const ACTION_LABELS = Object.freeze({
  install: '安装',
  upgrade: '升级',
  login: '登录',
  send_test: '发送测试消息',
})

export const TAG_LABELS = Object.freeze({
  review: '代码审查',
  diff: '差异',
  quality: '质量',
  arch: '架构',
  design: '设计',
  tradeoff: '取舍',
  debug: '调试',
  incident: '故障',
  'root-cause': '根因',
  product: '产品',
  spec: '需求',
  scope: '范围',
  data: '数据',
  sql: 'SQL',
  metrics: '指标',
  docs: '文档',
  writing: '写作',
  release: '发布',
  security: '安全',
  audit: '审计',
  threat: '威胁模型',
  ui: '界面',
  ux: '体验',
  backend: '后端',
  api: '接口',
  frontend: '前端',
  mobile: '移动端',
  ios: 'iOS',
  android: 'Android',
  database: '数据库',
  devops: '运维',
  testing: '测试',
  ml: '机器学习',
  pipeline: '数据管道',
  growth: '增长',
  career: '职业',
  communication: '沟通',
  translation: '翻译',
  'open-source': '开源',
  prompt: '提示词',
  a11y: '无障碍',
  perf: '性能',
  community: '社区精选',
  team: '团队协作',
})

/** CLI 名称 → 中文别名（英文原名保留）。 */
export const CLI_NAME_LABELS = Object.freeze({
  'lark-cli': '飞书官方命令行',
  'wecom-cli': '企业微信官方命令行',
  gh: 'GitHub 官方命令行',
  git: '版本控制工具',
  aws: '亚马逊云科技命令行',
  az: '微软 Azure 命令行',
  gcloud: '谷歌云命令行',
  aliyun: '阿里云命令行',
  aliyunpan: '阿里云盘命令行',
  tccli: '腾讯云命令行',
  tcb: '腾讯云开发 CloudBase 命令行',
  sam: 'AWS SAM 无服务器命令行',
  cdk: 'AWS CDK 基础设施即代码',
  amplify: 'AWS Amplify 前端全栈命令行',
  eb: 'AWS Elastic Beanstalk 命令行',
  func: 'Azure Functions 命令行',
  swa: 'Azure 静态 Web 应用命令行',
  bicep: 'Azure Bicep 基础设施编译',
  firebase: 'Firebase 部署命令行',
  s: 'Serverless Devs 多云部署命令行',
  hcloud: '华为云命令行',
  volc: '火山引擎命令行',
  vercel: 'Vercel 部署命令行',
  wrangler: 'Cloudflare Workers 命令行',
  supabase: 'Supabase 命令行',
  flyctl: 'Fly.io 命令行',
  doctl: 'DigitalOcean 命令行',
  docker: 'Docker 容器命令行',
  kubectl: 'Kubernetes 命令行',
  terraform: 'Terraform 基础设施命令行',
  pulumi: 'Pulumi 基础设施命令行',
  helm: 'Helm 包管理命令行',
  glab: 'GitLab 官方命令行',
})

/** MCP 目录 id → 中文别名。 */
export const MCP_NAME_LABELS = Object.freeze({
  'feishu-dsh-bundle': '飞书 MCP（DSH 插件）',
  'feishu-official-mcp': '飞书官方 MCP',
  'wecom-mcp': '企业微信 MCP',
  'baidu-netdisk-mcp': '百度网盘 MCP',
  'flowerclaw-mcp': 'Flowerclaw 供应链 MCP',
  'notion-mcp': 'Notion 协作笔记 MCP',
  'linear-mcp': 'Linear 项目管理 MCP',
  'firecrawl-mcp': 'Firecrawl 网页抓取 MCP',
  'yuque-mcp': '语雀文档 MCP',
  'dingtalk-mcp': '钉钉 MCP',
  'mastergo-magic-mcp': 'MasterGo 设计稿 MCP',
  'sentry-mcp': 'Sentry 错误监控 MCP',
  'aliyun-ops-mcp': '阿里云运维 MCP',
})

/** MCP 行 serverName → 中文别名（插件里常见的行名）。 */
export const MCP_ROW_LABELS = Object.freeze({
  notion: 'Notion 协作笔记',
  firecrawl: 'Firecrawl 网页抓取',
  yuque: '语雀文档',
  dingtalk: '钉钉',
  mastergo: 'MasterGo 设计稿',
  sentry: 'Sentry 错误监控',
  linear: 'Linear 项目管理',
})

export function labelCliName(id) {
  return CLI_NAME_LABELS[String(id || '')] || ''
}

export function labelMcpName(id) {
  return MCP_NAME_LABELS[String(id || '')] || ''
}

export function labelMcpRow(serverName) {
  return MCP_ROW_LABELS[String(serverName || '')] || ''
}

/** 覆盖率测试用：所有名称类标签。 */
export const NAME_LABELS = Object.freeze({
  cli: CLI_NAME_LABELS,
  mcp: MCP_NAME_LABELS,
  mcpRow: MCP_ROW_LABELS,
})

/** 查中文说明；查不到返回空串（调用方只显示英文原名）。 */
export function labelEnv(key) {
  return ENV_LABELS[String(key || '')] || ''
}

export function labelTag(tag) {
  return TAG_LABELS[String(tag || '')] || ''
}

export function labelTransport(value) {
  return TRANSPORT_LABELS[String(value || '')] || ''
}

export function labelKind(value) {
  return KIND_LABELS[String(value || '')] || ''
}

export function labelStatus(value) {
  return STATUS_LABELS[String(value || '')] || ''
}

export function labelAction(value) {
  return ACTION_LABELS[String(value || '')] || ''
}

/** 统一展示：英文原名 + 中文（有中文时）。 */
export function withChinese(value, label) {
  const name = String(value || '')
  const text = String(label || '').trim()
  return text === '' ? name : name + '（' + text + '）'
}
