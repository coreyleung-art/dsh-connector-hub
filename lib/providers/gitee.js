// Gitee 连接器：官方 API https://gitee.com/api/v5，认证用 query 参数 access_token。
// 注意：token 在 URL 里，所以错误消息只允许出现主机名/状态码，绝不回显 URL。
import { redact } from '../http.js';

const API = 'https://gitee.com/api/v5';
const TOKEN_KEY = 'GITEE_TOKEN';
const API_DOCS = 'https://gitee.com/profile/personal_access_tokens';

const MISSING_HINT =
  '缺少 GITEE_TOKEN：请访问 https://gitee.com/profile/personal_access_tokens 创建私人令牌，并设置环境变量 GITEE_TOKEN 或写入凭据文件。';

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function tokenOf(ctx) {
  const value = ctx?.secrets?.[TOKEN_KEY];
  return typeof value === 'string' && value ? value : '';
}

function needToken(ctx) {
  const token = tokenOf(ctx);
  if (!token) throw new Error(MISSING_HINT);
  return token;
}

/** 拼接 access_token（URL 只在本次请求内使用，不进入错误消息/返回值）。 */
function withToken(url, ctx) {
  const token = needToken(ctx);
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}access_token=${encodeURIComponent(token)}`;
}

function splitRepo(repo) {
  const raw = typeof repo === 'string' ? repo.trim() : '';
  if (!REPO_RE.test(raw)) throw new Error('repo 参数格式应为 owner/name，例如 "oschina/git-osc"');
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

function apiError(res, what) {
  let message = '';
  try {
    const body = res.json();
    if (body && typeof body.message === 'string') message = body.message;
    else if (body && typeof body.error === 'string') message = body.error;
  } catch {
    message = '';
  }
  message = redact(message); // 服务端回显里若带 token 形态串，先脱敏
  const hint =
    res.status === 401
      ? '（认证失败：GITEE_TOKEN 无效或已过期）'
      : res.status === 403
        ? '（权限不足或触发速率限制）'
        : res.status === 404
          ? '（资源不存在，或该仓库不是公开仓库）'
          : '';
  return new Error(`Gitee ${what}失败（HTTP ${res.status}）${message ? `：${message}` : ''}${hint}`);
}

/** 查询当前 Gitee 账号。 */
async function whoami(_args, ctx) {
  const res = await ctx.http(withToken(`${API}/user`, ctx), { headers: { accept: 'application/json' } });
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
  };
}

/** 列出当前账号的仓库。 */
async function listRepos(args, ctx) {
  const perPage = intArg(args?.per_page, 20, 1, 100);
  const page = intArg(args?.page, 1, 1, 1000);
  const sort = ['created', 'updated', 'pushed', 'full_name'].includes(args?.sort) ? args.sort : 'updated';
  const url = withToken(`${API}/user/repos?per_page=${perPage}&page=${page}&sort=${sort}`, ctx);

  const res = await ctx.http(url, { headers: { accept: 'application/json' } });
  if (res.status !== 200) throw apiError(res, '列出仓库');
  const list = res.json();
  if (!Array.isArray(list)) throw new Error('Gitee 返回格式异常（期望仓库数组）');

  return {
    page,
    per_page: perPage,
    count: list.length,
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

/** 读取单个仓库详情。 */
async function getRepo(args, ctx) {
  const { owner, name } = splitRepo(args?.repo);
  const url = withToken(`${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, ctx);
  const res = await ctx.http(url, { headers: { accept: 'application/json' } });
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
    license: repo.license ?? null,
    created_at: repo.created_at ?? null,
    updated_at: repo.updated_at ?? null,
    html_url: repo.html_url,
  };
}

/** 列出仓库 issue。 */
async function listIssues(args, ctx) {
  const { owner, name } = splitRepo(args?.repo);
  const perPage = intArg(args?.per_page, 20, 1, 100);
  const page = intArg(args?.page, 1, 1, 1000);
  const state = ['open', 'closed', 'all', 'progressing', 'rejected'].includes(args?.state) ? args.state : 'open';
  const url = withToken(
    `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues` +
      `?state=${encodeURIComponent(state)}&per_page=${perPage}&page=${page}`,
    ctx,
  );

  const res = await ctx.http(url, { headers: { accept: 'application/json' } });
  if (res.status !== 200) throw apiError(res, '列出 issue');
  const list = res.json();
  if (!Array.isArray(list)) throw new Error('Gitee 返回格式异常（期望 issue 数组）');

  return {
    repo: args.repo,
    state,
    page,
    per_page: perPage,
    count: list.length,
    items: list.map((issue) => ({
      number: issue.number,
      title: issue.title,
      state: issue.state,
      user: issue.user && issue.user.login ? issue.user.login : null,
      labels: Array.isArray(issue.labels) ? issue.labels.map((label) => label.name) : [],
      comments: issue.comments,
      created_at: issue.created_at ?? null,
      updated_at: issue.updated_at ?? null,
      html_url: issue.html_url,
    })),
  };
}

export default {
  id: 'gitee',
  title: 'Gitee',
  requiredSecrets: [TOKEN_KEY],

  /** 永不抛错；不做联网探测。 */
  async status(ctx) {
    try {
      if (!tokenOf(ctx)) {
        return {
          configured: false,
          reachable: null,
          probed: false,
          mode: 'unconfigured',
          account: null,
          detail: MISSING_HINT,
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
        detail: '已配置 GITEE_TOKEN：认证模式；status 不做联网探测，调用工具即可验证连通性。',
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
      description: '查询当前 GITEE_TOKEN 对应的 Gitee 账号信息。只读。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: whoami,
    },
    {
      name: 'list_repos',
      description: '列出当前 Gitee 账号的仓库（需 GITEE_TOKEN）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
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
      description: '读取单个 Gitee 仓库的元信息（需 GITEE_TOKEN）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: '仓库全名 owner/name，例如 oschina/git-osc' },
        },
        required: ['repo'],
        additionalProperties: false,
      },
      handler: getRepo,
    },
    {
      name: 'list_issues',
      description: '列出 Gitee 仓库的 issue（需 GITEE_TOKEN）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: '仓库全名 owner/name' },
          state: {
            type: 'string',
            enum: ['open', 'closed', 'all', 'progressing', 'rejected'],
            description: '状态，默认 open',
          },
          per_page: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 20' },
          page: { type: 'integer', minimum: 1, description: '页码，默认 1' },
        },
        required: ['repo'],
        additionalProperties: false,
      },
      handler: listIssues,
    },
  ],
};
