---
name: connector-hub-loop
description: 在 DSH 的 connector-hub 里新增/修改一个「闭环」模块（云厂商、CLI、通讯通道、SaaS、MCP 行）时使用：按目录→探测→状态→动作→验证五层拼装，复用 toolkit/vendor-flow/actions/channels/credential-store，避免重新发明交互，并满足安全与测试验收。
whenToUse: 用户要求给中枢新增一家厂商、一个 CLI、一个通讯通道、一个 SaaS 连接器，或把某个「未安装/未登录/未配置」断点做成可完成动作时
---

# connector-hub 闭环开发

## 先读

- `docs/connector-hub/LOOP-FRAMEWORK.md`：五层模型、复用件、新增清单、验收；
- `docs/connector-hub/ACTION-AUDIT.md`：当前所有断点与新动作覆盖；
- `docs/connector-hub/CONTRACT.md` / `CREDENTIALS.md`：安全契约（凭据不回显、0600、同源 JSON）。

## 五层

1. **目录** `lib/toolkit.js`：`MORE_CLI` 加条目（install/authHint/docs/envKeys/configPaths/authProbe/reachProbe）；
2. **探测** `probeCli`：只跑写死的 `--version` / auth / reach，只看退出码；
3. **状态** `lib/vendor-flow.js`（厂商）或 `lib/channels.js`（通道）：推导
   `absent → installed → needs_login → authenticated → ready`，可选 profile 就绪；
4. **动作** `lib/actions.js`：`ACTIONS[<id>:install|login]` 写死命令；安装走后台任务，
   登录用 `window`（可见终端）或 `browser`；必须 `confirm:true`；
5. **验证** `lib/vendor-identity.js` / `verifyChannel`：只读 API 回显身份（掩码）。

## 硬规则

- 命令/参数全部常量，不接受外部输入；不允许 shell 拼接；
- 接口响应、SSE、日志、审计都不含凭据值；测试用 `SUPER_SECRET` 断言；
- 失败给可读原因；不假装成功；
- 需要扫码/人工输入的步骤只给入口，不伪造自动化；
- 每个新模块至少补：一条解析/阶段单测 + 一条渲染或路由断言 + 文档表格。

## 交付前

- `node --test test/*.test.js` 全绿；
- `node tools/render-check.mjs` 通过（新增界面要加 surface）；
- 更新 `VERIFICATION.md`（版本 + 验证段）与 `ACTION-AUDIT.md`；
- 若涉及客户端渲染，提醒用户 **重启 DSH**（启动期装配）。
