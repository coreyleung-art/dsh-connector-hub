// GitHub 连接器：有 token 走认证 API；无 token 时匿名只读公共 API（每小时 60 次）。
// 主机名固定为常量，repo 参数只允许 owner/name 形态，禁止拼 host。
import { redact } from '../http.js';

const API = 'https://api.github.com';
const TOKEN_KEY = 'GITHUB_TOKEN';
const API_DOCS = 'https://github.com/settings/tokens';

const ANONYMOUS_HINT =
  '未配置 GITHUB_TOKEN：当前匿名只读、每小时 60 次，仅能读取公共数据；配置 token 后可识别账号并提升到每小时 5000 次。';

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

function tokenOf(ctx) {
  const value = ctx?.secrets?.[TOKEN_KEY];
  return typeof value === 'string' && value ? value : '';
}

function authHeaders(ctx) {
  const headers = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  const token = tokenOf(ctx);
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

function splitRepo(repo) {
  const raw = typeof repo === 'string' ? repo.trim() : '';
  if (!REPO_RE.test(raw)) {
    throw new Error('repo 参数格式应为 owner/name，例如 "octocat/Hello-World"');
  }
  const [owner, name] = raw.split('/');
  return { owner, name };
}

function intArg(value, fallback, min, max) {
  const num = Number.isInteger(value) ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const int = Math.trunc(num);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

function repoParam(args) {
  const { owner, name } = splitRepo(args?.repo);
  return { owner, name, apiPath: `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` };
}

function apiError(res, what) {
  let message = '';
  try {
    const body = res.json();
    if (body && typeof body.message === 'string') message = body.message;
  } catch {
    message = '';
  }
  message = redact(message); // 服务端回显里若带 token 形态串，先脱敏
  const hint =
    res.status === 403 || res.status === 429
      ? '（可能触发速率限制：匿名每小时 60 次，配置 GITHUB_TOKEN 后为 5000 次）'
      : res.status === 401
        ? '（认证失败：请检查 GITHUB_TOKEN 是否有效/过期）'
        : '';
  return new Error(`GitHub ${what}失败（HTTP ${res.status}）${message ? `：${message}` : ''}${hint}`);
}

function rateInfo(res) {
  const remaining = res.headers['x-ratelimit-remaining'];
  const reset = res.headers['x-ratelimit-reset'];
  if (remaining === undefined && reset === undefined) return null;
  return {
    remaining: remaining === undefined ? null : Number(remaining),
    reset: reset === undefined ? null : Number(reset),
    limit: res.headers['x-ratelimit-limit'] === undefined ? null : Number(res.headers['x-ratelimit-limit']),
  };
}

/** 查询当前认证账号（匿名模式不可用）。 */
async function whoami(_args, ctx) {
  if (!tokenOf(ctx)) {
    throw new Error(
      `未配置 ${TOKEN_KEY}，匿名模式无法识别当前账号。请设置环境变量 ${TOKEN_KEY} 或写入凭据文件；` +
        '匿名模式仍可调用 list_repos（需传 owner）、get_repo、list_issues。',
    );
  }
  const res = await ctx.http(`${API}/user`, { headers: authHeaders(ctx) });
  if (res.status !== 200) throw apiError(res, '查询当前用户');
  const user = res.json();
  return {
    login: user.login,
    id: user.id,
    name: user.name ?? null,
    company: user.company ?? null,
    public_repos: user.public_repos,
    followers: user.followers,
    following: user.following,
    html_url: user.html_url,
    plan: user.plan && user.plan.name ? user.plan.name : null,
  };
}

/** 列出仓库：有 token 时列出自己可见的仓库；匿名时必须传 owner（公共仓库）。 */
async function listRepos(args, ctx) {
  const owner = typeof args?.owner === 'string' ? args.owner.trim() : '';
  const perPage = intArg(args?.per_page, 20, 1, 100);
  const page = intArg(args?.page, 1, 1, 1000);
  const sort = ['created', 'updated', 'pushed', 'full_name'].includes(args?.sort) ? args.sort : 'updated';
  const hasToken = Boolean(tokenOf(ctx));

  let url;
  if (owner) {
    if (!OWNER_RE.test(owner)) {
      throw new Error('owner 参数不合法（GitHub 用户名只含字母、数字、连字符，长度 1-39）');
    }
    url =
      `${API}/users/${encodeURIComponent(owner)}/repos` +
      `?per_page=${perPage}&page=${page}&sort=${sort}&direction=desc`;
  } else if (hasToken) {
    url =
      `${API}/user/repos?per_page=${perPage}&page=${page}&sort=${sort}&direction=desc` +
      '&affiliation=owner,collaborator,organization_member';
  } else {
    throw new Error(
      '匿名只读模式需要提供 owner 参数（例如 {"owner":"octocat"}）；未配置 GITHUB_TOKEN 时无法列出“当前账号”的仓库。',
    );
  }

  const res = await ctx.http(url, { headers: authHeaders(ctx) });
  if (res.status !== 200) throw apiError(res, '列出仓库');
  const list = res.json();
  if (!Array.isArray(list)) throw new Error('GitHub 返回格式异常（期望仓库数组）');

  return {
    mode: hasToken ? 'token' : 'anonymous',
    owner: owner || null,
    page,
    per_page: perPage,
    count: list.length,
    rate_limit: rateInfo(res),
    items: list.map((repo) => ({
      full_name: repo.full_name,
      private: Boolean(repo.private),
      description: repo.description ?? null,
      language: repo.language ?? null,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      open_issues: repo.open_issues_count,
      default_branch: repo.default_branch ?? null,
      updated_at: repo.updated_at ?? null,
      html_url: repo.html_url,
    })),
  };
}

/** 获取单个仓库详情。 */
async function getRepo(args, ctx) {
  const { apiPath } = repoParam(args);
  const res = await ctx.http(apiPath, { headers: authHeaders(ctx) });
  if (res.status !== 200) throw apiError(res, '读取仓库');
  const repo = res.json();
  return {
    full_name: repo.full_name,
    private: Boolean(repo.private),
    description: repo.description ?? null,
    language: repo.language ?? null,
    default_branch: repo.default_branch ?? null,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    open_issues: repo.open_issues_count,
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    license: repo.license && repo.license.spdx_id ? repo.license.spdx_id : null,
    created_at: repo.created_at ?? null,
    updated_at: repo.updated_at ?? null,
    html_url: repo.html_url,
    rate_limit: rateInfo(res),
  };
}

/** 列出仓库 issue（GitHub 的 issues 接口默认包含 PR，这里如实透出并标注）。 */
async function listIssues(args, ctx) {
  const { apiPath } = repoParam(args);
  const perPage = intArg(args?.per_page, 20, 1, 100);
  const page = intArg(args?.page, 1, 1, 1000);
  const state = ['open', 'closed', 'all'].includes(args?.state) ? args.state : 'open';
  const url = `${apiPath}/issues?state=${state}&per_page=${perPage}&page=${page}&sort=updated&direction=desc`;

  const res = await ctx.http(url, { headers: authHeaders(ctx) });
  if (res.status !== 200) throw apiError(res, '列出 issue');
  const list = res.json();
  if (!Array.isArray(list)) throw new Error('GitHub 返回格式异常（期望 issue 数组）');

  return {
    repo: args.repo,
    state,
    page,
    per_page: perPage,
    count: list.length,
    rate_limit: rateInfo(res),
    items: list.map((issue) => ({
      number: issue.number,
      title: issue.title,
      state: issue.state,
      is_pull_request: Boolean(issue.pull_request),
      user: issue.user && issue.user.login ? issue.user.login : null,
      labels: Array.isArray(issue.labels) ? issue.labels.map((label) => label.name) : [],
      comments: issue.comments,
      created_at: issue.created_at ?? null,
      updated_at: issue.updated_at ?? null,
      html_url: issue.html_url,
    })),
  };
}

/** 代码搜索（GitHub 要求认证）。 */
async function searchCode(args, ctx) {
  const query = typeof args?.q === 'string' ? args.q.trim() : '';
  if (!query) throw new Error('q 参数必填（例如 "repo:octocat/Hello-World addClass"）');
  if (query.length > 256) throw new Error('q 参数过长（上限 256 字符）');
  if (!tokenOf(ctx)) {
    throw new Error('GitHub 代码搜索需要认证：请配置 GITHUB_TOKEN（匿名模式不可用）。');
  }
  const perPage = intArg(args?.per_page, 20, 1, 100);
  const page = intArg(args?.page, 1, 1, 100);
  const url = `${API}/search/code?q=${encodeURIComponent(query)}&per_page=${perPage}&page=${page}`;

  const res = await ctx.http(url, {
    headers: { ...authHeaders(ctx), accept: 'application/vnd.github.text-match+json' },
  });
  if (res.status !== 200) throw apiError(res, '搜索代码');
  const body = res.json();
  const items = Array.isArray(body.items) ? body.items : [];
  return {
    total_count: body.total_count ?? items.length,
    incomplete_results: Boolean(body.incomplete_results),
    page,
    per_page: perPage,
    count: items.length,
    rate_limit: rateInfo(res),
    items: items.map((item) => ({
      name: item.name,
      path: item.path,
      repo: item.repository && item.repository.full_name ? item.repository.full_name : null,
      html_url: item.html_url,
    })),
  };
}

export default {
  id: 'github',
  title: 'GitHub',
  requiredSecrets: [TOKEN_KEY],

  /** 永不抛错；不做联网探测（避免激活插件/查看状态时卡网络）。 */
  async status(ctx) {
    try {
      if (!tokenOf(ctx)) {
        return {
          configured: false,
          reachable: null,
          probed: false,
          mode: 'anonymous',
          account: null,
          detail: ANONYMOUS_HINT,
          api: API,
          docs: API_DOCS,
        };
      }
      return {
        configured: true,
        reachable: null,
        probed: false,
        mode: 'token',
        account: null,
        detail: '已配置 GITHUB_TOKEN：认证模式，每小时 5000 次；status 不做联网探测，调用工具即可验证连通性。',
        api: API,
        docs: API_DOCS,
      };
    } catch (err) {
      return {
        configured: false,
        reachable: null,
        probed: false,
        mode: 'error',
        detail: `status 检查异常：${redact(err?.message)}`,
        api: API,
      };
    }
  },

  tools: [
    {
      name: 'whoami',
      description: '查询当前 GITHUB_TOKEN 对应的 GitHub 账号（登录名、公开仓库数等）。匿名模式会报错提示配置 token。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: whoami,
    },
    {
      name: 'list_repos',
      description:
        '列出仓库。已配置 token 且不传 owner 时列出当前账号可见仓库；匿名模式必须传 owner（如 octocat）读取该用户的公共仓库。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: 'GitHub 用户名（匿名模式必填），例如 octocat' },
          per_page: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 20' },
          page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
          sort: { type: 'string', enum: ['created', 'updated', 'pushed', 'full_name'], description: '排序字段，默认 updated' },
        },
        additionalProperties: false,
      },
      handler: listRepos,
    },
    {
      name: 'get_repo',
      description: '读取单个 GitHub 仓库的公开元信息（星标、主分支、许可证、话题等）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: '仓库全名 owner/name，例如 octocat/Hello-World' },
        },
        required: ['repo'],
        additionalProperties: false,
      },
      handler: getRepo,
    },
    {
      name: 'list_issues',
      description: '列出仓库的 issue（GitHub 该接口也会返回 PR，结果里用 is_pull_request 标注）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: '仓库全名 owner/name' },
          state: { type: 'string', enum: ['open', 'closed', 'all'], description: '状态，默认 open' },
          per_page: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 20' },
          page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
        },
        required: ['repo'],
        additionalProperties: false,
      },
      handler: listIssues,
    },
    {
      name: 'search_code',
      description: '在 GitHub 上按 GitHub 搜索语法检索代码（需要 GITHUB_TOKEN，匿名不可用）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          q: { type: 'string', description: '搜索表达式，例如 "repo:octocat/Hello-World addClass"' },
          per_page: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 20' },
          page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
        },
        required: ['q'],
        additionalProperties: false,
      },
      handler: searchCode,
    },
  ],
};
