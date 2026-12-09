// provider 汇总：GitHub → Gitee → Tailscale → Dropbox → 百度网盘（国内优先扩展）。
// registry 与两个入口（DSH 插件 / MCP server）共用这一份数组。
import github from './github.js';
import gitee from './gitee.js';
import tailscale from './tailscale.js';
import dropbox from './dropbox.js';
import baidu from './baidu.js';

export const providers = Object.freeze([github, gitee, tailscale, dropbox, baidu]);

export default providers;
