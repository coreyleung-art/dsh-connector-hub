// providers 单测：status 永不抛、缺凭据的中文指引、参数校验、请求形状、token 不外泄（全部打桩，绝不联网）。
import test from 'node:test';
import assert from 'node:assert/strict';

import providers from '../lib/providers/index.js';
import { createRegistry } from '../lib/registry.js';
import { createFakeHttp, FAKE } from './fixtures/fake-http.js';

const byId = (id) => providers.find((provider) => provider.id === id);

function makeRegistry(secrets, routes) {
  const http = createFakeHttp(routes);
  const registry = createRegistry({ secrets, config: {}, http });
  return { registry, http };
}

async function callTool(registry, name, args = {}) {
  return registry.findTool(name).handler(args);
}

function assertNoSecretLeak(value, secrets) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of Object.values(secrets)) {
    if (typeof secret !== 'string' || secret.length < 6) continue;
    assert.equal(text.includes(secret), false, `输出泄漏了 secret：${secret.slice(0, 4)}…`);
  }
}

test('每个 provider 的 status() 在空 ctx 下也永不抛错', async () => {
  for (const provider of providers) {
    const empty = await provider.status({ secrets: {} });
    assert.equal(empty.configured, false, provider.id);
    assert.equal(typeof empty.detail, 'string');
    assert.match(empty.detail, /缺少|未配置/, `${provider.id} 的 detail 应给出中文指引`);

    const undef = await provider.status({});
    assert.equal(undef.configured, false, `${provider.id} 在 ctx.secrets 缺失时也不应抛错`);
    await assert.doesNotReject(() => provider.status(undefined));
  }
});

test('provider 元信息符合契约（id/title/requiredSecrets/tools）', () => {
  assert.deepEqual(providers.map((provider) => provider.id), ['github', 'gitee', 'tailscale', 'dropbox', 'baidu']);
  for (const provider of providers) {
    assert.equal(typeof provider.title, 'string');
    assert.ok(Array.isArray(provider.requiredSecrets) && provider.requiredSecrets.length > 0);
    assert.ok(provider.tools.length >= 2 && provider.tools.length <= 6);
  }
  assert.deepEqual(byId('tailscale').requiredSecrets, ['TAILSCALE_API_KEY', 'TAILSCALE_TAILNET']);
  assert.deepEqual(byId('baidu').requiredSecrets, ['BAIDU_ACCESS_TOKEN']);
});

// ---------------------------------------------------------------- GitHub
test('GitHub：无 token 时 status 报告匿名只读（configured:false + 中文指引）', async () => {
  const status = await byId('github').status({ secrets: {} });
  assert.equal(status.configured, false);
  assert.equal(status.mode, 'anonymous');
  assert.match(status.detail, /匿名只读/);
  assert.match(status.detail, /60/);
  assert.equal(status.reachable, null);
});

test('GitHub：匿名 whoami 明确报错，list_repos 无 owner 也报错', async () => {
  const { registry } = makeRegistry({}, {});
  await assert.rejects(() => callTool(registry, 'connector_github_whoami', {}), /未配置 GITHUB_TOKEN/);
  await assert.rejects(() => callTool(registry, 'connector_github_list_repos', {}), /owner/);
});

test('GitHub：匿名 list_repos 传 owner 走公共端点且不带 Authorization', async () => {
  const { registry, http } = makeRegistry({}, {
    'GET api.github.com/users/octocat/repos': {
      status: 200,
      headers: { 'x-ratelimit-remaining': '59', 'x-ratelimit-reset': '1700000000', 'x-ratelimit-limit': '60' },
      body: [
        {
          full_name: 'octocat/Hello-World',
          private: false,
          description: 'My first repo',
          language: 'Ruby',
          stargazers_count: 1234,
          forks_count: 56,
          open_issues_count: 7,
          default_branch: 'master',
          updated_at: '2024-01-01T00:00:00Z',
          html_url: 'https://github.com/octocat/Hello-World',
        },
      ],
    },
  });

  const result = await callTool(registry, 'connector_github_list_repos', { owner: 'octocat', per_page: 5 });
  assert.equal(result.mode, 'anonymous');
  assert.equal(result.count, 1);
  assert.equal(result.items[0].full_name, 'octocat/Hello-World');
  assert.equal(result.items[0].stars, 1234);
  assert.deepEqual(result.rate_limit, { remaining: 59, reset: 1700000000, limit: 60 });

  assert.equal(http.calls.length, 1);
  const [call] = http.calls;
  assert.equal(call.hostname, 'api.github.com');
  assert.equal(call.pathname, '/users/octocat/repos');
  assert.equal(call.searchParams.per_page, '5');
  assert.equal(call.headers.authorization, undefined);
  assert.equal(call.headers['user-agent'], undefined); // UA 由 http.js 统一注入，provider 不重复设置
  assert.equal(JSON.stringify(result).includes('Authorization'), false);
});

test('GitHub：有 token 时 whoami/list_repos 带 Bearer，且返回值不含 token', async () => {
  const secrets = { GITHUB_TOKEN: FAKE.github };
  const { registry, http } = makeRegistry(secrets, {
    'GET api.github.com/user': {
      status: 200,
      body: {
        login: 'octocat',
        id: 1,
        name: 'The Octocat',
        company: 'GitHub',
        public_repos: 8,
        followers: 10,
        following: 9,
        html_url: 'https://github.com/octocat',
        plan: { name: 'pro' },
      },
    },
    'GET api.github.com/user/repos': {
      status: 200,
      body: [{ full_name: 'octocat/Hello-World', private: false, description: null, language: 'Ruby', stargazers_count: 1, forks_count: 2, open_issues_count: 3, default_branch: 'master', updated_at: null, html_url: 'https://github.com/octocat/Hello-World' }],
    },
  });

  const whoami = await callTool(registry, 'connector_github_whoami', {});
  assert.equal(whoami.login, 'octocat');
  assert.equal(whoami.plan, 'pro');
  assert.equal(http.calls[0].headers.authorization, `Bearer ${FAKE.github}`);

  const repos = await callTool(registry, 'connector_github_list_repos', {});
  assert.equal(repos.mode, 'token');
  assert.equal(http.calls[1].pathname, '/user/repos');

  assertNoSecretLeak(whoami, secrets);
  assertNoSecretLeak(repos, secrets);
});

test('GitHub：repo 参数校验、get_repo/list_issues 映射、403 错误归一', async () => {
  const { registry } = makeRegistry({}, {
    'GET api.github.com/repos/octocat/Hello-World': {
      status: 200,
      body: {
        full_name: 'octocat/Hello-World',
        private: false,
        description: 'demo',
        language: 'Ruby',
        default_branch: 'master',
        stargazers_count: 1,
        forks_count: 1,
        open_issues_count: 1,
        topics: ['demo'],
        license: { spdx_id: 'MIT' },
        created_at: '2023-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
        html_url: 'https://github.com/octocat/Hello-World',
      },
    },
    'GET api.github.com/repos/octocat/Hello-World/issues': {
      status: 200,
      body: [
        {
          number: 7,
          title: 'bug',
          state: 'open',
          pull_request: { url: 'x' },
          user: { login: 'someone' },
          labels: [{ name: 'bug' }, { name: 'p1' }],
          comments: 2,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-02T00:00:00Z',
          html_url: 'https://github.com/octocat/Hello-World/issues/7',
        },
      ],
    },
    'GET api.github.com/repos/octocat/Broken': {
      status: 403,
      body: { message: 'API rate limit exceeded' },
    },
  });

  await assert.rejects(() => callTool(registry, 'connector_github_get_repo', { repo: 'no-slash' }), /owner\/name/);
  await assert.rejects(() => callTool(registry, 'connector_github_get_repo', {}), /owner\/name/);

  const repo = await callTool(registry, 'connector_github_get_repo', { repo: 'octocat/Hello-World' });
  assert.equal(repo.license, 'MIT');
  assert.deepEqual(repo.topics, ['demo']);

  const issues = await callTool(registry, 'connector_github_list_issues', { repo: 'octocat/Hello-World' });
  assert.equal(issues.count, 1);
  assert.equal(issues.items[0].is_pull_request, true);
  assert.deepEqual(issues.items[0].labels, ['bug', 'p1']);

  await assert.rejects(
    () => callTool(registry, 'connector_github_get_repo', { repo: 'octocat/Broken' }),
    /HTTP 403.*速率限制/s,
  );
});

test('GitHub：search_code 匿名不可用，认证可用；错误消息会 redact token 形态串', async () => {
  const { registry: anonymous } = makeRegistry({}, {});
  await assert.rejects(() => callTool(anonymous, 'connector_github_search_code', { q: 'x' }), /需要认证/);

  const tokenEcho = `${FAKE.github}`;
  const { registry, http } = makeRegistry({ GITHUB_TOKEN: tokenEcho }, {
    'GET api.github.com/search/code': {
      status: 200,
      body: { total_count: 1, incomplete_results: false, items: [{ name: 'a.js', path: 'src/a.js', repository: { full_name: 'octocat/Hello-World' }, html_url: 'https://github.com/octocat/Hello-World/blob/master/a.js' }] },
    },
  });
  const result = await callTool(registry, 'connector_github_search_code', { q: 'repo:octocat/Hello-World addClass' });
  assert.equal(result.total_count, 1);
  assert.equal(result.items[0].repo, 'octocat/Hello-World');
  assertNoSecretLeak(result, { GITHUB_TOKEN: tokenEcho });
  assert.equal(http.calls[0].searchParams.q, 'repo:octocat/Hello-World addClass');

  const { registry: leaking } = makeRegistry({}, {
    'GET api.github.com/repos/octocat/Hello-World': {
      status: 401,
      body: { message: `Bad credentials for ${FAKE.github}` },
    },
  });
  await assert.rejects(
    () => callTool(leaking, 'connector_github_get_repo', { repo: 'octocat/Hello-World' }),
    (err) => {
      assert.equal(err.message.includes(FAKE.github), false, '错误消息里不得出现 token 原值');
      assert.match(err.message, /HTTP 401/);
      return true;
    },
  );
});

// ---------------------------------------------------------------- Gitee
test('Gitee：未配置时 status/whoami 给出中文指引，且不发任何请求', async () => {
  const { registry, http } = makeRegistry({}, {});
  const status = await byId('gitee').status({ secrets: {} });
  assert.equal(status.configured, false);
  assert.match(status.detail, /GITEE_TOKEN/);
  await assert.rejects(() => callTool(registry, 'connector_gitee_whoami', {}), /缺少 GITEE_TOKEN/);
  assert.equal(http.calls.length, 0);
});

test('Gitee：token 走 query 参数，返回值/错误不泄漏 token', async () => {
  const secrets = { GITEE_TOKEN: FAKE.gitee };
  const { registry, http } = makeRegistry(secrets, {
    'GET gitee.com/api/v5/user': {
      status: 200,
      body: { login: 'gitee-demo', id: 2, name: 'Demo', public_repos: 3, followers: 1, following: 1, html_url: 'https://gitee.com/gitee-demo' },
    },
    'GET gitee.com/api/v5/repos/oschina/git-osc': {
      status: 200,
      body: { full_name: 'oschina/git-osc', private: false, description: 'd', language: 'Ruby', default_branch: 'master', stargazers_count: 2, forks_count: 1, open_issues_count: 0, license: 'MIT', html_url: 'https://gitee.com/oschina/git-osc' },
    },
  });

  const whoami = await callTool(registry, 'connector_gitee_whoami', {});
  assert.equal(whoami.login, 'gitee-demo');
  assert.equal(http.calls[0].searchParams.access_token, FAKE.gitee);
  assertNoSecretLeak(whoami, secrets);

  const repo = await callTool(registry, 'connector_gitee_get_repo', { repo: 'oschina/git-osc' });
  assert.equal(repo.full_name, 'oschina/git-osc');
  assertNoSecretLeak(repo, secrets);
});

test('Gitee：repo 参数与 401 错误归一', async () => {
  const { registry } = makeRegistry({ GITEE_TOKEN: FAKE.gitee }, {
    'GET gitee.com/api/v5/repos/bad/invalid': { status: 401, body: { message: 'invalid token' } },
  });
  await assert.rejects(() => callTool(registry, 'connector_gitee_get_repo', { repo: 'bad' }), /owner\/name/);
  await assert.rejects(
    () => callTool(registry, 'connector_gitee_get_repo', { repo: 'bad/invalid' }),
    /HTTP 401.*认证失败/s,
  );
});

// ---------------------------------------------------------------- Tailscale
test('Tailscale：缺任一凭据时 status 报告 missing 列表与中文指引', async () => {
  const status = await byId('tailscale').status({ secrets: { TAILSCALE_API_KEY: FAKE.tailscaleKey } });
  assert.equal(status.configured, false);
  assert.deepEqual(status.missing, ['TAILSCALE_TAILNET']);
  assert.match(status.detail, /TAILSCALE_TAILNET/);
});

test('Tailscale：tailnet 格式非法时拒绝请求（防注入）', async () => {
  const { registry, http } = makeRegistry(
    { TAILSCALE_API_KEY: FAKE.tailscaleKey, TAILSCALE_TAILNET: 'evil.com/path?x=1' },
    {},
  );
  await assert.rejects(() => callTool(registry, 'connector_tailscale_status', {}), /TAILSCALE_TAILNET 格式不合法/);
  assert.equal(http.calls.length, 0);

  const status = await byId('tailscale').status({
    secrets: { TAILSCALE_API_KEY: FAKE.tailscaleKey, TAILSCALE_TAILNET: 'bad/../../etc' },
  });
  assert.equal(status.configured, false);
  assert.equal(status.mode, 'invalid');
});

test('Tailscale：status/list_devices/get_device 走常量端点并映射字段', async () => {
  const secrets = { TAILSCALE_API_KEY: FAKE.tailscaleKey, TAILSCALE_TAILNET: FAKE.tailnet };
  const devicesBody = {
    devices: [
      {
        id: 'n1234CNTRL',
        nodeId: 'n1234CNTRL',
        name: 'host1.example.ts.net',
        hostname: 'host1',
        user: 'u@example.com',
        os: 'linux',
        online: true,
        authorized: true,
        addresses: ['100.64.0.1'],
        tags: ['tag:server'],
        lastSeen: '2024-01-01T00:00:00Z',
        created: '2023-01-01T00:00:00Z',
      },
      { id: 'n5678CNTRL', name: 'host2.example.ts.net', hostname: 'host2', os: 'windows', online: false, addresses: [] },
    ],
  };
  const { registry, http } = makeRegistry(secrets, {
    'GET api.tailscale.com/api/v2/tailnet/example.com/devices': { status: 200, body: devicesBody },
  });

  const overview = await callTool(registry, 'connector_tailscale_status', {});
  assert.equal(overview.tailnet, 'example.com');
  assert.equal(overview.device_count, 2);
  assert.equal(overview.online_count, 1);
  assert.equal(overview.offline_count, 1);

  const list = await callTool(registry, 'connector_tailscale_list_devices', { max: 1 });
  assert.equal(list.total, 2);
  assert.equal(list.count, 1);
  assert.equal(list.items[0].id, 'n1234CNTRL');
  assert.equal(list.items[0].online, true);

  const device = await callTool(registry, 'connector_tailscale_get_device', { name: 'host2' });
  assert.equal(device.id, 'n5678CNTRL');
  assert.equal(device.online, false);

  const byIdCall = await callTool(registry, 'connector_tailscale_get_device', { device_id: '1234CNTRL' });
  assert.equal(byIdCall.hostname, 'host1');

  assert.equal(http.calls[0].hostname, 'api.tailscale.com');
  assert.equal(http.calls[0].pathname, '/api/v2/tailnet/example.com/devices');
  assert.equal(http.calls[0].headers.authorization, `Bearer ${FAKE.tailscaleKey}`);
  // tailnet 名会正当地出现在结果里，泄漏检查只针对 API key
  assertNoSecretLeak(overview, { TAILSCALE_API_KEY: secrets.TAILSCALE_API_KEY });
  assertNoSecretLeak(list, { TAILSCALE_API_KEY: secrets.TAILSCALE_API_KEY });
});

test('Tailscale：未找到设备与 401 错误归一', async () => {
  const { registry } = makeRegistry(
    { TAILSCALE_API_KEY: FAKE.tailscaleKey, TAILSCALE_TAILNET: FAKE.tailnet },
    {
      'GET api.tailscale.com/api/v2/tailnet/example.com/devices': { status: 401, body: { message: 'unauthorized' } },
    },
  );
  await assert.rejects(() => callTool(registry, 'connector_tailscale_list_devices', {}), /HTTP 401.*认证失败/s);

  const { registry: empty } = makeRegistry(
    { TAILSCALE_API_KEY: FAKE.tailscaleKey, TAILSCALE_TAILNET: FAKE.tailnet },
    { 'GET api.tailscale.com/api/v2/tailnet/example.com/devices': { status: 200, body: { devices: [] } } },
  );
  await assert.rejects(
    () => callTool(empty, 'connector_tailscale_get_device', { name: 'nope' }),
    /未找到设备/,
  );
  await assert.rejects(() => callTool(empty, 'connector_tailscale_get_device', {}), /device_id 或 name/);
});

// ---------------------------------------------------------------- Dropbox
test('Dropbox：未配置时 status/whoami 给出中文指引', async () => {
  const status = await byId('dropbox').status({ secrets: {} });
  assert.equal(status.configured, false);
  assert.match(status.detail, /DROPBOX_ACCESS_TOKEN/);

  const { registry, http } = makeRegistry({}, {});
  await assert.rejects(() => callTool(registry, 'connector_dropbox_whoami', {}), /缺少 DROPBOX_ACCESS_TOKEN/);
  assert.equal(http.calls.length, 0);
});

test('Dropbox：whoami 无参端点不发请求体，Bearer 认证', async () => {
  const secrets = { DROPBOX_ACCESS_TOKEN: FAKE.dropbox };
  const { registry, http } = makeRegistry(secrets, {
    'POST api.dropboxapi.com/2/users/get_current_account': {
      status: 200,
      body: {
        account_id: 'dbid:123',
        name: { display_name: 'Demo User' },
        email: 'demo@example.com',
        email_verified: true,
        country: 'US',
        account_type: { '.tag': 'basic' },
        team: null,
      },
    },
  });

  const whoami = await callTool(registry, 'connector_dropbox_whoami', {});
  assert.equal(whoami.display_name, 'Demo User');
  assert.equal(whoami.account_type, 'basic');
  assert.equal(http.calls[0].method, 'POST');
  assert.equal(http.calls[0].body, undefined);
  assert.equal(http.calls[0].headers.authorization, `Bearer ${FAKE.dropbox}`);
  assertNoSecretLeak(whoami, secrets);
});

test('Dropbox：list_folder 映射条目、支持 cursor 翻页', async () => {
  const secrets = { DROPBOX_ACCESS_TOKEN: FAKE.dropbox };
  const { registry, http } = makeRegistry(secrets, {
    'POST api.dropboxapi.com/2/files/list_folder': {
      status: 200,
      body: {
        entries: [
          { '.tag': 'file', name: 'a.txt', path_display: '/a.txt', id: 'id:1', size: 12, server_modified: '2024-01-01T00:00:00Z' },
          { '.tag': 'folder', name: 'dir', path_display: '/dir', id: 'id:2' },
        ],
        cursor: 'cur1',
        has_more: true,
      },
    },
    'POST api.dropboxapi.com/2/files/list_folder/continue': {
      status: 200,
      body: {
        entries: [{ '.tag': 'file', name: 'b.txt', path_display: '/b.txt', id: 'id:3', size: 34 }],
        cursor: 'cur2',
        has_more: false,
      },
    },
  });

  const first = await callTool(registry, 'connector_dropbox_list_folder', { path: '/', limit: 10 });
  assert.equal(first.count, 2);
  assert.equal(first.has_more, true);
  assert.equal(first.cursor, 'cur1');
  assert.equal(first.entries[0].tag, 'file');
  assert.equal(first.entries[1].path, '/dir');
  assert.deepEqual(JSON.parse(http.calls[0].body), { path: '/', recursive: false, limit: 10, include_deleted: false });

  const second = await callTool(registry, 'connector_dropbox_list_folder', { cursor: 'cur1' });
  assert.equal(second.count, 1);
  assert.equal(second.has_more, false);
  assert.equal(http.calls[1].pathname, '/2/files/list_folder/continue');
  assertNoSecretLeak(second, secrets);
});

test('Dropbox：search/get_metadata 映射，path 参数校验', async () => {
  const secrets = { DROPBOX_ACCESS_TOKEN: FAKE.dropbox };
  const { registry } = makeRegistry(secrets, {
    'POST api.dropboxapi.com/2/files/search_v2': {
      status: 200,
      body: {
        matches: [
          {
            match_type: { '.tag': 'filename' },
            metadata: { metadata: { '.tag': 'file', name: 'a.txt', path_display: '/a.txt', id: 'id:1', size: 12, server_modified: '2024-01-01T00:00:00Z' } },
          },
        ],
        has_more: false,
        cursor: null,
      },
    },
    'POST api.dropboxapi.com/2/files/get_metadata': {
      status: 200,
      body: { '.tag': 'file', name: 'a.txt', path_display: '/a.txt', id: 'id:1', size: 12, server_modified: '2024-01-01T00:00:00Z' },
    },
  });

  const found = await callTool(registry, 'connector_dropbox_search', { query: 'a' });
  assert.equal(found.count, 1);
  assert.equal(found.items[0].path, '/a.txt');
  assert.equal(found.items[0].match_type, 'filename');

  const meta = await callTool(registry, 'connector_dropbox_get_metadata', { path: '/a.txt' });
  assert.equal(meta.name, 'a.txt');
  assert.equal(meta.size, 12);

  await assert.rejects(() => callTool(registry, 'connector_dropbox_get_metadata', { path: 'no-slash' }), /必须以 \//);
  await assert.rejects(() => callTool(registry, 'connector_dropbox_get_metadata', {}), /path 参数必填/);
  assertNoSecretLeak(meta, secrets);
});

test('Dropbox：401 错误归一且不泄漏 token', async () => {
  const secrets = { DROPBOX_ACCESS_TOKEN: FAKE.dropbox };
  const { registry } = makeRegistry(secrets, {
    'POST api.dropboxapi.com/2/files/get_metadata': {
      status: 401,
      body: { error_summary: 'invalid_access_token/', error: { '.tag': 'invalid_access_token' } },
    },
  });
  await assert.rejects(
    () => callTool(registry, 'connector_dropbox_get_metadata', { path: '/a.txt' }),
    (err) => {
      assert.match(err.message, /HTTP 401/);
      assert.match(err.message, /认证失败/);
      assert.equal(err.message.includes(FAKE.dropbox), false);
      return true;
    },
  );
});

// ---------------------------------------------------------------- 百度网盘
test('百度网盘：无 token 时 status 未配置，whoami 明确报错', async () => {
  const status = await byId('baidu').status({ secrets: {} });
  assert.equal(status.configured, false);
  assert.match(status.detail, /BAIDU_ACCESS_TOKEN/);
  const whoami = byId('baidu').tools.find((tool) => tool.name === 'whoami');
  await assert.rejects(() => whoami.handler({}, { secrets: {} }), /BAIDU_ACCESS_TOKEN/);
});

test('百度网盘：whoami / list / quota 成功且不泄漏 token', async () => {
  const secrets = { BAIDU_ACCESS_TOKEN: FAKE.baidu };
  const { registry } = makeRegistry(secrets, {
    'GET pan.baidu.com/rest/2.0/xpan/nas': { status: 200, body: { errno: 0, baidu_name: '测试', netdisk_name: '测试盘', uk: 123, vip_type: 1 } },
    'GET pan.baidu.com/rest/2.0/xpan/file': { status: 200, body: { errno: 0, list: [{ fs_id: 1, server_filename: 'a.txt', path: '/a.txt', isdir: 0, size: 10, server_mtime: 1700000000 }] } },
    'GET pan.baidu.com/api/quota': { status: 200, body: { errno: 0, total: 100, used: 20, free: 80 } },
  });
  const who = await callTool(registry, 'connector_baidu_whoami');
  assert.equal(who.netdisk_name, '测试盘');
  const list = await callTool(registry, 'connector_baidu_list', { dir: '/' });
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].name, 'a.txt');
  const quota = await callTool(registry, 'connector_baidu_quota');
  assert.equal(quota.total, 100);
  assertNoSecretLeak(who, secrets);
  assertNoSecretLeak(list, secrets);
  assertNoSecretLeak(quota, secrets);
});

test('百度网盘：errno -6 映射为中文错误', async () => {
  const { registry } = makeRegistry({ BAIDU_ACCESS_TOKEN: FAKE.baidu }, {
    'GET pan.baidu.com/rest/2.0/xpan/nas': { status: 200, body: { errno: -6, errmsg: 'invalid token' } },
  });
  await assert.rejects(() => callTool(registry, 'connector_baidu_whoami'), /errno -6/);
});
