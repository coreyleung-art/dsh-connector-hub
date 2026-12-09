// Dropbox 连接器：官方 RPC https://api.dropboxapi.com/2/...，Bearer 认证，参数走 JSON body。
// 路径只允许以 / 开头的 Dropbox 逻辑路径（或空串表示根目录），不会进入 host。
import { redact } from '../http.js';

const API = 'https://api.dropboxapi.com/2';
const TOKEN_KEY = 'DROPBOX_ACCESS_TOKEN';
const API_DOCS = 'https://www.dropbox.com/developers/apps';

const MISSING_HINT =
  '缺少 DROPBOX_ACCESS_TOKEN：请在 https://www.dropbox.com/developers/apps 创建应用并生成 access token，' +
  '然后设置环境变量 DROPBOX_ACCESS_TOKEN 或写入凭据文件。';

const ENDPOINTS = Object.freeze({
  whoami: `${API}/users/get_current_account`,
  listFolder: `${API}/files/list_folder`,
  listFolderContinue: `${API}/files/list_folder/continue`,
  search: `${API}/files/search_v2`,
  getMetadata: `${API}/files/get_metadata`,
});

function tokenOf(ctx) {
  const value = ctx?.secrets?.[TOKEN_KEY];
  return typeof value === 'string' && value ? value : '';
}

function needToken(ctx) {
  const token = tokenOf(ctx);
  if (!token) throw new Error(MISSING_HINT);
  return token;
}

function headers(ctx) {
  return { authorization: `Bearer ${needToken(ctx)}`, 'content-type': 'application/json' };
}

function intArg(value, fallback, min, max) {
  const num = Number.isInteger(value) ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const int = Math.trunc(num);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

/** Dropbox 路径校验：空串（根）或以 / 开头，不含 NUL 与控制字符。 */
function dropboxPath(value, { required = false } = {}) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    if (required) throw new Error('path 参数必填（根目录用 ""，文件用 "/folder/name.ext"）');
    return '';
  }
  if (raw.length > 2000) throw new Error('path 参数过长（上限 2000 字符）');
  if (!raw.startsWith('/')) throw new Error('path 参数必须以 / 开头（根目录用 ""）');
  if (/[\u0000-\u001f]/.test(raw)) throw new Error('path 参数包含非法控制字符');
  return raw;
}

function apiError(res, what) {
  let summary = '';
  try {
    const body = res.json();
    if (body && typeof body.error_summary === 'string') summary = body.error_summary;
    else if (body && body.error && typeof body.error === 'object' && typeof body.error['.tag'] === 'string') {
      summary = body.error['.tag'];
    }
  } catch {
    summary = '';
  }
  summary = redact(summary); // 服务端回显里若带 token 形态串，先脱敏
  const hint =
    res.status === 401
      ? '（认证失败：DROPBOX_ACCESS_TOKEN 无效、过期或权限不足）'
      : res.status === 409
        ? '（请求被拒绝：路径不存在、类型不匹配或参数错误）'
        : res.status === 429
          ? '（触发速率限制，请稍后重试）'
          : '';
  return new Error(`Dropbox ${what}失败（HTTP ${res.status}）${summary ? `：${summary}` : ''}${hint}`);
}

/** 统一 RPC 调用；body 为 undefined 时不发送请求体（无参端点）。 */
async function rpc(ctx, url, body, what) {
  const init = { method: 'POST', headers: headers(ctx) };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await ctx.http(url, init);
  if (res.status !== 200) throw apiError(res, what);
  return res.json();
}

function mapEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    tag: entry['.tag'] ?? null,
    name: entry.name ?? null,
    path: entry.path_display ?? entry.path_lower ?? null,
    id: entry.id ?? null,
    size: entry.size ?? null,
    modified: entry.server_modified ?? entry.client_modified ?? null,
  };
}

/** 查询当前 Dropbox 账号。 */
async function whoami(_args, ctx) {
  const account = await rpc(ctx, ENDPOINTS.whoami, undefined, '查询当前账号');
  return {
    account_id: account.account_id ?? null,
    display_name: account.name && account.name.display_name ? account.name.display_name : null,
    email: account.email ?? null,
    email_verified: Boolean(account.email_verified),
    country: account.country ?? null,
    account_type: account.account_type && account.account_type['.tag'] ? account.account_type['.tag'] : null,
    team: account.team && account.team.name ? account.team.name : null,
  };
}

/** 列出目录（支持 cursor 翻页）。 */
async function listFolder(args, ctx) {
  const path = dropboxPath(args?.path);
  const cursor = typeof args?.cursor === 'string' ? args.cursor.trim() : '';
  const limit = intArg(args?.limit, 100, 1, 2000);

  const body = cursor
    ? { cursor }
    : { path, recursive: Boolean(args?.recursive), limit, include_deleted: false };
  const url = cursor ? ENDPOINTS.listFolderContinue : ENDPOINTS.listFolder;
  const result = await rpc(ctx, url, body, '列出目录');

  const entries = Array.isArray(result.entries) ? result.entries : [];
  return {
    path: cursor ? null : path,
    recursive: cursor ? null : Boolean(args?.recursive),
    count: entries.length,
    has_more: Boolean(result.has_more),
    cursor: result.cursor ?? null,
    entries: entries.map(mapEntry).filter(Boolean),
  };
}

/** 按关键词搜索文件/目录。 */
async function search(args, ctx) {
  const query = typeof args?.query === 'string' ? args.query.trim() : '';
  if (!query) throw new Error('query 参数必填（搜索关键词）');
  if (query.length > 1000) throw new Error('query 参数过长（上限 1000 字符）');

  const options = {
    path: dropboxPath(args?.path),
    max_results: intArg(args?.max_results, 20, 1, 100),
    file_status: 'active',
    filename_only: Boolean(args?.filename_only),
  };
  const body = { query, options, match_field_options: { include_highlights: false } };
  const result = await rpc(ctx, ENDPOINTS.search, body, '搜索文件');

  const matches = Array.isArray(result.matches) ? result.matches : [];
  return {
    query,
    count: matches.length,
    has_more: Boolean(result.has_more),
    cursor: result.cursor ?? null,
    items: matches
      .map((match) => {
        const meta = match?.metadata?.metadata ?? match?.metadata ?? null;
        const mapped = mapEntry(meta);
        if (!mapped) return null;
        return {
          ...mapped,
          match_type: match?.match_type?.['.tag'] ?? null,
        };
      })
      .filter(Boolean),
  };
}

/** 读取单个文件/目录的元数据。 */
async function getMetadata(args, ctx) {
  const path = dropboxPath(args?.path, { required: true });
  const result = await rpc(
    ctx,
    ENDPOINTS.getMetadata,
    { path, include_deleted: false, include_media_info: false },
    '读取元数据',
  );
  return { ...mapEntry(result) };
}

export default {
  id: 'dropbox',
  title: 'Dropbox',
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
        detail: '已配置 DROPBOX_ACCESS_TOKEN；status 不做联网探测，调用工具即可验证连通性。',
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
      description: '查询当前 DROPBOX_ACCESS_TOKEN 对应的 Dropbox 账号（显示名、邮箱、账号类型）。只读。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: whoami,
    },
    {
      name: 'list_folder',
      description:
        '列出 Dropbox 目录内容（根目录传 path:""）。返回 has_more/cursor，翻页时把 cursor 再传回来即可继续。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '目录路径，以 / 开头；根目录省略或传空字符串' },
          recursive: { type: 'boolean', description: '是否递归子目录，默认 false' },
          limit: { type: 'integer', minimum: 1, maximum: 2000, description: '每页条数，默认 100' },
          cursor: { type: 'string', description: '上一页返回的 cursor，用于继续翻页' },
        },
        additionalProperties: false,
      },
      handler: listFolder,
    },
    {
      name: 'search',
      description: '按关键词搜索 Dropbox 文件/目录，可限定起始目录。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词' },
          path: { type: 'string', description: '限定搜索范围的目录，以 / 开头；默认全盘' },
          max_results: { type: 'integer', minimum: 1, maximum: 100, description: '最多返回条数，默认 20' },
          filename_only: { type: 'boolean', description: '仅匹配文件名，默认 false（也匹配内容）' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      handler: search,
    },
    {
      name: 'get_metadata',
      description: '读取 Dropbox 单个文件或目录的元数据（大小、修改时间等）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件/目录路径，以 / 开头，例如 /documents/report.pdf' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      handler: getMetadata,
    },
  ],
};
