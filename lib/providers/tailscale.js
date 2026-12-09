// Tailscale 连接器：官方 API https://api.tailscale.com/api/v2。
// 端点只有常量表中的一条（tailnet devices），tailnet 名做严格白名单校验后再编码进 path。
import { redact } from '../http.js';

const API = 'https://api.tailscale.com/api/v2';
const KEY_NAME = 'TAILSCALE_API_KEY';
const TAILNET_NAME = 'TAILSCALE_TAILNET';
const API_DOCS = 'https://tailscale.com/kb/1101/api';

// tailnet 可以是域名（example.com）或邮箱（user@example.com），不允许斜杠/协议/空白。
const TAILNET_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,252}$/;

const MISSING_HINT =
  '缺少 TAILSCALE_API_KEY/TAILSCALE_TAILNET：请在 Tailscale 管理台 Settings → Keys 创建 API key，' +
  '并设置环境变量 TAILSCALE_API_KEY 与 TAILSCALE_TAILNET（例如 example.com 或 user@example.com）。';

function keyOf(ctx) {
  const value = ctx?.secrets?.[KEY_NAME];
  return typeof value === 'string' && value ? value : '';
}

function tailnetOf(ctx) {
  const value = ctx?.secrets?.[TAILNET_NAME];
  return typeof value === 'string' && value ? value.trim() : '';
}

function needCredentials(ctx) {
  const key = keyOf(ctx);
  const tailnet = tailnetOf(ctx);
  if (!key || !tailnet) throw new Error(MISSING_HINT);
  if (!TAILNET_RE.test(tailnet)) {
    throw new Error('TAILSCALE_TAILNET 格式不合法（示例：example.com 或 user@example.com，不要包含协议/斜杠）');
  }
  return { key, tailnet };
}

function devicesUrl(ctx) {
  const { tailnet } = needCredentials(ctx);
  return `${API}/tailnet/${encodeURIComponent(tailnet)}/devices`;
}

function authHeaders(ctx) {
  const { key } = needCredentials(ctx);
  return { authorization: `Bearer ${key}`, accept: 'application/json' };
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
    res.status === 401
      ? '（认证失败：TAILSCALE_API_KEY 无效或已吊销）'
      : res.status === 403
        ? '（权限不足：该 key 可能没有设备读取权限）'
        : res.status === 404
          ? '（tailnet 不存在或无权限）'
          : '';
  return new Error(`Tailscale ${what}失败（HTTP ${res.status}）${message ? `：${message}` : ''}${hint}`);
}

function intArg(value, fallback, min, max) {
  const num = Number.isInteger(value) ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const int = Math.trunc(num);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

/** 拉取设备列表（唯一端点）。 */
async function fetchDevices(ctx) {
  const res = await ctx.http(devicesUrl(ctx), { headers: authHeaders(ctx) });
  if (res.status !== 200) throw apiError(res, '读取设备列表');
  const body = res.json();
  const devices = Array.isArray(body?.devices) ? body.devices : [];
  return devices;
}

function mapDevice(device) {
  return {
    id: device.id ?? device.nodeId ?? null,
    name: device.name ?? null,
    hostname: device.hostname ?? null,
    user: device.user ?? null,
    os: device.os ?? null,
    online: Boolean(device.online),
    authorized: device.authorized === undefined ? null : Boolean(device.authorized),
    addresses: Array.isArray(device.addresses) ? device.addresses : [],
    tags: Array.isArray(device.tags) ? device.tags : [],
    last_seen: device.lastSeen ?? null,
    created: device.created ?? null,
  };
}

/** 概览：设备总数/在线数（工具名 status）。 */
async function statusTool(_args, ctx) {
  const { tailnet } = needCredentials(ctx);
  const devices = await fetchDevices(ctx);
  const online = devices.filter((device) => device.online).length;
  return {
    tailnet,
    device_count: devices.length,
    online_count: online,
    offline_count: devices.length - online,
    devices: devices.map((device) => ({
      name: device.name ?? null,
      hostname: device.hostname ?? null,
      os: device.os ?? null,
      online: Boolean(device.online),
      addresses: Array.isArray(device.addresses) ? device.addresses : [],
    })),
  };
}

/** 列出设备（可限制条数）。 */
async function listDevices(args, ctx) {
  const { tailnet } = needCredentials(ctx);
  const max = intArg(args?.max, 100, 1, 500);
  const devices = await fetchDevices(ctx);
  return {
    tailnet,
    total: devices.length,
    count: Math.min(devices.length, max),
    items: devices.slice(0, max).map(mapDevice),
  };
}

/** 设备 id 兼容带/不带前缀的写法（例如 "n1234CNTRL" 与 "1234CNTRL"）。 */
function idMatches(ids, value) {
  return ids.some((id) => id.endsWith(value) || value.endsWith(id));
}

/** 按设备 id 或名字在列表中定位一台设备（避免访问未在常量表中的额外端点）。 */
async function getDevice(args, ctx) {
  const deviceId = typeof args?.device_id === 'string' ? args.device_id.trim() : '';
  const name = typeof args?.name === 'string' ? args.name.trim() : '';
  if (!deviceId && !name) throw new Error('device_id 或 name 至少提供一个');

  const devices = await fetchDevices(ctx);
  const target = devices.find((device) => {
    const ids = [device.id, device.nodeId].filter(Boolean).map(String);
    const names = [device.name, device.hostname, String(device.name ?? '').split('.')[0]].filter(Boolean).map(String);
    if (deviceId) return ids.includes(deviceId) || idMatches(ids, deviceId);
    return names.some((n) => n.toLowerCase() === name.toLowerCase());
  });

  if (!target) {
    const hint = devices.length === 0 ? '（该 tailnet 下没有任何设备）' : `（当前共 ${devices.length} 台设备）`;
    throw new Error(`未找到设备：${deviceId || name}${hint}`);
  }
  return mapDevice(target);
}

export default {
  id: 'tailscale',
  title: 'Tailscale',
  requiredSecrets: [KEY_NAME, TAILNET_NAME],

  /** 永不抛错；不做联网探测。 */
  async status(ctx) {
    try {
      const missing = [KEY_NAME, TAILNET_NAME].filter((key) => !ctx?.secrets?.[key]);
      if (missing.length > 0) {
        return {
          configured: false,
          reachable: null,
          probed: false,
          mode: 'unconfigured',
          account: null,
          missing,
          detail: `${MISSING_HINT}（缺少：${missing.join('、')}）`,
          api: API,
          docs: API_DOCS,
        };
      }
      const tailnet = tailnetOf(ctx);
      if (!TAILNET_RE.test(tailnet)) {
        return {
          configured: false,
          reachable: null,
          probed: false,
          mode: 'invalid',
          account: null,
          detail: 'TAILSCALE_API_KEY 已配置，但 TAILSCALE_TAILNET 格式不合法（示例：example.com 或 user@example.com）',
          api: API,
          docs: API_DOCS,
        };
      }
      return {
        configured: true,
        reachable: null,
        probed: false,
        mode: 'token',
        account: tailnet,
        detail: `已配置 Tailscale（tailnet: ${tailnet}）；status 不做联网探测，调用 connector_tailscale_status 工具即可拉取设备概览。`,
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
      name: 'status',
      description: '拉取 Tailscale tailnet 的设备概览：设备总数、在线/离线数量与简要设备列表。只读。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: statusTool,
    },
    {
      name: 'list_devices',
      description: '列出 Tailscale tailnet 内的设备（默认最多 100 台，可用 max 调整到 500）。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          max: { type: 'integer', minimum: 1, maximum: 500, description: '最多返回多少台设备，默认 100' },
        },
        additionalProperties: false,
      },
      handler: listDevices,
    },
    {
      name: 'get_device',
      description: '按设备 id 或 name/hostname 查找单台 Tailscale 设备的详细信息。只读。',
      inputSchema: {
        type: 'object',
        properties: {
          device_id: { type: 'string', description: '设备 id（例如 n1234CNTRL），与 name 二选一' },
          name: { type: 'string', description: '设备名或 hostname，与 device_id 二选一' },
        },
        additionalProperties: false,
      },
      handler: getDevice,
    },
  ],
};
