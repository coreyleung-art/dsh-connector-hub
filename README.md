# Connector Hub 连接器中枢（`dsh-connector-hub`）

把 **GitHub / Gitee / Tailscale / Dropbox / 百度网盘** 五个账号聚合到一个入口：安装后模型可以直接调用一组
`connector_*` 工具，查询仓库、Issues、设备与文件；同一份 provider 实现也提供 stdio MCP server，
任何 MCP 客户端都能连上同一个聚合器。

- 零第三方依赖：只用 Node 内置模块与全局 `fetch`，无 postinstall、无监听端口。
- 凭据只从环境变量或本机凭据文件读取，只在内存里使用，**不写日志、不进工具返回值、不写工作区**。
- 未配置 token 时不是错误：`connector_status` 会逐家返回 `configured: false` 和可读的中文提示，
  模型据此引导用户去配置。

## 当前版本 6.45.0（功能地图）

| 面板 tab | 能力 |
|---|---|
| 连接器 | MCP 服务器（连接测试 / 启停 / 工具列表）、推荐 MCP 目录（**生成 env-runner 补丁 + 让 agent 应用**，含百度网盘、Flowerclaw 自建 MCP）、**5 个 SaaS 账号**、**32 条 CLI**、飞书三步闭环 |
| 专家 / 技能 | **内置 23 + 社区 133（MIT / Apache-2.0）**专家 Prompt；技能 tab 含**夸克官方 Skill**（复制安装命令 / 让 agent 安装）与 SKILL.md 列表 |
| 通道 | 飞书/企业微信/钉钉/Slack/Telegram/Discord 的统一就绪度、只读验证、**固定测试消息**（目标 + 冷却 + 审计）、事件收件箱（飞书 webhook / Telegram 长轮询） |
| 环境变量 | 凭据档案（profiles/refs/轮换/写路径）、只读发现（14 家厂商）、只读命令执行（注入 + 脱敏 + 审计） |
| 云厂商 | AWS/Azure/GCP/阿里云/腾讯云/GitHub 的**闭环链路**：未安装 → **[安装]** → **[登录]** → 验证身份 → 配置档案 → 就绪（安装/登录走白名单后台任务） |
| 产品 | 7 家厂商 / 20 个产品的「CLI + 控制台 + 只读资源查询」树形视图 |
| 依赖 | 环境依赖库：node/pnpm/python/pip/git/winget/docker/uv/rg/jq 的版本、路径、缺失/受管状态；**[安装]/[升级]**（白名单+进度+审计）与 **[验证]/[验证全部]**（smoke） |
| 运维 | **版本管理**（Hub/DSH/Node/pnpm/Python/依赖汇总）与 **运行日志**（审计/操作/通道三源合并、来源/状态筛选、搜索、复制、审计轮转） |
| 办公管理 | **开源智能表引擎目录** + **智能表逻辑设计器** + **自研原生智能表**（本地 0600、CRUD、CSV 映射/导出、服务端查询分页、筛选/排序、单选/多选/反向关联、聚合、备份/恢复、安全公式、网格/看板/日历）；工具 `connector_office_catalog` / `_schema` / `_tables` / `_records` + Skill `office-smart-tables` |
| 自定义凭据 | 环境变量 tab：Flowerclaw Key / 账号 / 密码（0600、值不回显）；**env 文件**供 runner 注入；**凭证领用租约**（agent / 用途 / 过期 / 撤销）与 **DSH 工具** `connector_credential_lease` / `_return` |
| 凭据弹窗 | `shell.overlay` 全局弹窗；GitHub **PAT / OAuth Device Flow**，**ephemeral 每次调用重新输入**，内存 Broker 等待提交，不落盘 |

安全与审查结论见 [REVIEW.md](../docs/connector-hub/REVIEW.md)，规划见 [ROADMAP.md](../docs/connector-hub/ROADMAP.md)。

## 安装

本包是 DSH bundle（`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`），用插件管理器安装：

```text
plugin_manager  action=install_bundle  target=<绝对路径>/connector-hub
```

安装结果以返回 JSON 里的 `application: "applied"` 为准。安装后 `connector_status` 等工具会出现在
模型可调用的工具列表中；不需要重启 Harness（新安装的 bundle 可经 HMR 生效）。

本仓库里的安装目标是：

```text
C:\Users\YOUR_USERNAME\Documents\deepseek-harness\default-workspace\connector-hub
```

## 界面入口（Web 控制面板）

安装后左侧栏会多一个 **「连接器中枢」** 图标（在「学习中心」下面），点开就是主列面板：

- 四张状态卡：GitHub / Gitee / Tailscale / Dropbox，各自的 `已配置` / `匿名只读` / `未配置` 徽标、
  中文指引、工具数、申请令牌链接、每个密钥是否存在的 ✓/✗；
- **每张卡片里可以直接粘贴令牌并点「保存」**（或「清除」）：保存后立即生效，不用重启、不用手改文件；
  输入框是 password 类型，保存后不回显，状态里只显示「已存在 ✓」；
- **「打开授权页」按钮 + 全局快捷键**：直接跳到各家发放令牌的页面——
  `Alt+1` GitHub、`Alt+2` Gitee、`Alt+3` Tailscale、`Alt+4` Dropbox
  （全应用生效；输入框聚焦时不触发；弹窗被拦截时自动改为复制链接）；
- 「刷新状态」：只读本地状态接口，不联网；
- 「测试 GitHub 连接」：真实做一次匿名公共读，显示耗时、样例仓库与剩余配额；
- 「复制路径 / 复制凭据模板」：需要手写文件时用；
- 面板下方固定显示「怎么填凭据」三步说明。

两个入口指向同一块面板：

1. **左侧栏底部图标「连接器中枢」**（学习中心之后）→ 主列面板；
2. **插件页 → Connector Hub 连接器中枢 → 详情页配置区**（`plugins.bundle.config` 槽位）。

数据与写入都走本插件自己的两个路由：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/connector-hub/status`（可选 `?probe=github`） | 只读状态，不返回任何密钥值 |
| POST | `/connector-hub/credentials` | 写凭据文件（仅同源 JSON，见下节安全约束） |

> 面板的「保存」走一个同源 JSON 写入接口：只接受 5 个固定密钥名、值永不回显、文件以 0600 原子写入，
> 并拒绝 Origin 不匹配、`Sec-Fetch-Site` 非 same-origin、或 content-type 非 JSON 的请求
> （浏览器跨站 POST 会被这三道之一挡住）。读取只走上面的只读状态接口。
>
> ⚠️ **首次加上客户端半边后必须重启一次 DSH。** 已装插件的客户端模块元数据按 Loader specifier
> 缓存在 Host 内存里「直到重启」，刷新页面不会重新扫描（实测：`/plugins/dsh-connector-hub/client.js`
> 返回 404，浏览器侧 `main` / `sidebar.panellist` 里也没有本插件）。重启后左侧栏底部出现
> 「连接器中枢」图标；之后改 `client.js` 才走 HMR 热更新。

## 配置凭据

优先级：**环境变量 > 凭据文件**。

1. 环境变量（进程内最直接）：

   | 变量 | 说明 |
   |---|---|
   | `GITHUB_TOKEN` | GitHub PAT；缺省时 GitHub 走匿名只读公共 API（限速较低） |
   | `GITEE_TOKEN` | Gitee 私人令牌 |
   | `TAILSCALE_API_KEY` | Tailscale API key |
   | `TAILSCALE_TAILNET` | Tailnet 名称，例如 `example.com` |
   | `DROPBOX_ACCESS_TOKEN` | Dropbox access token |

2. 凭据文件（默认路径，可用下面任一种方式覆盖）：

   ```text
   ~/.connector-hub/credentials.json          # 默认
   %USERPROFILE%\.connector-hub\credentials.json   # Windows 同一位置
   CONNECTOR_HUB_CONFIG=<绝对路径>             # 环境变量覆盖
   ```

   文件形状：

   ```json
   {
     "GITHUB_TOKEN": "...",
     "GITEE_TOKEN": "...",
     "TAILSCALE_API_KEY": "...",
     "TAILSCALE_TAILNET": "example.com",
     "DROPBOX_ACCESS_TOKEN": "..."
   }
   ```

3. 在插件行里覆盖（profiled entry 的 `config.credentialsFile`，必须是绝对路径）：

   ```yaml
   - id: connector-hub
     name: 'dsh-connector-hub'
     config:
       credentialsFile: 'C:/Users/you/.secrets/connector-hub.json'
   ```

   `config.credentialsFile: null`（默认）表示使用默认路径或 `CONNECTOR_HUB_CONFIG`。
   文件读不到视为「未配置」，不会报错。

### 文件权限

凭据文件按明文保存，请自行收紧权限：

- macOS / Linux：`chmod 600 ~/.connector-hub/credentials.json`
- Windows：放在 `%USERPROFILE%` 下并确认只有本人可读（NTFS 私有目录），
  不要放进会被同步/共享的目录。

**不要把凭据写进工作区文件、插件包、日志或测试快照。** 本插件只读凭据文件本身。

## 工具清单

工具命名规则：`connector_<provider>_<tool>`，只含 `[a-z0-9_]`。

| provider | 工具（V1 只读 + 少量显式写） |
|---|---|
| github | `connector_github_whoami`、`connector_github_list_repos`、`connector_github_get_repo`、`connector_github_list_issues`（可选 `search_code`） |
| gitee | `connector_gitee_whoami`、`connector_gitee_list_repos`、`connector_gitee_get_repo`、`connector_gitee_list_issues` |
| tailscale | `connector_tailscale_status`、`connector_tailscale_list_devices`、`connector_tailscale_get_device` |
| dropbox | `connector_dropbox_whoami`、`connector_dropbox_list_folder`、`connector_dropbox_search`、`connector_dropbox_get_metadata` |
| 聚合 | `connector_status`：四家配置/可达状态 + 已注册工具清单 |

未配置时工具不会凭空返回数据，而是返回 `configured: false` 的可读说明；网络/权限错误会归一成
`{ ok: false, error: "..." }` 形态的可读结果，而不是让模型看到裸异常。错误信息会脱敏
（形如 `ghp_`、`glpat-`、`sl.` 的串被替换）。

## 安全基线

- 无第三方依赖、无 `postinstall`、**不新开监听端口**：只在 Harness 自带的本地 Web 服务上注册
  一个前缀下的两个路由 —— `GET /connector-hub/status`（只读、不返回 secret、不写文件；
  `?probe=github` 固定做一次 octocat 匿名公共读，参数不能指定主机或凭据）与
  `POST /connector-hub/credentials`（只允许 5 个固定密钥名；要求同源 JSON，校验 Origin 与
  `Sec-Fetch-Site`；8 KiB 上限；拒绝控制字符；0600 原子写入；响应永不回显值）。
- 只访问四家 provider 的官方域名：`api.github.com`、`gitee.com/api/v5`、
  `api.tailscale.com`、`api.dropboxapi.com`；主机名来自代码内常量表，
  **不由工具参数拼接**。
- 只读取凭据文件本身，不读取工作区外任意文件。
- 写操作（若开启）必须显式传 `confirm: true` 且在工具 description 中声明副作用。
- 不打印、不返回任何 secret；日志与错误信息做脱敏。

## 同一份实现的 MCP stdio server

`bin/connector-hub-mcp.js` 是独立入口，任何 MCP 客户端都能连；它和 DSH Host 版共用 `lib/providers`，
不是第二套逻辑。

```text
node bin/connector-hub-mcp.js
```

传输为 NDJSON JSON-RPC 2.0（每行一个对象）。支持 `initialize`、`notifications/initialized`、
`tools/list`、`tools/call`、`ping`；未知方法返回 `-32601`。工具名与 DSH 侧完全一致
（`connector_*`），stdout 只输出协议数据，诊断日志走 stderr。

### 诊断 CLI（`bin/connector-hub-mcp.js`）

本机 PATH 里没有 `node`，请用绝对路径的可执行文件（下文的 `NODE` 均指它）：

```text
C:\Users\YOUR_USERNAME\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe
```

```text
NODE bin/connector-hub-mcp.js --check       # 只输出凭据配置状态：布尔值 + 文件路径，不含任何 secret 值
NODE bin/connector-hub-mcp.js --init        # 打印凭据模板与 PowerShell 示例（只打印，不写文件）
NODE bin/connector-hub-mcp.js --selftest    # 输出自检 JSON（工具数/状态，不联网）
NODE bin/connector-hub-mcp.js --help        # 用法
```

### 外部 MCP 客户端接入（Claude Desktop / Cursor 通用）

在客户端的 `mcpServers` 配置里加一项（`env` 可选；不配也能用匿名 GitHub 只读）：

```json
{
  "mcpServers": {
    "connector": {
      "command": "C:\\Users\\YOUR_USERNAME\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\node\\bin\\node.exe",
      "args": ["C:\\Users\\YOUR_USERNAME\\Documents\\deepseek-harness\\default-workspace\\connector-hub\\bin\\connector-hub-mcp.js"],
      "env": {
        "GITHUB_TOKEN": "<你的 token，可选>"
      }
    }
  }
}
```

### 在 DSH 里用 `@deepseek-ai/dsh-mcp-client` 挂这一行

如果不装本插件的 Host 版，也可以用 DSH 自带 MCP client 把它接进来（一行 patch）：

```yaml
- insert:
    - id: connector-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: connector
        transport: stdio
        command: 'C:/Users/YOUR_USERNAME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe'
        args:
          - 'C:/Users/YOUR_USERNAME/Documents/deepseek-harness/default-workspace/connector-hub/bin/connector-hub-mcp.js'
```

> 注意：**Host 插件版与 MCP 行二选一。** 已装本插件（`connector_*` 直接进工具列表）就不要再挂
> 这个 MCP 行，否则同一批能力会出现两套工具（`connector_*` 与 `mcp__connector__connector_*`），
> 造成重复与提示词膨胀。


## 三库中枢（V2.0）

面板从一个「连接器状态页」升级成三个 tab 的中枢（对标 WorkBuddy 的「专家 / 技能 / 连接器」三区，
见 [对比报告](../docs/connector-hub/comparison-workbuddy-coze.md)）：

| Tab | 数据来源（只读） | 卡片字段 | 不做什么 |
|---|---|---|---|
| **连接器** | `GET /connector-hub/status` + `GET /connector-hub/mcp` | SaaS：状态徽标/说明/密钥行/授权页；MCP：协议、目标 host、fiberPhase、是否含凭据 | 不在面板里新增/删除 MCP 行（要写 profile + 审批，交给 agent） |
| **专家** | `GET /connector-hub/experts`（`agentPresets`） | 名称/id、描述、默认标记、激活异常、组合行数 | 不切换会话预设（有 agent 上下文才能切，面板里只展示/复制 id） |
| **技能** | `GET /connector-hub/skills`（`skills.list`） | name、description、whenToUse、来源（内置/项目/用户）、是否模型可调用、路径 | 不做安装/卸载（技能是目录文件，用文件系统管理） |

配套：

- 每个 tab 有搜索框（专家按名称/描述/id，技能按名称/描述/何时使用/来源）；
- 空状态给「下一步」而不是空白：MCP 空 → 复制新增提示词；专家空 → 复制新建预设提示词；技能空 → 说明放目录即可；
- 顶部「刷新」一次拉四个接口，「测试连接」只探 GitHub 匿名公共读；
- 安全边界不变：三个新接口只读、不返回任何凭据值；MCP 行只回 host/命令名，`env`/`headers` 的值绝不出 Host。

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/connector-hub/status` | 五个 SaaS provider 状态（含百度网盘；`?probe=github` 真探活） |
| GET | `/connector-hub/experts` | Agent 预设名册 |
| GET | `/connector-hub/skills` | 已注册技能摘要 |
| GET | `/connector-hub/mcp` | Loader 里的 `dsh-mcp-client` 行 |
| POST | `/connector-hub/credentials` | 写凭据文件（同源 JSON，已有约束） |

### 市场扫描后的 P0 推荐（V2.3，2026-11-04）

完整调研见 [MARKET-SCAN](../docs/connector-hub/MARKET-SCAN.md)（国内 23 + 国际 25 + 开发者 25 个候选）。
面板「推荐 MCP 服务器」已按 P0 扩容到 **11 条**，新增 8 条都带「创建应用 / 授权」一键跳转：

| 候选 | 形态 | 需要你做的事 |
|---|---|---|
| Notion | 官方本地 MCP `@notionhq/notion-mcp-server` | 建集成拿 token |
| Linear | 官方托管 MCP（`/mcp/readonly` 只读端点） | OAuth 授权拿 token |
| Firecrawl | 官方 `firecrawl-mcp` | 注册拿 API key |
| 语雀 | 官方 `yuque-mcp` | 建 Token |
| 钉钉 | 官方 `dingtalk-mcp` | 建企业自建应用 AppKey/Secret |
| MasterGo | 官方 `@mastergo/magic-mcp` | 拿 Magic MCP 令牌 |
| Sentry | 官方 `@sentry/mcp-server` | 建只读 scope 令牌 |
| 阿里云 | 官方 CloudOps MCP | 建**只读 RAM 子账号** AK |

链接白名单同步扩到 16 个官方主机（`lib/toolkit.js` 的 `LINK_ALLOWED_HOSTS`，单测兜底）。

### 已集成：7 条 MCP 行（V2.4，默认停用待配置）

`packs/market-p0/` 是一个独立的配置包（`@local/connector-hub-mcp-pack@0.1.0`，已安装），
把 7 个 P0 候选作为 **disabled 的 `dsh-mcp-client` 行**装进 Loader：

| 行 id | serverName | 形态 | 需要的环境变量 |
|---|---|---|---|
| `mcp-notion` | notion | stdio `@notionhq/notion-mcp-server` | `NOTION_TOKEN` |
| `mcp-firecrawl` | firecrawl | stdio `firecrawl-mcp` | `FIRECRAWL_API_KEY` |
| `mcp-yuque` | yuque | stdio `yuque-mcp` | `YUQUE_TOKEN` |
| `mcp-dingtalk` | dingtalk | stdio `dingtalk-mcp` | `DINGTALK_APP_KEY` / `DINGTALK_APP_SECRET` |
| `mcp-mastergo` | mastergo | stdio `@mastergo/magic-mcp` | `MASTERGO_TOKEN` |
| `mcp-sentry` | sentry | stdio `@sentry/mcp-server` | `SENTRY_ACCESS_TOKEN` |
| `mcp-linear` | linear | streamable-http `mcp.linear.app` | `LINEAR_ACCESS_TOKEN` |

- **停用状态零成本**：不启动 npx、不下载第三方代码、不产生连接错误；面板里显示「已集成 · 待启用」。
- 阿里云 CloudOps MCP 是 Python/容器部署，没有可写死的 `npx` 命令，所以只给目录条目、不进这个包。
- 启用步骤（备齐凭据后）：把变量写进 `%DSH_HOME%\.env` → 让我执行
  `plugin_manager action=set_plugin target=<行 id> enabled=true`（或把 patch 里对应 `disabled` 改成 `false` 后重启）。

### 飞书一键创建机器人（V2.5）

和其他 AI 工具的体验对齐：不再把人丢到「应用管理」首页，而是**直接拉起飞书的创建/选择页**。

- 原理：飞书官方 `lark.registerApp()` 走的 **OAuth 2.0 Device Authorization Grant（RFC 8628）**：
  `POST https://accounts.feishu.cn/oauth/v1/app/registration`（`action=begin`）拿设备码与落地页；
  落地页加 `createOnly=true`（只允许新建，避免误选已有应用）、`addons`（gzip+base64url 的权限/事件/回调清单）、
  `name/desc`（应用预设）→ 用户扫码确认 → `action=poll` 拿 `client_id/client_secret`。
- 我们**零依赖**自己实现了同一套协议（`lib/feishu-onboard.js`），不引入 node-sdk。
- 预置清单：机器人能力 + 18 个应用身份权限（IM 收发、群管理、文档评论、通讯录基础、云盘元数据…）
  + 3 个事件（收消息、机器人进群/被移出）+ 卡片回调；用户身份只申请 `offline_access`。
- 成功后 **App ID/Secret 直接写进 `~/.dsh/dsh-feishu.json`（0600，原子写）**，响应里不回显 secret；
  面板显示 App ID 与「已写入配置」。
- 入口：连接器 tab →「飞书 MCP（DSH 插件）」卡片 →「一键创建飞书机器人（扫码）」。
  链接 1 小时内有效，可复制到手机飞书打开；轮询状态会显示「等待扫码确认」。
- 接口：`POST /connector-hub/feishu/create`（发起）、`POST /connector-hub/feishu/create/poll`（轮询），
  两者都走同源 JSON 校验；设备码只在内存里来回传，不落盘。

> **企业微信说明**：企业微信的「扫码一键创建智能机器人」目前只对**服务商/云厂商**开放
> （例如腾讯云后台的「快捷配置 → 前往授权」），本地工具没有公开的同等设备流接口。
> 因此企微卡片只保留「管理后台」跳转 + `wecom-cli auth init` 扫码授权，并在卡片上写明原因，不假装能一键创建。

### 状态机 V5（2026-11-04）

接入流程不再是「按钮 → 跳页面 → 回来手点刷新」，而是持久状态机：

- 阶段：`idle → creating → created → awaiting_redirect → authorizing → authorized → connected`（旁支 `expired / error`）；
- 状态落盘 `~/.connector-hub/state.json`（0600），关掉面板/重启后从当前阶段继续；
- Host 每 5 秒对账：等待超时、用户手动贴 token、token 过期，都会自动推进或转错误；
- 面板用 **SSE** 订阅 `GET /connector-hub/events`（8 秒轮询兜底），不再需要手动刷新；
- 每个阶段只给「当前可做的下一步 + 为什么会停在这」；
- 客户端可用事件只有 `redirect.acknowledged` / `reset`，其余迁移都由 Host 依据真实结果写入。

### 视觉 V4：装了设计技能后的重做（2026-11-04）

按安装到 `~/.agents/skills` 的三个设计技能执行：
[`bento-grid`](https://github.com/zhaiyateng/dsh-design-skills)（便当盒网格）、
[`dark-saas`](https://github.com/zhaiyateng/dsh-design-skills)（Linear 式表面分层）、
[`unslop`](https://github.com/heydamir/unslop)（去 AI 味：一条审计清单 + 方向五问 + 截图对比）。

- **豆腐块**：顶部改成一个宽「连接状态」块 + 三个指标块（待启用 / CLI 就绪 / 专家·技能），
  区块 14px 圆角、8px 间距、严格对齐；状态块用品牌色 12% 软底、告警块用警告色软底，其余保持中性。
- **色彩分层**：canvas → panel（区块）→ row（行/卡）→ hover（品牌 7% 软底）；层级靠表面与 hairline，
  不用投影；状态色只以小圆点 + 10–16% 软底出现。
- **降噪**：去掉每张 MCP 卡上重复的「官方」徽标（官方是默认，社区才标）；长说明只保留 title；
  MCP 列表补了列头（服务/协议/状态/目标），行首 6px 状态灯。
- **交互**：行 hover 变色 + 120ms 过渡；图标按钮统一 16px 线性图标（复制/打开/配置/眼睛）；
  数字全部等宽（tabular-nums）；去掉了 emoji。
- **验收方式**：SSR 出静态页 → 无头 Edge 截图 → 看图迭代（`tools/preview.mjs` + Edge `--headless`），
  亮/暗两套 token 都截图核对。产物在 `tools/preview/hub-light.png` / `hub-dark.png`。

### 视觉 V3：结构化优先（2026-11-04）

面板整体重做，规则写进 [UX-SKILL.md](../docs/connector-hub/UX-SKILL.md) 第三节五：

- 顶部 **4 个统计块**（连接器 / SaaS 已连接 / 专家 / 技能），先给数字再给细节；
- MCP / 专家 / 技能改成**行式列表**（固定网格列对齐），不再一项一张大卡；
- 每项最多 **1 行** 说明，长文进 `title` 或「说明▼ / 详情」折叠；
- 密钥输入、安全声明、诊断信息全部默认收起，点「配置」才展开；
- 操作**图标化**（复制/打开/配置 26px 图标按钮），一行至多 1 个文字主行动；
- 分区标题带计数（`MCP 服务器 7` / `SaaS 账号 4`），首屏文字预算 ≤80 汉字。

## 范围说明（V1.5）

- **Host 工具已完整交付**：`connector_*` 工具注册进 DSH 工具列表，可直接调用。
- **Web 可操作面板已交付**（V1.6）：左侧栏入口 + 插件详情页配置区 + 两个路由，**令牌可直接在面板里填**。
- **交互按 [UX-SKILL.md](../docs/connector-hub/UX-SKILL.md) 重做**（V1.4）：骨架/错误重试/空状态引导、
  唯一主行动、清除二次确认、toast、焦点环与 aria。
- **仍未做**：写操作工具（建 issue / 上传文件）、Dropbox refresh token 自动续期、OAuth 授权流程。
- 卸载：在插件管理器移除 `dsh-connector-hub` bundle 即可，`index.js` 用 `ctx.effect`
  注册每个工具与路由，卸载/重载时会自动反注册，不残留。

### 通用工具：飞书 / 企业微信 CLI 与推荐 MCP（V2.1）

「连接器」tab 里新增两块：

| 区块 | 内容 | 动作 |
|---|---|---|
| **通用命令行工具** | 飞书官方 `lark-cli`（`@larksuite/cli`）、企业微信官方 `wecom-cli`（`@wecom/cli`）、`gh`、`git`：是否已安装、`--version`、可执行文件路径 | 复制安装命令 / 复制鉴权提示 / 复制配套 Skill 安装命令 / 重新探测 |
| **推荐 MCP 服务器** | 飞书（DSH 插件 `dsh-feishu-mcp`、官方 `@larksuiteoapi/lark-mcp`）、企业微信（社区 `wecom-mcp`） | 复制安装步骤 / 复制 `dsh-mcp-client` 配置片段 |

**探测的安全边界**：只做「定位可执行文件 + 跑一次 `--version`」，命令与参数全部来自 [lib/toolkit.js](lib/toolkit.js) 的常量目录，
**不接受任何外部输入**；5 秒超时、256 KiB 输出上限、环境变量只保留 PATH/PATHEXT/SystemRoot/COMSPEC/HOME，输出做 token 脱敏。
安装与登录都要你执行（或让 agent 代跑并走审批），面板不会替你装任何东西。

对应接口与模型工具：

| 方法 | 路径 / 工具 | 作用 |
|---|---|---|
| GET | `/connector-hub/toolkit?refresh=1` | CLI 探测结果 + 推荐 MCP 目录（60 秒缓存） |
| 工具 | `connector_toolkit` | 同上，给模型判断「该走 CLI 还是 MCP」 |

### 本机已接入的通用工具（2026-11-04 实测）

| 工具 | 版本 / 状态 | 面板上的入口 |
|---|---|---|
| 飞书官方 CLI `lark-cli` | **1.0.98 已安装**（`@larksuite/cli`） | 「创建 / 管理飞书应用 ↗」→ `open.feishu.cn/app`；「授权说明 ↗」 |
| 企业微信官方 CLI `wecom-cli` | **1.3.4 已安装**（`@wecom/cli`） | 「企业微信管理后台 ↗」→ `work.weixin.qq.com/wework_admin/frame`；「自建应用文档 ↗」 |
| 飞书/企微 Skill | **44 个已装入 `~/.agents/skills`**（27 个 `lark-*` + 17 个 `wecomcli-*`，共 719 个文件） | 「技能」tab；技能库接口实测 55 条（10 内置 + 45 目录） |
| 飞书 MCP 插件 `dsh-feishu-mcp` | **0.1.3 已安装**（`feishu_status` / `feishu_config` / `feishu_oauth_*` 工具已可用） | 推荐 MCP 卡片「创建飞书应用 ↗」+「插件安装说明 ↗」 |
| GitHub CLI / Git | 已安装（gh 2.103.3 / git 2.56.0） | 「GitHub 令牌页 ↗」/「gh auth login 文档 ↗」 |

> Skill 安装说明：本机 `git clone github.com` 被网络阻断，所以 `npx skills add` 失败；改为经
> `codeload.github.com` 下载 tarball 再解开到 `~/.agents/skills`（只读拷贝，未执行仓库脚本）。
> 这些 Skill 是**可执行 prompt**，启用前建议先读一遍对应 `SKILL.md`。

## 验证

```powershell
$NODE = "C:\Users\YOUR_USERNAME\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
cd connector-hub
& $NODE --test --test-isolation=none test\config.test.js test\registry.test.js test\providers.test.js test\mcp.test.js test\credentials-route.test.js test\hub-collectors.test.js test\toolkit.test.js
$env:DSH_RENDER_DEPS = "$PWD\tools\preview-deps"
& $NODE tools\render-check.mjs   # 真实 React SSR 渲染 22 个界面 + 槽位/快捷键断言
```

## 目录

```text
connector-hub/
  package.json         # bundle 清单（dsh.bundle.patch + dsh.client）
  index.js             # Host 半边：注册 connector_* 工具 + 两个 Web 路由
  client.js            # Client 半边：左侧栏入口 + 主面板 + 插件详情页配置区 + Alt+1..4
  cordis.patch.yml     # 插入 id: connector-hub 的插件行
  locale/en.json       # 插件管理器的英文标题/描述
  locale/zh.json       # 中文标题/描述
  icon.svg             # 原创连接器图标
  lib/                 # 纯 Node ESM：providers（连接器）+ hub.js（专家/技能/MCP）+ toolkit.js（CLI/MCP 目录）
  bin/connector-hub-mcp.js  # stdio MCP server
  tools/render-check.mjs    # 离屏渲染检查（SSR，无浏览器）
  tools/preview-deps/       # 仅渲染检查用的 react/react-dom，不随包发布
  test/                # node --test（三库采集器 + 工具集探测）
```
