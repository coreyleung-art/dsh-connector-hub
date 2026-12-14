// 通用工具集：CLI 探测（不真跑外部命令，全部打桩）+ 推荐 MCP 目录的不变量。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLI_CATALOG, MCP_CATALOG, LINK_ALLOWED_HOSTS, probeCli, collectToolkit, clearToolkitCache } from '../lib/toolkit.js'

function fakeRunner(handlers) {
  const calls = []
  const runner = async function (command, args) {
    calls.push({ command: command, args: args })
    for (const handler of handlers) {
      const result = handler(command, args)
      if (result !== undefined) return result
    }
    return { ok: false, code: 1, stdout: '', stderr: '', message: 'not found' }
  }
  runner.calls = calls
  return runner
}

test('CLI 目录只包含固定参数，不接受外部命令', () => {
  assert.ok(CLI_CATALOG.length >= 4, '至少覆盖飞书/企微/gh/git')
  const ids = CLI_CATALOG.map((entry) => entry.id)
  for (const expected of ['lark-cli', 'wecom-cli', 'gh', 'git']) assert.ok(ids.includes(expected), '缺少 ' + expected)
  for (const entry of CLI_CATALOG) {
    assert.equal(typeof entry.bin, 'string')
    assert.ok(Array.isArray(entry.versionArgs), entry.id + ' 必须写死 versionArgs')
    assert.ok(entry.docs.startsWith('https://'), entry.id + ' 缺少官方文档链接')
    assert.ok(entry.install.length > 0, entry.id + ' 缺少安装命令')
  }
})

test('已安装：where 命中 + --version 输出被收录', async () => {
  const runner = fakeRunner([
    (command, args) => (args[0] === 'lark-cli' ? { ok: true, stdout: 'C:\\bin\\lark-cli\\lark-cli.exe\r\n', stderr: '' } : undefined),
    (command, args) => (args[0] === '--version' ? { ok: true, stdout: 'lark-cli/1.0.98 win32-x64 node-v24', stderr: '' } : undefined),
  ])
  const entry = CLI_CATALOG.find((item) => item.id === 'lark-cli')
  const result = await probeCli(entry, runner)
  assert.equal(result.installed, true)
  assert.match(result.version, /1\.0\.98/)
  assert.equal(result.error, '')
  // 只调用了定位 + 版本探测两条命令
  assert.equal(runner.calls.length, 2, '探测不应执行额外命令')
})

test('未安装：where 失败且 profile bins 无此 bin 即返回 installed:false，不会再跑版本', async () => {
  const prevHome = process.env.DSH_HOME
  const prevProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_HOME = 'Z:\\__no_such_dsh__'
  process.env.DSH_PROFILE_DIR = 'Z:\\__no_such_profile__'
  try {
    const runner = fakeRunner([])
    const entry = CLI_CATALOG.find((item) => item.id === 'wecom-cli')
    const result = await probeCli(entry, runner)
    assert.equal(result.installed, false)
    assert.equal(result.version, '')
    assert.equal(runner.calls.length, 1, '定位失败后不应继续执行')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome
    if (prevProfile === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = prevProfile
  }
})

test('找到了但 --version 失败：installed:true + 可读错误', async () => {
  const runner = fakeRunner([
    (command, args) => (args[0] === 'wecom-cli' ? { ok: true, stdout: 'C:\\bin\\wecom-cli.cmd\n', stderr: '' } : undefined),
    () => ({ ok: false, code: 1, stdout: '', stderr: 'Access is denied', message: 'failed' }),
  ])
  const entry = CLI_CATALOG.find((item) => item.id === 'wecom-cli')
  const result = await probeCli(entry, runner)
  assert.equal(result.installed, true)
  assert.match(result.error, /--version 执行失败/)
})

test('collectToolkit：结果带缓存，refresh 强制重测', async () => {
  clearToolkitCache()
  let probes = 0
  const runner = fakeRunner([
    () => {
      probes += 1
      return { ok: true, stdout: 'C:\\bin\\x.exe\n', stderr: '' }
    },
    () => ({ ok: true, stdout: 'v1.0.0', stderr: '' }),
  ])
  const first = await collectToolkit({ runner })
  assert.equal(first.ok, true)
  assert.equal(first.cli.length, CLI_CATALOG.length)
  assert.equal(first.mcp.length, MCP_CATALOG.length)
  const afterFirst = probes
  await collectToolkit({ runner })
  assert.equal(probes, afterFirst, '60 秒内应复用缓存')
  await collectToolkit({ runner, refresh: true })
  assert.ok(probes > afterFirst, 'refresh:true 必须重新探测')
  clearToolkitCache()
})

test('快速跳转链接：只允许 https 与固定官方域名', () => {
  const allowedHosts = new Set(LINK_ALLOWED_HOSTS)
  const entries = CLI_CATALOG.concat(MCP_CATALOG)
  for (const entry of entries) {
    for (const field of ['consoleUrl', 'authUrl']) {
      const value = entry[field]
      if (value === undefined) continue
      const url = new URL(value)
      assert.equal(url.protocol, 'https:', entry.id + ' 的 ' + field + ' 必须是 https')
      assert.ok(allowedHosts.has(url.hostname), entry.id + ' 的 ' + field + ' 域名不在白名单：' + url.hostname)
      assert.equal(url.username, '')
      assert.equal(value.indexOf('<') < 0, true, entry.id + ' 的 ' + field + ' 不得含占位符')
    }
  }
  const lark = CLI_CATALOG.find((entry) => entry.id === 'lark-cli')
  assert.match(lark.consoleUrl, /open\.feishu\.cn/)
  const wecom = CLI_CATALOG.find((entry) => entry.id === 'wecom-cli')
  assert.match(wecom.consoleUrl, /work\.weixin\.qq\.com/)
  // 市场扫描后新增的 P0 候选必须带「创建/授权」页，方便一键跳转
  for (const id of ['notion-mcp', 'linear-mcp', 'firecrawl-mcp', 'yuque-mcp', 'dingtalk-mcp', 'mastergo-magic-mcp', 'sentry-mcp', 'aliyun-ops-mcp']) {
    const entry = MCP_CATALOG.find((item) => item.id === id)
    assert.ok(entry !== undefined, '缺少市场扫描候选：' + id)
    assert.ok(entry.consoleUrl !== undefined, id + ' 缺少创建/管理页链接')
    assert.ok(entry.authUrl !== undefined, id + ' 缺少授权/接入文档链接')
  }
})

test('推荐 MCP 目录：字段完整、片段不含明文密钥', () => {
  const ids = MCP_CATALOG.map((entry) => entry.id)
  for (const expected of ['feishu-dsh-bundle', 'feishu-official-mcp', 'wecom-mcp']) {
    assert.ok(ids.includes(expected), '缺少 ' + expected)
  }
  for (const entry of MCP_CATALOG) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(['bundle', 'mcp-stdio', 'guide'].includes(entry.kind), entry.id + ' kind 非预期')
    assert.ok(entry.trust.length > 0)
    assert.ok(entry.docs.startsWith('https://'))
  }
  const serialized = JSON.stringify(MCP_CATALOG)
  for (const pattern of [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/, /ghp_[A-Za-z0-9]{8,}/, /\bsk-[A-Za-z0-9]{8,}/, /secret-value/]) {
    assert.equal(pattern.test(serialized), false, 'MCP 目录不得含明文密钥痕迹：' + pattern)
  }
  // 迁移到 env runner 的条目不再保留可复制的占位符片段
  const wecom = MCP_CATALOG.find((entry) => entry.id === 'wecom-mcp')
  assert.equal(wecom.snippet, '')
  assert.ok(wecom.runner && wecom.runner.command === 'npx')
  const feishu = MCP_CATALOG.find((entry) => entry.id === 'feishu-official-mcp')
  assert.equal(feishu.snippet, '')
  assert.match(feishu.runner.args.join(' '), /\$\{LARK_APP_ID\}/)
})
