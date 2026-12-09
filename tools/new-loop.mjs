#!/usr/bin/env node
/**
 * 闭环脚手架：生成一个新模块的骨架 spec 与接入清单。
 *
 * 用法：
 *   node tools/new-loop.mjs <id>            # 打印清单（不写文件）
 *   node tools/new-loop.mjs <id> --write    # 写入 loops/<id>.json 骨架
 *
 * 说明：本工具只生成**声明式骨架**，真正接入仍需按 LOOP-FRAMEWORK.md 在各层加一行/一段；
 * 这是刻意的——运行时动态加载模块会绕开类型/测试/安全审查。
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const id = String(process.argv[2] || '').trim()
const write = process.argv.includes('--write')

if (!/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error('用法：node tools/new-loop.mjs <id> [--write]，id 必须是小写字母/数字/连字符')
  process.exit(1)
}

const spec = {
  id: id,
  label: id.toUpperCase(),
  category: 'cloud',
  cli: {
    bin: id,
    install: 'winget install --id <VENDOR>.<CLI> -e',
    authHint: id + ' login',
    docs: 'https://example.com/docs',
    envKeys: [id.toUpperCase() + '_TOKEN'],
    configPaths: [],
    authProbe: [id, 'whoami'],
    reachProbe: [id, 'status'],
  },
  actions: {
    install: { kind: 'install', argv: ['winget', 'install', '--id', '<VENDOR>.<CLI>', '-e'] },
    login: { kind: 'login', mode: 'browser', argv: [id, 'login'] },
  },
  checklist: [
    'lib/toolkit.js · MORE_CLI 加目录条目',
    'lib/vendor-identity.js · IDENTITY_VENDORS 加一行（模板必须只读）',
    'lib/vendor-flow.js · VENDOR_IDS 加 id',
    'lib/actions.js · ACTIONS 加 <id>:install / <id>:login（命令写死）',
    'test/vendor-identity.test.js · 加解析样例',
    'test/vendor-flow.test.js · 加阶段断言',
    'docs/connector-hub/VERIFICATION.md + ACTION-AUDIT.md · 更新表格',
  ],
}

if (write) {
  const dir = join(root, 'loops')
  const file = join(dir, id + '.json')
  if (existsSync(file)) {
    console.error('已存在：' + file + '（不覆盖）')
    process.exit(1)
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(spec, null, 2) + '\n', 'utf8')
  console.log('已写入 ' + file)
} else {
  console.log(JSON.stringify(spec, null, 2))
}

console.log('\n接入清单：')
for (const line of spec.checklist) console.log('  - ' + line)
console.log('\n验收：动作有 confirm、返回体不含凭据、失败可读、单测 + 渲染各一条。')
