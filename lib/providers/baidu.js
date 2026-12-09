// 百度网盘连接器：官方 OpenAPI（xpan），只读工具；Access Token 放查询参数是官方要求。
// 不做上传/下载/删除，避免把写权限带进只读聚合器。
import { redact } from '../http.js';

const API = 'https://pan.baidu.com/rest/2.0/xpan';
const QUOTA_API = 'https://pan.baidu.com/api/quota';
const TOKEN_KEY = 'BAIDU_ACCESS_TOKEN';
const API_DOCS = 'https://pan.baidu.com/union/doc/';

const MISSING_HINT =
  '缺少 BAIDU_ACCESS_TOKEN：请在 https://pan.baidu.com/union/ 创建应用并完成 OAuth 授权，' +
  '把 access_token 写入 BAIDU_ACCESS_TOKEN。';

const ERRNO_HINT = Object.freeze({
  '-6': 'access_token 无效或已过期',
  '-7': '权限不足或应用未获得网盘权限',
  31066: '文件或目录不存在',
  2: '参数错误',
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

function query(ctx, path, params) {
  const token = needToken(ctx);
  const search = new URLSearchParams(Object.assign({}, params, { access_token: token }));
  return API + path + '?' + search.toString();
}

function dirOf(value) {
  const raw = typeof value === 'string' && value.trim() !== '' ? value.trim() : '/';
  if (!raw.startsWith('/')) throw new Error('dir 必须以 / 开头（根目录用 /）');
  if (raw.length > 500) throw new Error('dir 过长（上限 500 字符）');
  if (/[\u0000-\u001f]/.test(raw)) throw new Error('dir 包含非法控制字符');
  return raw;
}

function intArg(value, fallback, min, max) {
  const num = Number.isInteger(value) ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const out = Math.trunc(num);
  return Math.min(max, Math.max(min, out));
}

async function get(ctx, url, what) {
  const res = await ctx.http(url, { method: 'GET' });
  let body = null;
  try {
    body = res.json();
  } catch (error) {
    body = null;
  }
  if (body !== null && typeof body === 'object' && body.errno !== undefined && body.errno !== 0) {
    const errno = String(body.errno);
    const hint = ERRNO_HINT[errno] || (body.errmsg ? String(body.errmsg) : '未知错误');
    throw new Error(redact('百度网盘' + what + '失败（errno ' + errno + '）：' + hint));
  }
  if (res.status !== 200) {
    throw new Error(redact('百度网盘' + what + '失败（HTTP ' + res.status + '）'));
  }
  return body;
}

function mapItem(item) {
  if (item === null || typeof item !== 'object') return null;
  return {
    fs_id: item.fs_id ?? null,
    name: item.server_filename ?? null,
    path: item.path ?? null,
    is_dir: item.isdir === 1 || item.isdir === true,
    size: item.size ?? null,
    modified: item.server_mtime ?? null,
    md5: item.md5 ?? null,
  };
}

async function whoami(_args, ctx) {
  const body = await get(ctx, query(ctx, '/nas', { method: 'uinfo' }), '查询账号');
  return {
    baidu_name: body.baidu_name ?? null,
    netdisk_name: body.netdisk_name ?? null,
    uk: body.uk ?? null,
    vip_type: body.vip_type ?? null,
  };
}

async function quota(_args, ctx) {
  const token = needToken(ctx)
  const url = QUOTA_API + '?access_token=' + encodeURIComponent(token) + '&checkfree=1&checkexpire=1'
  const body = await get(ctx, url, '查询容量');
  return {
    total: body.total ?? null,
    used: body.used ?? null,
    free: body.free ?? null,
    expire: body.expire ?? null,
  };
}

async function list(args, ctx) {
  const dir = dirOf(args?.dir);
  const start = intArg(args?.start, 0, 0, 100000);
  const limit = intArg(args?.limit, 100, 1, 1000);
  const order = ['name', 'time', 'size'].includes(args?.order) ? args.order : 'name';
  const desc = args?.desc === 1 || args?.desc === true ? 1 : 0;
  const body = await get(ctx, query(ctx, '/file', { method: 'list', dir, start, limit, order, desc }), '列出目录');
  const entries = Array.isArray(body.list) ? body.list.map(mapItem).filter(Boolean) : [];
  return { dir, count: entries.length, entries };
}

async function search(args, ctx) {
  const key = typeof args?.key === 'string' ? args.key.trim() : '';
  if (key === '') throw new Error('key 参数必填（搜索关键词）');
  if (key.length > 100) throw new Error('key 过长（上限 100 字符）');
  const dir = dirOf(args?.dir);
  const page = intArg(args?.page, 1, 1, 100);
  const num = intArg(args?.num, 20, 1, 100);
  const body = await get(ctx, query(ctx, '/file', { method: 'search', key, dir, recursion: 1, page, num }), '搜索文件');
  const entries = Array.isArray(body.list) ? body.list.map(mapItem).filter(Boolean) : [];
  return { key, dir, page, count: entries.length, entries };
}

export default {
  id: 'baidu',
  title: '百度网盘',
  requiredSecrets: [TOKEN_KEY],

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
        detail: '已配置 BAIDU_ACCESS_TOKEN；status 不做联网探测，调用工具即可验证。',
        api: API,
        docs: API_DOCS,
      };
    } catch (err) {
      return {
        configured: false,
        reachable: null,
        probed: false,
        mode: 'error',
        detail: 'status 检查异常：' + redact(err?.message),
        api: API,
      };
    }
  },

  tools: [
    {
      name: 'whoami',
      description: '查询当前 BAIDU_ACCESS_TOKEN 对应的百度网盘账号（昵称、uk、会员类型）。只读。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: whoami,
    },
    {
      name: 'quota',
      description: '查询百度网盘容量（总量、已用、剩余、到期时间）。只读。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: quota,
    },
    {
      name: 'list',
      description: '列出百度网盘目录（根目录传 dir:"/"），返回文件/目录条目。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: '目录路径，以 / 开头；默认 /' },
          start: { type: 'integer', minimum: 0, maximum: 100000, description: '起始偏移，默认 0' },
          limit: { type: 'integer', minimum: 1, maximum: 1000, description: '每页条数，默认 100' },
          order: { type: 'string', enum: ['name', 'time', 'size'], description: '排序字段，默认 name' },
          desc: { type: 'integer', enum: [0, 1], description: '0 升序 / 1 降序，默认 0' },
        },
        additionalProperties: false,
      },
      handler: list,
    },
    {
      name: 'search',
      description: '在百度网盘内按关键词搜索文件（可指定目录）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: '搜索关键词' },
          dir: { type: 'string', description: '限定目录，默认 /' },
          page: { type: 'integer', minimum: 1, maximum: 100, description: '页码，默认 1' },
          num: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数，默认 20' },
        },
        required: ['key'],
        additionalProperties: false,
      },
      handler: search,
    },
  ],
};
