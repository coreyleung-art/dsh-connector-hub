---
name: office-smart-tables
version: 1.0.0
description: 办公管理智能表：选择开源/源可用引擎（APITable、Grist、Teable、Baserow、NocoDB）设计 schema，或用自研原生表建表/写记录/导入 CSV。当用户要做项目任务、客户跟进、内容日历、库存台账，或询问这些智能表引擎时使用。只读设计 + 本机原生表写入，不自动部署、不写外部引擎。
metadata:
  requires:
    tools: ["connector_office_catalog", "connector_office_schema", "connector_office_tables", "connector_office_records"]
---

# office-smart-tables

## 何时使用

用户要：

- 建一张“智能表”（项目任务、客户跟进、内容日历、库存台账等）；
- 比较 APITable / Grist / Teable / Baserow / NocoDB 的许可证、能力、MCP；
- 设计字段、视图、关联、公式，并要一份可复制给引擎的 schema。

不适用：直接连接线上表、批量写数据、自动部署 Docker（这些需要单独的凭据与审批流程）。

## 工作流

1. **明确表目标**：这张表解决什么问题？有哪些字段、状态、日期、负责人、关联？
2. **查目录**：调用 `connector_office_catalog`，确认引擎许可证与能力，不要凭记忆编造。
3. **选引擎**：
   - 要 AGPL 开源、字段/视图最全 → APITable；
   - 要公式/Python 强 → Grist；
   - 要 Postgres 高性能 → Teable；
   - 要 MIT core + 自动化 → Baserow；
   - 已有 MySQL/Postgres 且接受源可用许可 → NocoDB。
4. **生成 schema**：调用 `connector_office_schema`，传 `templateId`，可选 `engineId`。
5. **适配**：按返回的 `notes` 把通用类型/公式映射到目标引擎；不要声称 schema 可直接导入所有引擎。
6. **交付**：给出 JSON、字段说明、视图建议、公式含义；让用户复制到引擎或用其 API 建表。

## 工具调用

```json
{ "name": "connector_office_catalog", "arguments": {} }
```

```json
{
  "name": "connector_office_schema",
  "arguments": { "templateId": "project-tasks", "engineId": "apitable" }
}
```

`templateId` 取值：`project-tasks` / `crm-followup` / `content-calendar` / `inventory`。

## 原生智能表（本机）

用户要在中枢里直接建表/记数据时，用原生表工具（数据保存在 `~/.connector-hub/native-tables.json`）：

```json
{ "name": "connector_office_tables", "arguments": { "action": "create", "templateId": "project-tasks", "name": "我的任务", "confirm": true } }
```

```json
{ "name": "connector_office_records", "arguments": { "action": "add", "tableId": "abc123", "values": { "title": "写文档", "status": "进行中" }, "confirm": true } }
```

- `connector_office_tables`：list / get / create / delete；
- `connector_office_records`：add / update / delete / import（CSV）；
- 所有写操作必须 `confirm:true`；
- 删表/删字段前先向用户确认；
- 原生表是**单用户本地**，不要承诺多人协作或外部引擎同步。

## 原生表公式

支持安全子集：`IF / AND / OR / NOT / TODAY / DAYS / CONCAT / LEN`、四则与比较；
非法表达式返回 `#ERROR`，不要把它当成数据错误。

## 许可证红线

- NocoDB 是 **Sustainable Use License（源可用）**，不是 OSI 开源；对第三方提供服务前必须核对许可。
- Teable 核心标 AGPL-3.0，但仓库 LICENSE 为自定义，商用前核对。
- Baserow 核心 MIT，企业功能/托管为商业许可。
- APITable 是 AGPL-3.0；二开/分发需遵守 AGPL。
- Grist 是 Apache-2.0，最宽松。

## 公式与视图

- 通用公式是**可读表达式**，不是任何引擎的原生语法：
  - `IF(AND(due < TODAY(), status != "完成"), "逾期", "正常")`
  - `DAYS(next_follow, TODAY())`
  - `IF(stock <= safety, "需补货", "充足")`
- 视图类型：`grid` / `kanban`（需要 `groupBy`）/ `calendar`（需要 `dateField`）。
- 关联字段（`link`）要先建目标表，再建关联列。

## 安全边界

- 只读：不部署、不登录外部实例、不写表。
- 不把用户数据/凭据放进 schema 示例。
- 需要真实写入时，另走连接器凭据 + 预览 + 确认 + 写后读回。

## 参考

- `references/engines.md`：引擎对比与许可证来源。
- `references/schema-design.md`：模板字段/视图/公式与映射提示。
