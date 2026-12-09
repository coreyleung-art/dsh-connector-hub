// 三库采集器的单元测试：用假 ctx 覆盖「服务存在 / 服务缺失 / 抛错 / 脱敏」四种情况。
// 重点断言 MCP 行绝不回传 env / headers 的值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectExperts, collectSkills, collectMcp, scanSkillDirs } from '../lib/hub.js'

const MCP = '@deepseek-ai/dsh-mcp-client'

function ctxWith(services) {
  return { get: (name) => (Object.prototype.hasOwnProperty.call(services, name) ? services[name] : undefined) }
}

test('专家：优先用 remoteExportList 的 presets 并保留默认标记', async () => {
  const ctx = ctxWith({
    agentPresets: {
      async remoteExportList() {
        return { presets: [{ id: 'standard', name: '标准', description: '默认角色', isDefault: true }] }
      },
    },
  })
  const result = await collectExperts(ctx)
  assert.equal(result.ok, true)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].id, 'standard')
  assert.equal(result.items[0].isDefault, true)
})

test('专家：没有 remoteExportList 时退回 list()', async () => {
  const ctx = ctxWith({
    agentPresets: {
      async list() {
        return [{ id: 'event-manager', name: '活动管家', description: '' }, { id: 'broken-one', broken: '激活失败：x' }]
      },
    },
  })
  const result = await collectExperts(ctx)
  assert.equal(result.items.length, 2)
  assert.equal(result.items[1].broken, '激活失败：x')
  assert.equal(result.items[1].name, 'broken-one')
})

test('专家：服务缺失时报 available:false 而不是抛错', async () => {
  const result = await collectExperts(ctxWith({}))
  assert.equal(result.ok, false)
  assert.equal(result.available, false)
  assert.deepEqual(result.items, [])
})

test('专家：服务抛错时 ok:false 且带中文 note', async () => {
  const result = await collectExperts(ctxWith({ agentPresets: { async list() { throw new Error('boom') } } }))
  assert.equal(result.ok, false)
  assert.match(result.note, /专家库读取失败/)
})

test('技能：映射 name/description/whenToUse/source/provider 与调用策略', async () => {
  const ctx = ctxWith({
    skills: {
      async list(options) {
        assert.deepEqual(options, { cwd: 'C:/work' })
        return [
          {
            name: 'office-xlsx',
            description: '读写 Excel',
            whenToUse: '处理表格时',
            source: 'bundled',
            provider: 'dsh-skill-office',
            invocation: { modelInvocable: true, userInvocable: true },
            path: 'C:/skills/office',
          },
          {
            name: 'manual-only',
            description: '只给用户用',
            source: 'user-agents',
            provider: 'filesystem',
            invocation: { modelInvocable: false, userInvocable: true },
          },
        ]
      },
    },
  })
  const result = await collectSkills(ctx, 'C:/work', { skillRoots: [] })
  assert.equal(result.ok, true)
  assert.equal(result.items[0].name, 'office-xlsx')
  assert.equal(result.items[1].modelInvocable, false)
  assert.equal(result.items[1].path, null)
})

test('技能：服务抛错时仍返回目录扫描结果并带 note', async () => {
  const result = await collectSkills(
    ctxWith({ skills: { async list() { throw new Error('nope') } } }),
    '',
    { skillRoots: [] },
  )
  assert.equal(result.ok, true)
  assert.match(result.note, /技能库读取失败/)
})

test('技能：没有 skills 服务时不崩，note 说明只做目录扫描', async () => {
  const result = await collectSkills(ctxWith({}), '', { skillRoots: [] })
  assert.equal(result.available, true)
  assert.deepEqual(result.items, [])
  assert.match(result.note, /没有 skills 服务/)
})

test('技能：目录扫描解析 SKILL.md 前置元数据，并按 name 去重合并', async () => {
  const root = mkdtempSync(join(tmpdir(), 'connector-hub-skills-'))
  try {
    mkdirSync(join(root, 'alpha'))
    writeFileSync(join(root, 'alpha', 'SKILL.md'), ['---', 'name: alpha-skill', 'description: 阿尔法技能', 'when_to_use: 需要 alpha 时', '---', '', '# body'].join('\n'))
    mkdirSync(join(root, 'beta'))
    writeFileSync(join(root, 'beta', 'SKILL.md'), ['---', 'description: 没有 name 用目录名', '---'].join('\n'))
    mkdirSync(join(root, 'no-skill'))
    writeFileSync(join(root, 'no-skill', 'README.md'), 'not a skill')

    const scanned = scanSkillDirs([root])
    assert.equal(scanned.length, 2)
    const alpha = scanned.find((entry) => entry.name === 'alpha-skill')
    assert.equal(alpha.description, '阿尔法技能')
    assert.equal(alpha.whenToUse, '需要 alpha 时')
    const beta = scanned.find((entry) => entry.name === 'beta')
    assert.equal(beta.description, '没有 name 用目录名')

    const ctx = ctxWith({
      skills: {
        async list() {
          return [{ name: 'alpha-skill', description: '注册表里的 alpha', source: 'bundled', provider: 'p' }]
        },
      },
    })
    const merged = await collectSkills(ctx, '', { skillRoots: [root] })
    const names = merged.items.map((entry) => entry.name).sort()
    assert.deepEqual(names, ['alpha-skill', 'beta'])
    assert.equal(merged.items.find((entry) => entry.name === 'beta').provider, 'filesystem-scan')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('MCP：从 configEditor.entries 读行，只回 host/命令名，绝不回 env/headers 值', async () => {
  const ctx = ctxWith({
    configEditor: {
      entries() {
        return [
          {
            options: {
              id: 'mcp-github',
              name: MCP,
              config: {
                serverName: 'github',
                transport: 'streamable-http',
                url: 'https://mcp.example.com/sse',
                headers: { Authorization: 'Bearer super-secret-token' },
                env: { GITHUB_TOKEN: 'ghp_secret' },
                toolCallTimeoutMs: 30000,
              },
            },
            fiber: { state: 'active' },
          },
          { options: { id: 'other', name: '@deepseek-ai/dsh-tool-fs', config: {} } },
          {
            options: { id: 'mcp-local', name: MCP, config: { serverName: 'local', transport: 'stdio', command: 'C:/node.exe' }, disabled: true },
          },
        ]
      },
    },
    pluginManager: {
      async listPlugins() {
        return [
          { entryId: 'mcp-github', moduleName: MCP, enabled: true, fiberPhase: 'active' },
          { entryId: 'mcp-local', moduleName: MCP, enabled: false, fiberPhase: 'pending' },
        ]
      },
    },
  })
  const result = await collectMcp(ctx)
  assert.equal(result.ok, true)
  assert.equal(result.items.length, 2)

  const github = result.items[0]
  assert.equal(github.serverName, 'github')
  assert.equal(github.transport, 'streamable-http')
  assert.equal(github.target, 'mcp.example.com')
  assert.equal(github.hasHeaders, true)
  assert.equal(github.hasEnv, true)
  assert.equal(github.toolCallTimeoutMs, 30000)
  assert.equal(github.enabled, true)

  const local = result.items[1]
  assert.equal(local.transport, 'stdio')
  assert.equal(local.target, 'node.exe')
  assert.equal(local.enabled, false)

  const serialized = JSON.stringify(result)
  assert.ok(!serialized.includes('super-secret-token'), 'MCP 结果不得包含 header 值')
  assert.ok(!serialized.includes('ghp_secret'), 'MCP 结果不得包含 env 值')
})

test('MCP：没有 configEditor 时退回 pluginManager，标记读不到连接方式', async () => {
  const ctx = ctxWith({
    pluginManager: {
      async listPlugins() {
        return [{ entryId: 'mcp-x', moduleName: MCP, enabled: true, fiberPhase: 'active' }]
      },
    },
  })
  const result = await collectMcp(ctx)
  assert.equal(result.ok, true)
  assert.equal(result.items[0].serverName, 'mcp-x')
  assert.equal(result.items[0].configured, false)
  assert.match(result.note, /读不到连接方式/)
})

test('MCP：两套服务都没有时 available:false', async () => {
  const result = await collectMcp(ctxWith({}))
  assert.equal(result.ok, false)
  assert.equal(result.available, false)
})
