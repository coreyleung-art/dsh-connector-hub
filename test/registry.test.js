// registry.js 单测：命名规则、契约校验、聚合状态、handler 绑定 ctx。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createRegistry, STATUS_TOOL_NAME, TOOL_PREFIX, MAX_TOOL_NAME_LENGTH } from '../lib/registry.js';
import { createFakeHttp } from './fixtures/fake-http.js';

// 运行时拼接的假 token，避免仓库出现 token 形态字面量。
const FAKE_GITHUB = `${'gh'}${'p_'}${'Aa1Bb2Cc3D'.repeat(3)}`;

const EXPECTED_TOOL_NAMES = [
  'connector_github_whoami',
  'connector_github_list_repos',
  'connector_github_get_repo',
  'connector_github_list_issues',
  'connector_github_search_code',
  'connector_gitee_whoami',
  'connector_gitee_list_repos',
  'connector_gitee_get_repo',
  'connector_gitee_list_issues',
  'connector_tailscale_status',
  'connector_tailscale_list_devices',
  'connector_tailscale_get_device',
  'connector_dropbox_whoami',
  'connector_dropbox_list_folder',
  'connector_dropbox_search',
  'connector_dropbox_get_metadata',
  'connector_baidu_whoami',
  'connector_baidu_quota',
  'connector_baidu_list',
  'connector_baidu_search',
  'connector_status',
].sort();

function demoProvider(overrides = {}) {
  return {
    id: 'demo',
    title: 'Demo',
    requiredSecrets: ['DEMO_TOKEN'],
    async status() {
      return { configured: false, detail: '缺少 DEMO_TOKEN' };
    },
    tools: [
      {
        name: 'alpha',
        description: '示例工具 alpha，用于契约校验',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        handler: async () => ({ ok: true }),
      },
      {
        name: 'beta',
        description: '示例工具 beta，用于契约校验',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        handler: async () => ({ ok: true }),
      },
    ],
    ...overrides,
  };
}

test('五家 provider + 全局状态工具：21 个工具且命名完全符合契约', () => {
  const registry = createRegistry({ secrets: {}, config: {}, configPath: null });
  const names = registry.toolNames();

  assert.equal(names.length, 21);
  assert.deepEqual(names.slice().sort(), EXPECTED_TOOL_NAMES);

  for (const tool of registry.tools) {
    assert.match(tool.name, /^connector_[a-z0-9_]+$/);
    assert.ok(tool.name.length <= MAX_TOOL_NAME_LENGTH, `${tool.name} 超过 ${MAX_TOOL_NAME_LENGTH}`);
    assert.ok(tool.name.startsWith(TOOL_PREFIX));
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length >= 8, `${tool.name} 的 description 太短`);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(typeof tool.handler, 'function');
  }

  assert.ok(registry.findTool(STATUS_TOOL_NAME));
  assert.equal(registry.findTool('connector_nope_nope'), null);
  assert.equal(registry.findTool(123), null);
});

test('每个 provider 的工具数在 2-6 之间（契约上限）', () => {
  const registry = createRegistry({ secrets: {}, config: {}, configPath: null });
  for (const provider of registry.providers) {
    assert.ok(provider.tools.length >= 2 && provider.tools.length <= 6, `${provider.id} 工具数越界`);
  }
  assert.equal(registry.providers.length, 5);
});

test('未配置时 connector_status 聚合五家为 configured:false 且中文指引，可 JSON 序列化', async () => {
  const registry = createRegistry({ secrets: {}, config: {}, configPath: '/tmp/credentials.json' });
  const statusTool = registry.findTool(STATUS_TOOL_NAME);
  const result = await statusTool.handler({});

  assert.equal(result.summary.providers, 5);
  assert.equal(result.summary.configured, 0);
  assert.equal(result.summary.tools, 21);
  assert.equal(result.config_path, '/tmp/credentials.json');
  assert.deepEqual(
    result.providers.map((row) => row.id),
    ['github', 'gitee', 'tailscale', 'dropbox', 'baidu'],
  );
  for (const row of result.providers) {
    assert.equal(row.configured, false, `${row.id} 不应为已配置`);
    assert.match(row.detail, /缺少|未配置/);
    assert.ok(row.tools.length >= 2);
    assert.ok(Array.isArray(row.requiredSecrets));
  }

  // github 匿名模式要可被识别
  const github = result.providers.find((row) => row.id === 'github');
  assert.equal(github.mode, 'anonymous');

  // 必须能安全序列化（MCP/DSH 都要 JSON）
  const text = JSON.stringify(result);
  assert.ok(text.length > 100);
  assert.equal(text.includes(FAKE_GITHUB), false);
});

test('配置齐全时五家都报告 configured:true', async () => {
  const registry = createRegistry({
    secrets: {
      GITHUB_TOKEN: FAKE_GITHUB,
      GITEE_TOKEN: 'gitee-fake-token',
      TAILSCALE_API_KEY: 'tskey-fake-key',
      TAILSCALE_TAILNET: 'example.com',
      DROPBOX_ACCESS_TOKEN: 'dropbox-fake-token',
      BAIDU_ACCESS_TOKEN: 'baidu-fake-token',
    },
    config: {},
    configPath: null,
  });
  const result = await registry.status();
  assert.equal(result.summary.configured, 5);
  for (const row of result.providers) assert.equal(row.configured, true, `${row.id} 应为已配置`);
});

test('provider.status() 抛错时聚合结果也不抛（status 永不抛的最后防线）', async () => {
  const registry = createRegistry({
    providers: [
      demoProvider({
        async status() {
          throw new Error('boom');
        },
      }),
    ],
    secrets: {},
  });
  const result = await registry.status();
  assert.equal(result.providers.length, 1);
  assert.equal(result.providers[0].configured, false);
  assert.match(result.providers[0].detail, /status 探测异常/);
});

test('工具 handler 自动绑定 ctx（provider 不需要自己传 ctx）', async () => {
  let seen = null;
  const provider = demoProvider({
    tools: [
      {
        name: 'alpha',
        description: '读取 ctx.secrets 的示例工具',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        handler: async (_args, ctx) => {
          seen = ctx;
          return { hasSecret: Boolean(ctx.secrets.DEMO_TOKEN) };
        },
      },
      {
        name: 'beta',
        description: '第二个示例工具（满足契约最少 2 个）',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        handler: async () => ({ ok: true }),
      },
    ],
  });
  const registry = createRegistry({ providers: [provider], secrets: { DEMO_TOKEN: 'x' } });
  const result = await registry.findTool('connector_demo_alpha').handler(null);
  assert.deepEqual(result, { hasSecret: true });
  assert.equal(seen.secrets.DEMO_TOKEN, 'x');
  assert.equal(typeof seen.now, 'function');
});

test('自定义 provider 也走同一套命名与 status 工具', () => {
  const registry = createRegistry({ providers: [demoProvider()], secrets: {} });
  assert.deepEqual(registry.toolNames(), ['connector_demo_alpha', 'connector_demo_beta', 'connector_status']);
});

test('契约校验：工具数不足 2 个直接报错', () => {
  const bad = demoProvider({ tools: [demoProvider().tools[0]] });
  assert.throws(() => createRegistry({ providers: [bad] }), /工具数必须在 2-6/);
});

test('契约校验：非法 provider.id / 工具名 / 缺 description / 缺 handler', () => {
  assert.throws(() => createRegistry({ providers: [demoProvider({ id: 'Demo!' })] }), /provider\.id 非法/);

  const badToolName = demoProvider();
  badToolName.tools[0].name = 'Bad-Tool';
  assert.throws(() => createRegistry({ providers: [badToolName] }), /工具名非法/);

  const noDesc = demoProvider();
  noDesc.tools[0].description = '';
  assert.throws(() => createRegistry({ providers: [noDesc] }), /description/);

  const noHandler = demoProvider();
  noHandler.tools[1].handler = null;
  assert.throws(() => createRegistry({ providers: [noHandler] }), /handler/);

  const badSchema = demoProvider();
  badSchema.tools[1].inputSchema = { type: 'string' };
  assert.throws(() => createRegistry({ providers: [badSchema] }), /inputSchema/);

  const dupId = [demoProvider(), demoProvider()];
  assert.throws(() => createRegistry({ providers: dupId }), /provider\.id 重复/);
});

test('契约校验：工具全名超过 64 字符直接报错', () => {
  const longId = `a${'b'.repeat(23)}`; // id 上限 24
  const provider = demoProvider({
    id: longId,
    tools: [
      { ...demoProvider().tools[0], name: 'c'.repeat(40) },
      demoProvider().tools[1],
    ],
  });
  assert.throws(() => createRegistry({ providers: [provider] }), /超过 64 字符/);
});

test('http 可注入（测试/未来替换都不影响 provider 代码）', async () => {
  const fake = createFakeHttp({ 'GET api.github.com/user': { status: 200, body: { login: 'octocat' } } });
  const registry = createRegistry({ secrets: { GITHUB_TOKEN: FAKE_GITHUB }, http: fake });
  const result = await registry.findTool('connector_github_whoami').handler({});
  assert.equal(result.login, 'octocat');
  assert.equal(fake.calls.length, 1);
});
