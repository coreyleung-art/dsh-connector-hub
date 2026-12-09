# 智能表引擎对比（2026-11）

| 引擎 | 许可证 | 部署 | API | MCP | 公式/关联 | 备注 |
|---|---|---|---|---|---|---|
| APITable | AGPL-3.0 | Docker Compose | REST | 无官方 | 强 | 飞书多维表格开源替代；二开/分发遵守 AGPL |
| Grist | Apache-2.0 | Docker / Node | REST + Webhooks | 官方 MCP | 公式/Python 最强 | 最宽松许可 |
| Teable | AGPL-3.0 core（仓库 LICENSE 自定义） | Docker + Postgres | REST | 社区 `teable-mcp` | 强 | 商用前核对 LICENSE |
| Baserow | MIT core + 商业附加 | Docker + Postgres | REST | 社区 MCP | 强 | 企业功能/托管为商业许可 |
| NocoDB | Sustainable Use（源可用） | Docker + 现有 SQL | REST | 社区 MCP | 中 | 非 OSI；对外提供服务需核对 |

## 选择建议

- 要“像飞书多维表格”的开源替代：APITable；
- 要复杂计算/数据清洗：Grist；
- 已用 Postgres、追求性能：Teable；
- 要数据库 + 应用 + 自动化：Baserow；
- 已有 MySQL/Postgres/SQLite、接受源可用许可：NocoDB。

## 不登记

- SeaTable：仓库未声明许可证，开源属性不明确；
- AITable.ai：商业 SaaS，不是 APITable 开源项目；
- undb：已归档并迁移至 Teable。

## 官方入口

- https://github.com/apitable/apitable
- https://github.com/gristlabs/grist-core
- https://github.com/teableio/teable
- https://github.com/baserow/baserow
- https://github.com/nocodb/nocodb
