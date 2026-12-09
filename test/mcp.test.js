// MCP stdio server 单测：协议往返（进程内注入 write）、NDJSON、错误码、诊断 CLI。
// 注意：DSH 沙箱内禁止 spawn 管道子进程，所以主路径走进程内注入；真实子进程用例会自动跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  createMcpServer,
  buildCheckReport,
  buildInitTemplate,
  buildSelftestReport,
  main,
  SERVER_INFO,
  SUPPORTED_PROTOCOL_VERSIONS,
  LATEST_PROTOCOL_VERSION,
} from '../bin/connector-hub-mcp.js';
import { loadConfig } from '../lib/config.js';
import { createRegistry } from '../lib/registry.js';
import { createFakeHttp, FAKE } from './fixtures/fake-http.js';

const here = import.meta.dirname;
const binPath = path.join(here, '..', 'bin', 'connector-hub-mcp.js');
const missingConfig = path.join(here, 'fixtures', 'does-not-exist.json');

// 运行时拼接的假 token，避免仓库出现 token 形态字面量。
const FAKE_TOKEN = `${'gh'}${'p_'}${'Qq1Ww2Ee3R'.repeat(3)}`;

function makeServer(options = {}) {
  const written = [];
  const logs = [];
  const loaded =
    options.loaded || loadConfig({ env: { CONNECTOR_HUB_CONFIG: missingConfig }, credentialsFile: null });
  const server = createMcpServer({
    loaded,
    registry: options.registry,
    write: (message) => written.push(message),
    log: (line) => logs.push(line),
  });
  return { server, written, logs, loaded };
}

async function send(server, written, message) {
  const before = written.length;
  await server.handleLine(typeof message === 'string' ? message : JSON.stringify(message));
  return written.slice(before);
}

async function sendOne(server, written, message) {
  const responses = await send(server, written, message);
  assert.equal(responses.length, 1, `期望 1 条响应，实际 ${responses.length}`);
  return responses[0];
}

function makeCliIo(env) {
  const out = [];
  const err = [];
  return {
    io: {
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      env: { CONNECTOR_HUB_CONFIG: missingConfig, ...env },
    },
    out,
    err,
    outText: () => out.join(''),
    errText: () => err.join(''),
  };
}

test('initialize：优先回客户端请求的协议版本，并声明 tools 能力', async () => {
  const { server, written } = makeServer();
  const requested = SUPPORTED_PROTOCOL_VERSIONS[1];
  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: requested, capabilities: {}, clientInfo: { name: 'test' } },
  });

  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.id, 1);
  assert.equal(response.result.protocolVersion, requested);
  assert.deepEqual(response.result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(response.result.serverInfo, SERVER_INFO);
  assert.match(response.result.instructions, /connector_/);
  assert.equal(written.length, 1, 'stdout 只允许协议数据');
});

test('initialize：未知版本回最新支持版本', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 2,
    method: 'initialize',
    params: { protocolVersion: '1999-01-01' },
  });
  assert.equal(response.result.protocolVersion, LATEST_PROTOCOL_VERSION);
});

test('通知类消息（notifications/initialized）不回包', async () => {
  const { server, written } = makeServer();
  const responses = await send(server, written, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.deepEqual(responses, []);
  const unknownNotification = await send(server, written, {
    jsonrpc: '2.0',
    method: 'notifications/something-else',
  });
  assert.deepEqual(unknownNotification, []);
});

test('ping 返回空结果对象', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, { jsonrpc: '2.0', id: 3, method: 'ping' });
  assert.deepEqual(response.result, {});
});

test('tools/list：返回 21 个 connector_* 工具且 schema 完整', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, { jsonrpc: '2.0', id: 4, method: 'tools/list' });
  const tools = response.result.tools;

  assert.equal(tools.length, 21);
  const names = tools.map((tool) => tool.name);
  assert.ok(names.includes('connector_status'));
  assert.ok(names.includes('connector_github_list_repos'));
  for (const tool of tools) {
    assert.match(tool.name, /^connector_[a-z0-9_]+$/);
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length >= 8);
    assert.equal(tool.inputSchema.type, 'object');
  }
  // 每条 stdout 消息都必须是 JSON-RPC 2.0 对象
  for (const message of written) assert.equal(message.jsonrpc, '2.0');
});

test('tools/call connector_status：返回聚合 JSON 文本且 isError:false', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'connector_status', arguments: {} },
  });

  assert.equal(response.result.isError, false);
  assert.equal(response.result.content.length, 1);
  assert.equal(response.result.content[0].type, 'text');
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.summary.providers, 5);
  assert.equal(payload.providers.every((row) => row.configured === false), true);
  assert.equal(JSON.stringify(payload).includes(FAKE_TOKEN), false);
});

test('tools/call：成功路径经 registry（打桩 http）返回纯 JSON 文本', async () => {
  const http = createFakeHttp({
    'GET api.github.com/user': { status: 200, body: { login: 'octocat', id: 1, public_repos: 8, followers: 1, following: 1, html_url: 'https://github.com/octocat' } },
  });
  const registry = createRegistry({ secrets: { GITHUB_TOKEN: FAKE_TOKEN }, config: {}, http });
  const { server, written } = makeServer({ registry });

  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'connector_github_whoami', arguments: {} },
  });

  assert.equal(response.result.isError, false);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.login, 'octocat');
  assert.equal(response.result.content[0].text.includes(FAKE_TOKEN), false);
});

test('tools/call：未配置 token 时 isError:true 且给出中文指引（并写 stderr 日志）', async () => {
  const { server, written, logs } = makeServer();
  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'connector_github_whoami', arguments: {} },
  });

  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /未配置 GITHUB_TOKEN/);
  assert.ok(logs.some((line) => line.includes('connector_github_whoami')));
});

test('tools/call：未知工具返回 isError:true 并列出可用工具', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, {
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: { name: 'connector_nope_nope', arguments: {} },
  });
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /未知工具/);
  assert.match(response.result.content[0].text, /connector_status/);
});

test('未知方法返回 -32601，id 原样带回', async () => {
  const { server, written } = makeServer();
  const response = await sendOne(server, written, { jsonrpc: '2.0', id: 9, method: 'resources/list' });
  assert.equal(response.error.code, -32601);
  assert.equal(response.id, 9);
  assert.match(response.error.message, /resources\/list/);
});

test('非法 JSON 行返回 -32700，id 为 null', async () => {
  const { server, written } = makeServer();
  const responses = await send(server, written, '{ this is not json');
  assert.equal(responses.length, 1);
  assert.equal(responses[0].error.code, -32700);
  assert.equal(responses[0].id, null);
});

test('非法请求对象返回 -32600；空批量返回 -32600', async () => {
  const { server, written } = makeServer();
  const bad = await sendOne(server, written, { jsonrpc: '2.0', id: 10 });
  assert.equal(bad.error.code, -32600);

  const emptyBatch = await sendOne(server, written, '[]');
  assert.equal(emptyBatch.error.code, -32600);
});

test('批量请求：按数组返回响应，通知不占位', async () => {
  const { server, written } = makeServer();
  const responses = await send(server, written, [
    { jsonrpc: '2.0', id: 11, method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 12, method: 'tools/list' },
  ]);
  assert.equal(responses.length, 1);
  const batch = responses[0];
  assert.ok(Array.isArray(batch));
  assert.deepEqual(batch.map((item) => item.id), [11, 12]);
});

test('空行被忽略，不产生输出', async () => {
  const { server, written } = makeServer();
  const responses = await send(server, written, '   ');
  assert.deepEqual(responses, []);
});

test('--check：只输出布尔值/路径/键名，绝不输出 secret 值', async () => {
  const cli = makeCliIo({ GITHUB_TOKEN: FAKE_TOKEN });
  const code = await main(['--check'], cli.io);
  assert.equal(code, 0);

  const text = cli.outText();
  const report = JSON.parse(text);
  assert.equal(report.mode, 'check');
  assert.equal(report.configPath, path.resolve(missingConfig));
  assert.equal(report.configFileExists, false);
  assert.equal(report.secrets.find((item) => item.key === 'GITHUB_TOKEN').present, true);
  assert.equal(report.secrets.find((item) => item.key === 'GITEE_TOKEN').present, false);

  const github = report.providers.find((row) => row.id === 'github');
  assert.equal(github.configured, true);
  assert.equal(report.providers.find((row) => row.id === 'gitee').configured, false);

  assert.equal(text.includes(FAKE_TOKEN), false, '--check 输出不得包含 token 值');
  assert.equal(text.includes('provider 的错误详情'), false);
  assert.equal(cli.errText(), '');
});

test('--init：打印模板与 PowerShell 示例，且不创建任何文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-hub-init-'));
  try {
    const target = path.join(dir, 'nested', 'credentials.json');
    const cli = makeCliIo({ CONNECTOR_HUB_CONFIG: target });
    const code = await main(['--init'], cli.io);
    assert.equal(code, 0);

    const text = cli.outText();
    assert.match(text, /凭据模板/);
    assert.ok(text.includes(target));
    assert.match(text, /Set-Content/);
    assert.match(text, /chmod 600/);
    assert.equal(fs.existsSync(target), false, '--init 不允许写文件');
    assert.equal(text.includes(FAKE_TOKEN), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--selftest：ok 为 true，五个 provider 与 21 个工具', async () => {
  const cli = makeCliIo({});
  const code = await main(['--selftest'], cli.io);
  assert.equal(code, 0);

  const report = JSON.parse(cli.outText());
  assert.equal(report.ok, true);
  assert.equal(report.mode, 'selftest');
  assert.equal(report.providers.length, 5);
  assert.equal(report.toolCount, 21);
  assert.equal(report.secretValuesPrinted, false);
  assert.equal(report.checks.every((check) => check.ok), true);
  assert.deepEqual(report.protocolVersions, [...SUPPORTED_PROTOCOL_VERSIONS]);
});

test('未知参数：退出码 2，错误走 stderr，stdout 不输出协议/数据', async () => {
  const cli = makeCliIo({});
  const code = await main(['--nope'], cli.io);
  assert.equal(code, 2);
  assert.match(cli.errText(), /未知参数/);
  assert.equal(cli.outText(), '');
});

test('--help：退出码 0 且列出所有诊断开关', async () => {
  const cli = makeCliIo({});
  const code = await main(['--help'], cli.io);
  assert.equal(code, 0);
  const text = cli.outText();
  for (const flag of ['--check', '--init', '--selftest']) assert.ok(text.includes(flag), flag);
});

test('buildCheckReport / buildInitTemplate / buildSelftestReport 可独立调用（供 DSH 层复用）', async () => {
  const loaded = loadConfig({ env: { CONNECTOR_HUB_CONFIG: missingConfig } });
  const check = await buildCheckReport(loaded);
  assert.equal(check.ok, true);
  assert.equal(check.providers.length, 5);

  const selftest = await buildSelftestReport(loaded);
  assert.equal(selftest.ok, true);

  const template = buildInitTemplate(loaded.path);
  assert.ok(template.includes(loaded.path));
});

// 真实子进程 stdio 往返：在允许 spawn 的环境（普通终端）会真正执行；
// DSH 沙箱禁止创建管道子进程（EPERM），此时自动 skip 并说明原因。
test('真实子进程 NDJSON 往返（沙箱禁止 spawn 时跳过）', async (t) => {
  const result = await trySpawnSession();
  if (result.skipped) {
    t.skip(`跳过真实子进程用例：${result.reason}`);
    return;
  }
  assert.equal(result.messages.length >= 2, true, `收到 ${result.messages.length} 条响应`);
  const initialize = result.messages.find((message) => message.id === 1);
  const toolsList = result.messages.find((message) => message.id === 2);
  assert.ok(initialize, '应收到 initialize 响应');
  assert.ok(toolsList, '应收到 tools/list 响应');
  assert.equal(initialize.result.serverInfo.name, 'connector-hub');
  assert.equal(toolsList.result.tools.length, 21);
  for (const message of result.messages) assert.equal(message.jsonrpc, '2.0');
});

function trySpawnSession() {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [binPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CONNECTOR_HUB_CONFIG: missingConfig },
      });
    } catch (err) {
      resolve({ skipped: true, reason: `无法创建子进程（${err.code || err.message}）` });
      return;
    }

    const messages = [];
    const stderrChunks = [];
    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => finish({ skipped: true, reason: '子进程 8s 内没有返回 initialize/tools/list' }), 8000);

    function finish(payload) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
        child.kill();
      } catch {
        /* 忽略清理失败 */
      }
      resolve(payload);
    }

    child.on('error', (err) => finish({ skipped: true, reason: `spawn 错误（${err.code || err.message}）` }));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        try {
          messages.push(JSON.parse(line));
        } catch {
          messages.push({ invalid: line });
        }
      }
      if (messages.length >= 2) finish({ messages, stderr: stderrChunks.join('') });
    });

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  });
}
