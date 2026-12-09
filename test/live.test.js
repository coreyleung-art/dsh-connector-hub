// 真实外网冒烟测试（默认跳过，只手动跑）：
//   CONNECTOR_HUB_LIVE=1 node --test test/live.test.js
// 刻意不带任何 token：验证 GitHub 匿名只读链路（每小时 60 次）真的能拿到公共数据。
import test from 'node:test';
import assert from 'node:assert/strict';

import { createRegistry } from '../lib/registry.js';

const LIVE = process.env.CONNECTOR_HUB_LIVE === '1';
const SKIP = LIVE ? false : '默认跳过：设置 CONNECTOR_HUB_LIVE=1 才跑真实外网冒烟';

// 显式传空 secrets：即使机器上有 GITHUB_TOKEN 也强制走匿名链路。
const anonymousRegistry = () => createRegistry({ secrets: {}, config: {}, configPath: null });

function log(message) {
  // 走 stderr，避免污染任何 stdout 协议数据（本文件不跑 MCP server）。
  process.stderr.write(`[live] ${message}\n`);
}

test('GitHub：匿名 status 标注 anonymous 且 configured:false', { skip: SKIP }, async () => {
  const registry = anonymousRegistry();
  const status = await registry.status();
  const github = status.providers.find((row) => row.id === 'github');
  assert.equal(github.configured, false);
  assert.equal(github.mode, 'anonymous');
  assert.match(github.detail, /匿名只读/);
  log(`github.status=${JSON.stringify(github)}`);
});

test('GitHub：匿名 whoami 应给出中文报错（而不是崩溃）', { skip: SKIP }, async () => {
  const registry = anonymousRegistry();
  await assert.rejects(
    () => registry.findTool('connector_github_whoami').handler({}),
    (err) => {
      log(`whoami 预期失败：${err.message}`);
      assert.match(err.message, /未配置 GITHUB_TOKEN/);
      return true;
    },
  );
});

test('GitHub：匿名 list_repos(owner=octocat) 真实返回公共仓库', { skip: SKIP }, async () => {
  const registry = anonymousRegistry();
  const result = await registry.findTool('connector_github_list_repos').handler({ owner: 'octocat', per_page: 3 });

  assert.ok(Array.isArray(result.items));
  assert.ok(result.items.length > 0, 'GitHub 匿名请求应至少返回一个公共仓库');
  for (const item of result.items) {
    assert.match(String(item.full_name), /^[^/]+\/[^/]+$/);
  }
  log(
    'github.list_repos=' +
      JSON.stringify(
        {
          count: result.count,
          mode: result.mode,
          rate_limit: result.rate_limit,
          items: result.items.map((item) => ({
            full_name: item.full_name,
            stars: item.stars,
            language: item.language,
            private: item.private,
          })),
        },
        null,
        2,
      ),
  );
});

test('GitHub：匿名 get_repo(octocat/Hello-World) 真实返回仓库详情', { skip: SKIP }, async () => {
  const registry = anonymousRegistry();
  const repo = await registry.findTool('connector_github_get_repo').handler({ repo: 'octocat/Hello-World' });
  assert.equal(repo.full_name, 'octocat/Hello-World');
  assert.equal(repo.private, false);
  log(`github.get_repo=${JSON.stringify({ full_name: repo.full_name, stars: repo.stars, default_branch: repo.default_branch, license: repo.license })}`);
});
