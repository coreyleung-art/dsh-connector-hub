/**
 * 通用工具集成：命令行工具探测 + 推荐 MCP 服务器目录。
 *
 * 事实来源（2026-11 核）：
 *  - 飞书官方 CLI：`@larksuite/cli`，bin `lark-cli`，安装 `npx @larksuite/cli@latest install`，
 *    配套 Skill：`npx skills add larksuite/cli -y -g`，官方仓 larksuite/cli。
 *  - 企业微信官方 CLI：`@wecom/cli`，bin `wecom-cli`，安装 `npm i -g @wecom/cli`，
 *    配套 Skill：`npx skills add WeComTeam/wecom-cli -y -g`，鉴权 `wecom-cli auth init`。
 *  - 飞书 MCP：DSH 插件 `dsh-feishu-mcp`（Settings → 飞书 填 appId/appSecret）；
 *    官方 MCP 服务 `@larksuiteoapi/lark-mcp`（bin `lark-mcp`）。
 *  - 企业微信 MCP：社区 `wecom-mcp`（bin `wecom-mcp`）。
 *
 * 安全：探测只做「定位可执行文件 + 跑 --version」，命令与参数全部来自常量目录，
 * 不接受任何外部输入；不联网；5 秒超时；输出截断并做 token 脱敏。
 */
import { execFile } from 'node:child_process'
import { labelEnv, labelCliName, labelMcpName } from './labels.js'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const PROBE_TIMEOUT_MS = 5000
const MAX_VERSION_CHARS = 120
const CACHE_TTL_MS = 60_000
const IS_WINDOWS = process.platform === 'win32'

const SECRET_PATTERNS = [
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bsl\.[A-Za-z0-9._-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
]

function redact(text) {
  let out = String(text)
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '***')
  return out
}

/** 目录：只探测这些二进制，参数固定为 --version。 */
const RAW_CLI_CATALOG = Object.freeze([  Object.freeze({
    id: 'lark-cli',
    name: '飞书 CLI',
    bin: 'lark-cli',
    packageName: '@larksuite/cli',
    description: '飞书官方命令行：消息、文档、多维表格、电子表格、日历、邮件、任务、会议，200+ 命令，自带 26 个 Agent Skill。',
    install: 'npm install -g @larksuite/cli',
    altInstall: 'npx @larksuite/cli@latest install',
    skill: 'npx skills add larksuite/cli -y -g',
    authHint: '首次运行按官方 README 的 Auth 步骤完成登录（OAuth）',
    docs: 'https://github.com/larksuite/cli',
    trust: '官方',
    versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'wecom-cli',
    name: '企业微信 CLI',
    bin: 'wecom-cli',
    packageName: '@wecom/cli',
    description: '企业微信官方命令行：扫码或手动配置凭证后，可在终端/Agent 里操作企微能力。',
    install: 'npm install -g @wecom/cli',
    altInstall: '',
    skill: 'npx skills add WeComTeam/wecom-cli -y -g',
    authHint: 'wecom-cli auth init（默认扫码，--manual 手动输入；用 auth show 查看）',
    docs: 'https://github.com/WecomTeam/wecom-cli',
    trust: '官方',
    versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'gh',
    name: 'GitHub CLI',
    bin: 'gh',
    packageName: '',
    description: 'GitHub 官方命令行：仓库、Issue、PR、Actions。已有的 connector_github_* 工具走 REST，gh 适合脚本化操作。',
    install: 'winget install --id GitHub.cli',
    altInstall: '',
    skill: '',
    authHint: 'gh auth login',
    docs: 'https://cli.github.com/',
    trust: '官方',
    versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'git',
    name: 'Git',
    bin: 'git',
    packageName: '',
    description: '版本控制基础工具；connector 的仓库类操作与 worktree 依赖它。',
    install: 'winget install --id Git.Git',
    altInstall: '',
    skill: '',
    authHint: 'git config --global user.name / user.email',
    docs: 'https://git-scm.com/',
    trust: '官方',
    versionArgs: ['--version'],
  }),
])

/**
 * 云厂商 / 基础设施 CLI（M1 目录 v2）。
 * 约束：每条只有「安装命令 + 鉴权命令 + 只读探针」，不含任何凭据值；
 * 安装方式写成一条可核实命令，不自动执行。
 */
const MORE_CLI = Object.freeze([
  Object.freeze({
    id: 'aws', name: 'AWS CLI', bin: 'aws', category: 'cloud',
    install: 'winget install --id Amazon.AWSCLI',
    description: 'AWS 官方 CLI：STS 身份、S3、EC2、IAM 等。',
    authHint: 'aws configure（或 aws sso login）',
    authProbe: ['sts', 'get-caller-identity'],
    configPaths: ['~/.aws/credentials', '~/.aws/config'],
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE', 'AWS_REGION'],
    docs: 'https://docs.aws.amazon.com/cli/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'az', name: 'Azure CLI', bin: 'az', category: 'cloud',
    install: 'winget install --id Microsoft.AzureCLI',
    description: 'Azure 官方 CLI：资源组、VM、AKS、订阅管理。',
    authHint: 'az login',
    authProbe: ['account', 'show'],
    configPaths: ['~/.azure'],
    envKeys: ['AZURE_SUBSCRIPTION_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'],
    docs: 'https://learn.microsoft.com/cli/azure/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'gcloud', name: 'Google Cloud CLI', bin: 'gcloud', category: 'cloud',
    install: 'winget install --id Google.CloudSDK',
    description: 'GCP 官方 CLI：项目、GKE、Cloud Run、IAM。',
    authHint: 'gcloud auth login',
    authProbe: ['auth', 'list', '--format=value(account)'],
    configPaths: ['~/.config/gcloud'],
    envKeys: ['GOOGLE_APPLICATION_CREDENTIALS', 'GCLOUD_PROJECT', 'CLOUDSDK_CORE_PROJECT'],
    docs: 'https://cloud.google.com/sdk/docs',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'tcb', name: '腾讯云 CloudBase CLI', bin: 'tcb', category: 'cloud-product',
    install: 'npm install -g @cloudbase/cli',
    description: '腾讯云开发（CloudBase）官方 CLI：静态托管、云函数、数据库、环境管理。',
    authHint: 'tcb login（浏览器授权，或配置 SecretId/SecretKey）',
    configPaths: ['~/.cloudbase'],
    envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'TCB_ENV_ID'],
    docs: 'https://docs.cloudbase.net/cli-v1/intro',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'sam', name: 'AWS SAM CLI', bin: 'sam', category: 'cloud-product',
    install: 'winget install --id Amazon.SAM-CLI -e',
    description: '构建/本地调试/部署 AWS Lambda 与 API Gateway。',
    authHint: 'sam deploy --guided（沿用 AWS 凭据）',
    configPaths: ['~/.aws'],
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION'],
    docs: 'https://docs.aws.amazon.com/serverless-application-model/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'cdk', name: 'AWS CDK', bin: 'cdk', category: 'cloud-product',
    install: 'npm install -g aws-cdk',
    description: '用 TypeScript/Python 定义 AWS 基础设施并部署。',
    authHint: 'cdk bootstrap / cdk deploy（沿用 AWS 凭据）',
    configPaths: ['~/.aws', 'cdk.json'],
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION'],
    docs: 'https://docs.aws.amazon.com/cdk/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'amplify', name: 'AWS Amplify CLI', bin: 'amplify', category: 'cloud-product',
    install: 'npm install -g @aws-amplify/cli',
    description: 'Amplify 前端/全栈托管与后端资源。',
    authHint: 'amplify configure',
    configPaths: ['~/.aws-amplify'],
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
    docs: 'https://docs.amplify.aws/cli/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'eb', name: 'AWS Elastic Beanstalk CLI', bin: 'eb', category: 'cloud-product',
    install: 'pip install awsebcli',
    description: 'Elastic Beanstalk 应用部署与环境管理。',
    authHint: 'eb init',
    configPaths: ['~/.elasticbeanstalk'],
    envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION'],
    docs: 'https://docs.aws.amazon.com/elasticbeanstalk/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'func', name: 'Azure Functions Core Tools', bin: 'func', category: 'cloud-product',
    install: 'winget install --id Microsoft.Azure.FunctionsCoreTools -e',
    description: 'Azure Functions 本地运行与发布。',
    authHint: 'func azure functionapp publish（沿用 az 登录）',
    configPaths: ['~/.azure'],
    envKeys: ['AZURE_SUBSCRIPTION_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'],
    docs: 'https://learn.microsoft.com/azure/azure-functions/functions-run-local',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'swa', name: 'Azure Static Web Apps CLI', bin: 'swa', category: 'cloud-product',
    install: 'npm install -g @azure/static-web-apps-cli',
    description: '静态站点 + API 的本地开发与部署（SWA）。',
    authHint: 'swa login（沿用 az 登录）',
    configPaths: ['~/.azure'],
    envKeys: ['AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_SECRET'],
    docs: 'https://azure.github.io/static-web-apps-cli/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'bicep', name: 'Azure Bicep', bin: 'bicep', category: 'cloud-product',
    install: 'winget install --id Microsoft.Bicep -e',
    description: 'Azure 声明式基础设施（Bicep 编译器）。',
    authHint: 'az deployment group create（沿用 az 登录）',
    configPaths: ['~/.azure'],
    envKeys: ['AZURE_SUBSCRIPTION_ID', 'AZURE_TENANT_ID'],
    docs: 'https://learn.microsoft.com/azure/azure-resource-manager/bicep/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'firebase', name: 'Firebase CLI', bin: 'firebase', category: 'cloud-product',
    install: 'npm install -g firebase-tools',
    description: 'Firebase 托管、函数、Firestore 规则与模拟器。',
    authHint: 'firebase login（浏览器授权）',
    configPaths: ['~/.config/configstore/firebase-tools.json'],
    envKeys: ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_PROJECT_ID'],
    docs: 'https://firebase.google.com/docs/cli',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 's', name: 'Serverless Devs', bin: 's', category: 'cloud-product',
    install: 'npm install -g @serverless-devs/s',
    description: '多云 Serverless 部署（阿里云 FC、AWS Lambda 等）。',
    authHint: 's config add',
    configPaths: ['~/.s'],
    envKeys: ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET'],
    docs: 'https://docs.serverless-devs.com/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'aliyunpan', name: '阿里云盘 CLI', bin: 'aliyunpan', category: 'storage',
    install: 'winget install tickstep.aliyunpan --source winget --silent',
    description: '阿里云盘官方命令行：列表、上传/下载（断点续传）、同步备份、相册下载。',
    authHint: 'aliyunpan login（浏览器授权 + 扫码，两步登录）',
    configPaths: ['~/.aliyunpan'],
    envKeys: ['ALIYUNPAN_CONFIG_DIR'],
    docs: 'https://github.com/tickstep/aliyunpan',
    trust: '官方', versionArgs: ['--version'], authProbe: ['who'],
  }),
  Object.freeze({
    id: 'aliyun', name: '阿里云 CLI', bin: 'aliyun', category: 'cloud',
    install: 'pip install aliyuncli',
    description: '阿里云官方 CLI（Python）：ECS/RDS/OSS/STS。',
    authHint: 'aliyun configure（建议只读 RAM 子账号）',
    authProbe: ['sts', 'GetCallerIdentity'],
    configPaths: ['~/.aliyun/config.json'],
    envKeys: ['ALIBABA_CLOUD_ACCESS_KEY_ID', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET', 'ALIBABA_CLOUD_REGION_ID'],
    docs: 'https://help.aliyun.com/zh/cli/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'tccli', name: '腾讯云 CLI', bin: 'tccli', category: 'cloud',
    install: 'pip install tccli',
    description: '腾讯云官方 CLI（Python）：CVM/CDB/COS/STS。',
    authHint: 'tccli configure',
    authProbe: ['sts', 'GetCallerIdentity'],
    configPaths: ['~/.tccli'],
    envKeys: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY', 'TENCENTCLOUD_REGION'],
    docs: 'https://cloud.tencent.com/document/product/440',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'hcloud', name: '华为云 KooCLI', bin: 'hcloud', category: 'cloud',
    install: 'winget install --id Huawei.KooCLI',
    description: '华为云官方 CLI：ECS/OBS/IAM。',
    authHint: 'hcloud configure set',
    configPaths: ['~/.hcloud'],
    envKeys: ['HUAWEICLOUD_SDK_AK', 'HUAWEICLOUD_SDK_SK', 'HUAWEICLOUD_SDK_PROJECT_ID'],
    docs: 'https://support.huaweicloud.com/cli/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'volc', name: '火山引擎 CLI', bin: 'volc', category: 'cloud',
    install: 'npm install -g @volcengine/cli',
    description: '火山引擎 CLI：ECS/对象存储/函数服务。',
    authHint: 'volc configure',
    configPaths: ['~/.volcengine'],
    envKeys: ['VOLCENGINE_ACCESS_KEY', 'VOLCENGINE_SECRET_KEY', 'VOLCENGINE_REGION'],
    docs: 'https://www.volcengine.com/docs/6459',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'vercel', name: 'Vercel CLI', bin: 'vercel', category: 'deploy',
    install: 'npm install -g vercel',
    description: 'Vercel 官方 CLI：部署、环境变量、日志。',
    authHint: 'vercel login',
    authProbe: ['whoami'],
    configPaths: ['~/.vercel'],
    envKeys: ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID'],
    docs: 'https://vercel.com/docs/cli',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'wrangler', name: 'Cloudflare Wrangler', bin: 'wrangler', category: 'deploy',
    install: 'npm install -g wrangler',
    description: 'Cloudflare 官方 CLI：Workers、Pages、KV、R2。',
    authHint: 'wrangler login',
    authProbe: ['whoami'],
    configPaths: ['~/.wrangler'],
    envKeys: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    docs: 'https://developers.cloudflare.com/workers/wrangler/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'supabase', name: 'Supabase CLI', bin: 'supabase', category: 'deploy',
    install: 'npm install -g supabase',
    description: 'Supabase 官方 CLI：本地环境、迁移、函数。',
    authHint: 'supabase login',
    configPaths: ['~/.supabase'],
    envKeys: ['SUPABASE_ACCESS_TOKEN'],
    docs: 'https://supabase.com/docs/guides/cli',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'flyctl', name: 'Fly.io CLI', bin: 'flyctl', category: 'deploy',
    install: 'winget install --id Fly-io.flyctl',
    description: 'Fly.io 官方 CLI：部署、机器、卷。',
    authHint: 'flyctl auth login',
    authProbe: ['auth', 'whoami'],
    configPaths: ['~/.fly'],
    envKeys: ['FLY_API_TOKEN', 'FLY_ORG'],
    docs: 'https://fly.io/docs/flyctl/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'doctl', name: 'DigitalOcean CLI', bin: 'doctl', category: 'deploy',
    install: 'winget install --id DigitalOcean.Doctl',
    description: 'DigitalOcean 官方 CLI：Droplet、K8s、数据库。',
    authHint: 'doctl auth init',
    authProbe: ['account', 'get'],
    configPaths: ['~/.config/doctl'],
    envKeys: ['DIGITALOCEAN_ACCESS_TOKEN'],
    docs: 'https://docs.digitalocean.com/reference/doctl/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'docker', name: 'Docker CLI', bin: 'docker', category: 'devops',
    install: 'winget install --id Docker.DockerDesktop',
    description: '容器运行时与镜像管理；CI 与本地环境的基础。',
    authHint: 'docker login',
    configPaths: ['~/.docker/config.json'],
    envKeys: ['DOCKER_HOST', 'DOCKER_CONFIG'],
    docs: 'https://docs.docker.com/reference/cli/docker/',
    trust: '官方', versionArgs: ['--version'],
  }),
  Object.freeze({
    id: 'kubectl', name: 'kubectl', bin: 'kubectl', category: 'devops',
    install: 'winget install --id Kubernetes.kubectl',
    description: 'Kubernetes 官方 CLI；多集群靠 KUBECONFIG 切换。',
    authHint: '把 kubeconfig 放进 ~/.kube/config（或多文件 KUBECONFIG）',
    configPaths: ['~/.kube/config'],
    envKeys: ['KUBECONFIG'],
    docs: 'https://kubernetes.io/docs/reference/kubectl/',
    trust: '官方', versionArgs: ['version', '--client'],
  }),
  Object.freeze({
    id: 'terraform', name: 'Terraform', bin: 'terraform', category: 'devops',
    install: 'winget install --id Hashicorp.Terraform',
    description: '基础设施即代码；状态与 provider 凭据是关键风险点。',
    authHint: '按 provider 文档配置（AWS_*/ARM_*/GOOGLE_* 等）',
    configPaths: ['~/.terraformrc'],
    envKeys: ['TF_CLI_CONFIG_FILE'],
    docs: 'https://developer.hashicorp.com/terraform/cli',
    trust: '官方', versionArgs: ['version'],
  }),
  Object.freeze({
    id: 'pulumi', name: 'Pulumi', bin: 'pulumi', category: 'devops',
    install: 'winget install --id Pulumi.Pulumi',
    description: '用代码管理云资源（多语言）。',
    authHint: 'pulumi login',
    configPaths: ['~/.pulumi'],
    envKeys: ['PULUMI_ACCESS_TOKEN'],
    docs: 'https://www.pulumi.com/docs/cli/',
    trust: '官方', versionArgs: ['version'],
  }),
  Object.freeze({
    id: 'helm', name: 'Helm', bin: 'helm', category: 'devops',
    install: 'winget install --id Helm.Helm',
    description: 'Kubernetes 包管理。',
    authHint: '依赖 kubeconfig；仓库认证用 helm registry login',
    configPaths: ['~/.config/helm'],
    envKeys: ['HELM_REPOSITORY_CONFIG', 'HELM_REPOSITORY_CACHE'],
    docs: 'https://helm.sh/docs/helm/',
    trust: '官方', versionArgs: ['version', '--short'],
  }),
  Object.freeze({
    id: 'glab', name: 'GitLab CLI', bin: 'glab', category: 'vcs',
    install: 'winget install --id GLab.GLab',
    description: 'GitLab 官方 CLI：MR、Issue、CI。',
    authHint: 'glab auth login',
    authProbe: ['auth', 'status'],
    configPaths: ['~/.config/glab-cli/config.yml'],
    envKeys: ['GITLAB_TOKEN', 'GITLAB_HOST'],
    docs: 'https://gitlab.com/gitlab-org/cli',
    trust: '官方', versionArgs: ['--version'],
  }),
])

const CATEGORY_ORDER = Object.freeze(['collab', 'vcs', 'cloud', 'cloud-product', 'deploy', 'devops', 'storage', 'other'])
const CATEGORY_LABELS = Object.freeze({
  collab: '协作办公', vcs: '版本控制', cloud: '云平台 CLI',
  'cloud-product': '云产品 / Serverless CLI', deploy: '部署平台', devops: '基础设施', storage: '存储与同步', other: '其它',
})

/** 推荐 MCP 服务器目录（只给配置片段，不在插件里直接安装）。 */
const RAW_MCP_CATALOG = Object.freeze([
  Object.freeze({
    id: 'feishu-dsh-bundle',
    name: '飞书 MCP（DSH 插件）',
    kind: 'bundle',
    trust: '社区 · 适配 DSH',
    description: '把飞书开放平台包成 DSH 插件：Settings → 飞书 里填 App ID / App Secret，带连接状态与工具列表，不需要手写 MCP 行。',
    installTarget: 'dsh-feishu-mcp@0.1.3',
    installHint: 'plugin_manager action=install_bundle target="dsh-feishu-mcp@0.1.3"，然后在 Settings → 飞书 填 appId / appSecret。',
    envKeys: ['appId', 'appSecret', 'userAccessToken（可选）'],
    docs: 'https://github.com/zhengjy01/dsh-feishu-mcp',
    note: '点下方「一键创建飞书机器人」走飞书官方设备授权流：飞书页面直接「新建应用」，机器人能力、权限、事件都已预置，扫码确认后自动写入 dsh-feishu 配置。',
    snippet: '',
  }),
  Object.freeze({
    id: 'feishu-official-mcp',
    name: '飞书官方 MCP（lark-mcp）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: '飞书官方 OpenAPI MCP，stdio 启动；app id / secret 的具体参数或环境变量以官方 README 为准。',
    installTarget: '@larksuiteoapi/lark-mcp@0.5.1',
    installHint: 'npx -y @larksuiteoapi/lark-mcp（参数见官方 README）',
    envKeys: ['LARK_APP_ID', 'LARK_APP_SECRET'],
    docs: 'https://github.com/larksuite/lark-openapi-mcp',
    runner: { command: 'npx', args: ['-y', '@larksuiteoapi/lark-mcp', 'mcp', '-a', '${LARK_APP_ID}', '-s', '${LARK_APP_SECRET}'] },
    snippet: '',
  }),
  Object.freeze({
    id: 'baidu-netdisk-mcp',
    name: '百度网盘 MCP（netdisk-mcp-server）',
    kind: 'mcp-stdio',
    trust: '社区',
    description: '通过 MCP 上传本地文件到百度网盘；0.1.0 低成熟度，目前仅支持上传。',
    installTarget: 'netdisk-mcp-server',
    installHint: 'pip install netdisk-mcp-server（Python 3.12+）',
    envKeys: ['BAIDU_NETDISK_ACCESS_TOKEN'],
    docs: 'https://pypi.org/project/netdisk-mcp-server/',
    consoleUrl: 'https://pan.baidu.com/union/',
    consoleLabel: '百度网盘开放平台',
    authUrl: 'https://pan.baidu.com/union/doc/',
    authLabel: '开放平台文档',
    note: '需在百度网盘开放平台创建应用并获取 Access Token；当前 MCP 只支持上传，不做下载/列表。',
    snippet: [
      '- insert:',
      '    - id: mcp-baidu-netdisk',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: baidu-netdisk',
      '        transport: stdio',
      '        command: netdisk-mcp-server',
      '        env:',
      "          BAIDU_NETDISK_ACCESS_TOKEN: '<TOKEN>'",
    ].join('\n'),
  }),
  Object.freeze({
    id: 'flowerclaw-mcp',
    name: 'Flowerclaw MCP（自建供应链）',
    kind: 'mcp-stdio',
    trust: '自建',
    description: '通过本地代理连接 flowerclaw.meetfunbp.com/mcp；Key/账号/密码存在 Hub 凭据文件，不写进 patch。',
    installTarget: 'node bin/remote-mcp-proxy.js',
    installHint: '无需安装：Hub 自带 stdio→HTTP 代理，用 [生成补丁] 获取带绝对路径的 MCP 行。',
    envKeys: ['FLOWERCLAW_MCP_KEY', 'FLOWERCLAW_USERNAME', 'FLOWERCLAW_PASSWORD'],
    docs: 'https://flowerclaw.meetfunbp.com',
    consoleUrl: 'https://flowerclaw.meetfunbp.com',
    consoleLabel: 'Flowerclaw 管理后台',
    note: 'MCP 端点 /mcp 需要 X-MCP-Key；账号/密码只用于后台登录，不参与 MCP 鉴权。代理从 ~/.connector-hub/credentials.json 读取。',
    snippet: '',
  }),
  Object.freeze({
    id: 'wecom-mcp',
    name: '企业微信 MCP（社区 wecom-mcp）',
    kind: 'mcp-stdio',
    trust: '社区',
    description: '社区实现，主要能力是向企业微信发消息；凭据以 PROJECT README 为准。用前先看代码与维护状态。',
    installTarget: 'wecom-mcp@1.0.2',
    installHint: 'npx -y wecom-mcp（凭据以 README 为准）',
    envKeys: ['WECOM_CORP_ID', 'WECOM_AGENT_ID', 'WECOM_SECRET'],
    docs: 'https://github.com/code-tinker/wecom-mcp',
    note: '企业微信的「扫码一键创建机器人」目前只对服务商/云厂商开放（例如腾讯云后台的快捷配置），本地工具没有公开的同等设备流接口。这里的按钮只能打开管理后台，需手动建自建应用；授权真人身份用 wecom-cli auth init。',
    runner: { command: 'npx', args: ['-y', 'wecom-mcp'] },
    snippet: '',
  }),
])

/**
 * 快速跳转地址：创建应用 / 授权说明。全部是常量，不接受任何输入拼接。
 * 只放「创建应用」与「官方授权说明」两类页面；真正的 OAuth 授权由 CLI 自己拉起浏览器。
 */
const CLI_LINKS = Object.freeze({
  'lark-cli': Object.freeze({
    consoleUrl: 'https://open.feishu.cn/app',
    consoleLabel: '创建 / 管理飞书应用',
    authUrl: 'https://github.com/larksuite/cli#authentication',
    authLabel: '授权说明',
  }),
  'wecom-cli': Object.freeze({
    consoleUrl: 'https://work.weixin.qq.com/wework_admin/frame',
    consoleLabel: '企业微信管理后台',
    authUrl: 'https://developer.work.weixin.qq.com/document/path/90665',
    authLabel: '自建应用文档',
  }),
  gh: Object.freeze({
    consoleUrl: 'https://github.com/settings/tokens',
    consoleLabel: 'GitHub 令牌页',
    authUrl: 'https://cli.github.com/manual/gh_auth_login',
    authLabel: 'gh auth login 文档',
  }),
  git: Object.freeze({}),
})

const CLI_DEFAULTS = Object.freeze({ category: 'other', configPaths: [], envKeys: [], authProbe: null })

/**
 * reachable 探针：一次轻量只读调用（只判断能否连通，输出不返回）。
 * 只在「已登录」且显式 refresh 时才跑，避免每次轮询都打网络。
 */
const REACH_PROBES = Object.freeze({
  aws: ['s3', 'ls', '--max-items', '1'],
  az: ['group', 'list', '--top', '1', '-o', 'none'],
  gcloud: ['projects', 'list', '--limit=1', '--format=value(projectId)'],
  aliyun: ['ecs', 'DescribeRegions'],
  tccli: ['cvm', 'DescribeRegions'],
  vercel: ['projects', 'ls', '--limit', '1'],
  wrangler: ['whoami'],
  flyctl: ['apps', 'list', '--json'],
  doctl: ['compute', 'droplet', 'list', '--format', 'ID'],
  gh: ['api', 'user', '--jq', '.login'],
  glab: ['api', 'user'],
  docker: ['ps', '-q'],
  kubectl: ['version', '--request-timeout=3s'],
})

const CLI_EXTRA = Object.freeze({
  'lark-cli': { category: 'collab' },
  'wecom-cli': { category: 'collab' },
  gh: { category: 'vcs', authProbe: ['auth', 'status'] },
  git: { category: 'vcs' },
})

export const CLI_CATALOG = Object.freeze(RAW_CLI_CATALOG.concat(MORE_CLI).map(function (entry) {
  const merged = Object.assign({}, CLI_DEFAULTS, CLI_EXTRA[entry.id] || {}, entry, CLI_LINKS[entry.id] || {})
  merged.category = CATEGORY_ORDER.includes(merged.category) ? merged.category : 'other'
  merged.authProbe = Array.isArray(merged.authProbe) ? merged.authProbe : null
  merged.reachProbe = REACH_PROBES[merged.id] || null
  merged.configPaths = Array.isArray(merged.configPaths) ? merged.configPaths : []
  merged.envKeys = Array.isArray(merged.envKeys) ? merged.envKeys : []
  merged.envKeyLabels = Object.fromEntries(merged.envKeys.map(function (key) { return [key, labelEnv(key)] }))
  merged.name_zh = labelCliName(merged.id)
  return Object.freeze(merged)
}))

export { CATEGORY_ORDER, CATEGORY_LABELS }

const MCP_LINKS = Object.freeze({
  'feishu-dsh-bundle': Object.freeze({
    consoleUrl: 'https://open.feishu.cn/app',
    consoleLabel: '创建飞书应用',
    authUrl: 'https://github.com/zhengjy01/dsh-feishu-mcp',
    authLabel: '插件安装说明',
  }),
  'feishu-official-mcp': Object.freeze({
    consoleUrl: 'https://open.feishu.cn/app',
    consoleLabel: '创建飞书应用',
    authUrl: 'https://github.com/larksuite/lark-openapi-mcp',
    authLabel: '官方接入说明',
  }),
  'wecom-mcp': Object.freeze({
    consoleUrl: 'https://work.weixin.qq.com/wework_admin/frame',
    consoleLabel: '企业微信管理后台',
    authUrl: 'https://github.com/code-tinker/wecom-mcp',
    authLabel: '配置说明',
  }),
})

/**
 * 市场扫描后新增的 P0 候选（2026-11-04）：全部有官方或厂商 org 发布证据。
 * 命令/环境变量名凡未经官方文档确认的，一律在描述里注明「以官方文档为准」，不臆造。
 */
const MARKET_MCP_CATALOG = [
  Object.freeze({
    id: 'notion-mcp',
    name: 'Notion MCP（官方本地）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: 'Notion 官方 MCP server；用集成令牌访问页面与数据库，适合知识库/项目数据只读检索。',
    installTarget: '@notionhq/notion-mcp-server@2.6.1',
    installHint: 'npx -y @notionhq/notion-mcp-server（令牌名以官方 README 为准）',
    envKeys: ['NOTION_TOKEN'],
    docs: 'https://github.com/makenotion/notion-mcp-server',
    runner: { command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'] },
    snippet: '',
    consoleUrl: 'https://www.notion.so/my-integrations',
    consoleLabel: '创建 Notion 集成',
    authUrl: 'https://developers.notion.com/docs/create-a-notion-integration',
    authLabel: '集成创建文档',
  }),
  Object.freeze({
    id: 'linear-mcp',
    name: 'Linear MCP（官方托管）',
    kind: 'guide',
    trust: '官方',
    description: 'Linear 官方托管 MCP（含 /mcp/readonly 只读端点）；走 OAuth 授权，DSH 侧需要把授权后的 token 作为 header 传入。',
    installTarget: '',
    installHint: '托管端点 https://mcp.linear.app/mcp（只读：/mcp/readonly）；先按官方文档完成 OAuth 拿 token，再写成 streamable-http 行。',
    envKeys: ['LINEAR_ACCESS_TOKEN'],
    docs: 'https://linear.app/docs/mcp',
    snippet: '',
    consoleUrl: 'https://linear.app/settings/api',
    consoleLabel: 'Linear API 设置',
    authUrl: 'https://linear.app/docs/mcp',
    authLabel: 'MCP 授权文档',
  }),
  Object.freeze({
    id: 'firecrawl-mcp',
    name: 'Firecrawl MCP（官方）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: '网页抓取/爬取 MCP，补齐 hub 目前完全没有的 research 能力；单个 API key。',
    installTarget: 'firecrawl-mcp@3.36.1',
    installHint: 'npx -y firecrawl-mcp（环境变量名以官方 README 为准）',
    envKeys: ['FIRECRAWL_API_KEY'],
    docs: 'https://github.com/firecrawl/firecrawl-mcp-server',
    runner: { command: 'npx', args: ['-y', 'firecrawl-mcp'] },
    snippet: '',
    consoleUrl: 'https://www.firecrawl.dev/app/api-keys',
    consoleLabel: '获取 Firecrawl API key',
    authUrl: 'https://docs.firecrawl.dev/mcp-server',
    authLabel: 'MCP 接入文档',
  }),
  Object.freeze({
    id: 'yuque-mcp',
    name: '语雀 MCP（官方）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: '语雀官方 MCP（语雀 org 发布，★262）；单 Token、知识库只读友好，是国内知识库第一优先。',
    installTarget: 'yuque-mcp@1.0.0',
    installHint: 'npx -y yuque-mcp（Token 头字段以官方 README 为准）',
    envKeys: ['YUQUE_TOKEN'],
    docs: 'https://github.com/yuque/yuque-mcp-server',
    runner: { command: 'npx', args: ['-y', 'yuque-mcp'] },
    snippet: '',
    consoleUrl: 'https://www.yuque.com/settings/tokens',
    consoleLabel: '获取语雀 Token',
    authUrl: 'https://www.yuque.com/yuque/developer',
    authLabel: '语雀开放平台文档',
  }),
  Object.freeze({
    id: 'dingtalk-mcp',
    name: '钉钉 MCP（官方）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: '钉钉官方 MCP（open-dingtalk org 发布），覆盖 IM/审批/待办；需要企业自建应用 AppKey/AppSecret 并申请权限。',
    installTarget: 'dingtalk-mcp@1.1.21',
    installHint: 'npx -y dingtalk-mcp（AppKey/AppSecret 传法以官方文档为准）',
    envKeys: ['DINGTALK_APP_KEY', 'DINGTALK_APP_SECRET'],
    docs: 'https://github.com/open-dingtalk/dingtalk-mcp',
    snippet: '',
    consoleUrl: 'https://open.dingtalk.com/',
    consoleLabel: '钉钉开放平台',
    authUrl: 'https://open.dingtalk.com/document/ai-dev/dingtalk-server-api-mcp-overview',
    authLabel: '官方 MCP 文档',
  }),
  Object.freeze({
    id: 'mastergo-magic-mcp',
    name: 'MasterGo Magic MCP（官方）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: 'MasterGo 官方设计稿 MCP，只读读取设计稿信息；注意设计稿分享范围。',
    installTarget: '@mastergo/magic-mcp@0.2.13',
    installHint: 'npx -y @mastergo/magic-mcp（令牌与参数以官方 README 为准）',
    envKeys: ['MASTERGO_TOKEN'],
    docs: 'https://github.com/mastergo-design/mastergo-magic-mcp',
    snippet: '',
    consoleUrl: 'https://mastergo.com',
    consoleLabel: '打开 MasterGo',
    authUrl: 'https://github.com/mastergo-design/mastergo-magic-mcp',
    authLabel: '接入文档',
  }),
  Object.freeze({
    id: 'sentry-mcp',
    name: 'Sentry MCP（官方）',
    kind: 'mcp-stdio',
    trust: '官方',
    description: 'Sentry 官方 MCP（npm @sentry/mcp-server，bin sentry-mcp）；用 org/project read scope 做 issue 与事件排查。',
    installTarget: '@sentry/mcp-server@0.42.0',
    installHint: 'npx -y @sentry/mcp-server（令牌 scope 建议只读）',
    envKeys: ['SENTRY_ACCESS_TOKEN'],
    docs: 'https://github.com/getsentry/sentry-mcp',
    runner: { command: 'npx', args: ['-y', '@sentry/mcp-server'] },
    snippet: '',
    consoleUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
    consoleLabel: '创建 Sentry 令牌',
    authUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    authLabel: 'Sentry MCP 文档',
  }),
  Object.freeze({
    id: 'aliyun-ops-mcp',
    name: '阿里云 CloudOps MCP（官方）',
    kind: 'guide',
    trust: '官方',
    description: '阿里云官方运维 MCP（★137）；必须用只读 RAM 子账号的 AccessKey，禁主账号 AK。',
    installTarget: '',
    installHint: '见官方仓库 aliyun/alibaba-cloud-ops-mcp-server 的部署方式（Python/uvx 或容器）。',
    envKeys: ['ALIYUN_ACCESS_KEY_ID', 'ALIYUN_ACCESS_KEY_SECRET'],
    docs: 'https://github.com/aliyun/alibaba-cloud-ops-mcp-server',
    snippet: '',
    consoleUrl: 'https://ram.console.aliyun.com/manage/ak',
    consoleLabel: '创建 RAM 子账号 AK',
    authUrl: 'https://github.com/aliyun/alibaba-cloud-ops-mcp-server',
    authLabel: '部署说明',
  }),
]

/** 面板会打开的链接只允许这些主机（https + 白名单，单测兜底）。 */
export const LINK_ALLOWED_HOSTS = Object.freeze([
  'open.feishu.cn',
  'work.weixin.qq.com',
  'developer.work.weixin.qq.com',
  'github.com',
  'cli.github.com',
  'www.notion.so',
  'pan.baidu.com',
  'flowerclaw.meetfunbp.com',
  'developers.notion.com',
  'linear.app',
  'www.firecrawl.dev',
  'docs.firecrawl.dev',
  'www.yuque.com',
  'open.dingtalk.com',
  'mastergo.com',
  'sentry.io',
  'docs.sentry.io',
  'ram.console.aliyun.com',
])

export const MCP_CATALOG = Object.freeze(RAW_MCP_CATALOG.concat(MARKET_MCP_CATALOG).map(function (entry) {
  const merged = Object.assign({}, entry, MCP_LINKS[entry.id] || {})
  merged.envKeyLabels = Object.fromEntries((Array.isArray(merged.envKeys) ? merged.envKeys : []).map(function (key) {
    return [key, labelEnv(String(key).replace(/（.*$/, ''))]
  }))
  merged.name_zh = labelMcpName(merged.id)
  return Object.freeze(merged)
}))

const cache = new Map()

/** 默认执行器：execFile，禁用 shell，带超时，不继承敏感环境变量。 */
function defaultRunner(command, args, options = {}) {
  return new Promise(function (resolve) {
    const child = execFile(
      command,
      args,
      {
        timeout: options.timeoutMs ?? PROBE_TIMEOUT_MS,
        windowsHide: true,
        shell: false,
        maxBuffer: 256 * 1024,
        env: {
          PATH: process.env.PATH || '',
          PATHEXT: process.env.PATHEXT || '',
          SystemRoot: process.env.SystemRoot || '',
          COMSPEC: process.env.COMSPEC || '',
          HOME: process.env.HOME || process.env.USERPROFILE || '',
        },
      },
      function (error, stdout, stderr) {
        resolve({
          ok: error === null || error === undefined,
          code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          message: error ? String(error.message || error.code || '') : '',
        })
      },
    )
    child.on('error', function (error) {
      resolve({ ok: false, code: 1, stdout: '', stderr: '', message: String(error && error.message) })
    })
  })
}

/** 从 DSH profile 的 node_modules/.bin 里定位 CLI（补齐 npm 装入 profile 的 lark-cli/wecom-cli 等，不在全局 PATH）。 */
const BIN_EXTENSIONS = IS_WINDOWS ? ['.cmd', '.exe', '.bat'] : ['']

function profileBinDirs() {
  const dirs = []
  const home = process.env.DSH_HOME || process.env.HOME || process.env.USERPROFILE || homedir()
  if (home) {
    const profiles = join(home, '.dsh', 'profiles')
    try {
      for (const name of readdirSync(profiles)) dirs.push(join(profiles, name, 'node_modules', '.bin'))
    } catch { /* 无 profiles 目录 */ }
  }
  if (process.env.DSH_PROFILE_DIR) dirs.push(join(process.env.DSH_PROFILE_DIR, 'node_modules', '.bin'))
  return dirs
}

function locateInProfileBins(bin) {
  for (const dir of profileBinDirs()) {
    for (const ext of BIN_EXTENSIONS) {
      const candidate = join(dir, bin + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

/** 解析可执行文件位置（Windows 用 where.exe，其次回退 profile node_modules/.bin，其余用 which）。 */
async function locate(entry, runner) {
  const finder = IS_WINDOWS ? 'where.exe' : 'which'
  const result = await runner(finder, [entry.bin], { timeoutMs: PROBE_TIMEOUT_MS })
  if (result.ok) {
    const first = String(result.stdout || '').split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0]
    if (first !== undefined) return first
  }
  return locateInProfileBins(entry.bin)
}

/** 经定位到的可执行文件跑一条固定命令（.cmd/.bat 需要经 cmd.exe 解析）。 */
async function runWithPath(path, args, runner, timeoutMs) {
  const lower = path.toLowerCase()
  const needsShell = IS_WINDOWS && (lower.endsWith('.cmd') || lower.endsWith('.bat'))
  const command = needsShell ? (process.env.COMSPEC || 'cmd.exe') : path
  const commandArgs = needsShell ? ['/d', '/s', '/c', '"' + path + '"'].concat(args) : args
  return runner(command, commandArgs, { timeoutMs: timeoutMs || PROBE_TIMEOUT_MS })
}

/** 跑一次 `--version`。 */
async function readVersion(entry, path, runner) {
  const result = await runWithPath(path, entry.versionArgs || ['--version'], runner, PROBE_TIMEOUT_MS)
  const text = String(result.stdout || '').trim() === '' ? String(result.stderr || '') : String(result.stdout || '')
  const firstLine = text.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0] || ''
  return {
    ok: result.ok,
    version: redact(firstLine).slice(0, MAX_VERSION_CHARS),
  }
}

const AUTH_TIMEOUT_MS = 10_000
const NEEDS_LOGIN_PATTERN = /not logged in|not authenticated|no credentials|unable to locate credentials|please (log ?in|run .*configure)|run .*login|expired|unauthori[sz]ed|forbidden|缺少|未登录|请先登录/i

/**
 * 只读鉴权探针：跑目录里写死的命令，只看退出码，不返回 stdout（避免带出账号/敏感信息）。
 * 返回 authenticated / needs_login / unknown；永不抛错。
 */
export async function probeAuth(entry, path, runner) {
  const probe = Array.isArray(entry.authProbe) ? entry.authProbe : null
  const checked_at = new Date().toISOString()
  if (probe === null) return { status: 'unknown', checked_at: checked_at, elapsed_ms: 0, message: '该 CLI 没有只读鉴权探针' }
  const started = Date.now()
  try {
    const result = await runWithPath(path, probe, runner, AUTH_TIMEOUT_MS)
    const elapsed_ms = Date.now() - started
    if (result.ok) return { status: 'authenticated', checked_at: checked_at, elapsed_ms: elapsed_ms, message: '' }
    const text = (String(result.stderr || '') + ' ' + String(result.message || '')).trim()
    const firstLine = redact(text.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0] || '').slice(0, 120)
    return {
      status: 'needs_login',
      checked_at: checked_at,
      elapsed_ms: elapsed_ms,
      message: NEEDS_LOGIN_PATTERN.test(text) ? '未登录或凭据已过期' : (firstLine || '探针返回非 0 退出码'),
    }
  } catch (error) {
    return {
      status: 'unknown',
      checked_at: checked_at,
      elapsed_ms: Date.now() - started,
      message: redact(error && error.message ? error.message : '探针失败'),
    }
  }
}

const REACH_TIMEOUT_MS = 12_000

/**
 * 可达探针：一次轻量只读调用，判断「登录了但网络/权限通不通」。
 * 同样只看退出码，不返回输出；失败归一为 unreachable。
 */
export async function probeReach(entry, path, runner) {
  const probe = Array.isArray(entry.reachProbe) ? entry.reachProbe : null
  const checked_at = new Date().toISOString()
  if (probe === null) return { status: 'unknown', checked_at: checked_at, elapsed_ms: 0, message: '该 CLI 没有可达探针' }
  const started = Date.now()
  try {
    const result = await runWithPath(path, probe, runner, REACH_TIMEOUT_MS)
    const elapsed_ms = Date.now() - started
    if (result.ok) return { status: 'reachable', checked_at: checked_at, elapsed_ms: elapsed_ms, message: '' }
    const text = (String(result.stderr || '') + ' ' + String(result.message || '')).trim()
    const firstLine = redact(text.split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)[0] || '').slice(0, 120)
    return {
      status: 'unreachable',
      checked_at: checked_at,
      elapsed_ms: elapsed_ms,
      message: firstLine || '探针返回非 0 退出码（网络或权限问题）',
    }
  } catch (error) {
    return {
      status: 'unreachable',
      checked_at: checked_at,
      elapsed_ms: Date.now() - started,
      message: redact(error && error.message ? error.message : '探针失败'),
    }
  }
}

/** 由探测结果推导阶段：absent / installed / needs_login / authenticated / reachable。 */
export function cliPhase(detected) {
  if (detected === null || detected === undefined || detected.installed !== true) return 'absent'
  const auth = detected.auth || null
  if (auth !== null && auth.status === 'needs_login') return 'needs_login'
  if (auth !== null && auth.status === 'authenticated') {
    const reach = detected.reach || null
    if (reach !== null && reach.status === 'reachable') return 'reachable'
    return 'authenticated'
  }
  return 'installed'
}

/** 探测一个 CLI；永不抛错。 */
export async function probeCli(entry, runner, options = {}) {
  try {
    const path = await locate(entry, runner)
    if (path === null) return { installed: false, path: null, version: '', auth: null, reach: null, error: '' }
    const version = await readVersion(entry, path, runner)
    const auth = await probeAuth(entry, path, runner)
    const reach = options.withReach === true && auth.status === 'authenticated'
      ? await probeReach(entry, path, runner)
      : null
    return {
      installed: true,
      path: path,
      version: version.version,
      auth: auth,
      reach: reach,
      error: version.ok ? '' : '已找到可执行文件，但 --version 执行失败（可能是权限或包装脚本问题）',
    }
  } catch (error) {
    return { installed: false, path: null, version: '', auth: null, reach: null, error: redact(error && error.message ? error.message : '探测失败') }
  }
}

/**
 * 采集工具集：CLI 探测 + 推荐 MCP 目录。结果缓存 60 秒，`refresh` 强制重测。
 * @param {{ runner?: Function, refresh?: boolean, now?: () => number }} [options]
 */
export async function collectToolkit(options = {}) {
  const runner = typeof options.runner === 'function' ? options.runner : defaultRunner
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const refresh = options.refresh === true
  const withReach = options.withReach === true
  const current = now()

  const cli = []
  for (const entry of CLI_CATALOG) {
    let detected = refresh ? null : cache.get(entry.id)
    if (detected === null || detected === undefined || current - detected.at > CACHE_TTL_MS) {
      const result = await probeCli(entry, runner, { withReach: withReach })
      detected = { at: current, result }
      cache.set(entry.id, detected)
    }
    cli.push(Object.assign({}, entry, { detected: detected.result, phase: cliPhase(detected.result) }))
  }

  return {
    ok: true,
    cli,
    categories: CATEGORY_ORDER.map(function (id) { return { id: id, label: CATEGORY_LABELS[id] } }),
    mcp: MCP_CATALOG.map(function (entry) { return entry }),
    detected_at: new Date(current).toISOString(),
    with_reach: withReach,
    note: '安装/登录需要你执行；鉴权与可达探针只跑目录里写死的只读命令，只看退出码、不返回输出。',
  }
}

/** 清空探测缓存（测试用）。 */
export function clearToolkitCache() {
  cache.clear()
}

export default collectToolkit
