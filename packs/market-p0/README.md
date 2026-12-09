# connector-hub-mcp-pack（市场扫描 P0）

把 [MARKET-SCAN](../../../docs/connector-hub/MARKET-SCAN.md) 里 8 个 P0 候选中的 **7 个 MCP 入口**
一次性装进当前 profile 的 Loader，但**全部 disabled**：

- 不会启动 npx 子进程、不占启动时间、不产生连接错误；
- 面板「连接器 → MCP 服务器」里能看到它们，状态是「已集成 · 待启用」；
- 配好凭据后逐条启用即可用。

| 行 id | serverName | 形态 | 需要的凭据（环境变量） |
|---|---|---|---|
| `mcp-notion` | notion | stdio `@notionhq/notion-mcp-server` | `NOTION_TOKEN` |
| `mcp-firecrawl` | firecrawl | stdio `firecrawl-mcp` | `FIRECRAWL_API_KEY` |
| `mcp-yuque` | yuque | stdio `yuque-mcp` | `YUQUE_TOKEN` |
| `mcp-dingtalk` | dingtalk | stdio `dingtalk-mcp` | `DINGTALK_APP_KEY` / `DINGTALK_APP_SECRET` |
| `mcp-mastergo` | mastergo | stdio `@mastergo/magic-mcp` | `MASTERGO_TOKEN` |
| `mcp-sentry` | sentry | stdio `@sentry/mcp-server` | `SENTRY_ACCESS_TOKEN` |
| `mcp-linear` | linear | streamable-http `https://mcp.linear.app/mcp` | `LINEAR_ACCESS_TOKEN` |

> 阿里云 CloudOps MCP 是 Python/容器部署，没有一条可写死的 `npx` 命令，所以**没有**放进这个包；
> 需要时按官方仓库说明单独部署，再让 agent 加一条 `dsh-mcp-client` 行。

## 怎么启用某一条

1. 把凭据写进 DSH Host 进程的环境变量（推荐 `%DSH_HOME%\.env`，例如 `C:\Users\<你>\.dsh\.env`）：
   ```
   NOTION_TOKEN=ntn_xxx
   ```
2. 启用行（二选一）：
   - 让我执行 `plugin_manager action=set_plugin target=<行 id> enabled=true`；
   - 或把本文件里对应行的 `disabled: true` 改成 `false` 后重启。
3. 面板点「刷新」，MCP 行会变成「运行中」，工具以 `mcp__<serverName>__*` 出现。

## 安全说明

- 行里的 `!!js` 表达式只读 `process.env`，不写文件、不联网；没有任何硬编码令牌。
- 参数与环境变量名以各家官方 README 为准；本包只做占位，`|| ""` 保证未配置时启动也不会把空值当真实令牌。
- 停用状态下不执行 `npx`，因此本包不会下载或运行任何第三方代码，直到你主动启用某一行。
