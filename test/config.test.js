// config.js 单测：凭据优先级、缺失/损坏文件不抛错、只暴露布尔信息。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  loadConfig,
  defaultConfigPath,
  describeSecrets,
  SECRET_KEYS,
  CONFIG_ENV,
} from '../lib/config.js';

const here = import.meta.dirname;
const fixtures = path.join(here, 'fixtures');

// 运行时拼接的假 token（避免仓库里出现 token 形态字面量）。
const FAKE_TOKEN = `${'gh'}${'p_'}${'Zz9Yy8Xx7W'.repeat(3)}`;

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-config-'));
}

test('SECRET_KEYS 覆盖契约里的九个键', () => {
  assert.deepEqual([...SECRET_KEYS].sort(), [
    'BAIDU_ACCESS_TOKEN',
    'DROPBOX_ACCESS_TOKEN',
    'FLOWERCLAW_MCP_KEY',
    'FLOWERCLAW_PASSWORD',
    'FLOWERCLAW_USERNAME',
    'GITEE_TOKEN',
    'GITHUB_TOKEN',
    'TAILSCALE_API_KEY',
    'TAILSCALE_TAILNET',
  ]);
});

test('defaultConfigPath：CONNECTOR_HUB_CONFIG 优先，否则落到 ~/.connector-hub/credentials.json', () => {
  const custom = path.join(fixtures, 'credentials.json');
  assert.equal(defaultConfigPath({ [CONFIG_ENV]: custom }), path.resolve(custom));

  const fallback = defaultConfigPath({});
  assert.ok(fallback.endsWith(path.join('.connector-hub', 'credentials.json')), fallback);
});

test('凭据文件缺失：不抛错，视为未配置', () => {
  const dir = makeTempDir();
  try {
    const missing = path.join(dir, 'nope.json');
    const loaded = loadConfig({ env: {}, credentialsFile: missing });
    assert.equal(loaded.path, path.resolve(missing));
    assert.equal(loaded.exists, false);
    assert.equal(loaded.source, 'none');
    assert.deepEqual(loaded.secrets, {});
    assert.equal(loaded.parseError, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('凭据文件可读：secret 键进 secrets，其它键进 config', () => {
  const file = path.join(fixtures, 'credentials.json');
  const loaded = loadConfig({ env: {}, credentialsFile: file });

  assert.equal(loaded.exists, true);
  assert.equal(loaded.source, 'file');
  assert.equal(loaded.secrets.GITHUB_TOKEN, 'fake-github-token-for-tests');
  assert.equal(loaded.secrets.TAILSCALE_TAILNET, 'example.com');
  assert.equal(loaded.secrets.GITEE_TOKEN, undefined);
  assert.equal(loaded.config.note, '测试 fixture，不含任何真实凭据');
  assert.equal(loaded.parseError, null);
});

test('环境变量优先级高于文件，且只覆盖 secret 键', () => {
  const file = path.join(fixtures, 'credentials.json');
  const loaded = loadConfig({
    env: { GITHUB_TOKEN: FAKE_TOKEN, [CONFIG_ENV]: file },
    credentialsFile: file,
  });

  assert.equal(loaded.secrets.GITHUB_TOKEN, FAKE_TOKEN);
  assert.equal(loaded.secrets.TAILSCALE_TAILNET, 'example.com'); // 文件里的仍保留
  assert.equal(loaded.source, 'env');
});

test('凭据文件不是合法 JSON：不抛错，记录 parseError，不泄漏内容', () => {
  const file = path.join(fixtures, 'credentials-invalid.json');
  const loaded = loadConfig({ env: {}, credentialsFile: file });

  assert.equal(loaded.exists, true);
  assert.ok(typeof loaded.parseError === 'string' && loaded.parseError.includes('JSON'), loaded.parseError);
  assert.deepEqual(loaded.secrets, {});
  assert.equal(loaded.parseError.includes('broken-json-fixture'), false);
});

test('凭据路径是目录（不可读）：不抛错并给出 warning', () => {
  const dir = makeTempDir();
  try {
    const loaded = loadConfig({ env: {}, credentialsFile: dir });
    assert.equal(loaded.exists, false);
    assert.deepEqual(loaded.secrets, {});
    assert.ok(loaded.warnings.length >= 1);
    assert.ok(loaded.warnings[0].includes('不可读') || loaded.warnings[0].includes('EISDIR'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('describeSecrets 只输出布尔值，永不输出值', () => {
  const file = path.join(fixtures, 'credentials.json');
  const loaded = loadConfig({ env: {}, credentialsFile: file });
  const described = describeSecrets(loaded);

  assert.equal(described.length, SECRET_KEYS.length);
  for (const item of described) {
    assert.equal(typeof item.key, 'string');
    assert.equal(typeof item.present, 'boolean');
  }
  const github = described.find((item) => item.key === 'GITHUB_TOKEN');
  assert.equal(github.present, true);
  assert.equal(JSON.stringify(described).includes('fake-github-token-for-tests'), false);
});
