// 推荐技能目录（M21）：只提供安装命令与仓库信息，不自动执行安装脚本。
export const SKILL_CATALOG = Object.freeze([
  {
    id: 'quarkclouddrive',
    name: '夸克网盘官方 Skill',
    name_en: 'Quark Drive Skill',
    repo: 'quark-clouddrive/quarkclouddrive_offical',
    license: 'Apache-2.0',
    stars: 78,
    summary: '上传/下载（断点续传）、分享转存、搜索、批量重命名、相册整理、AI 文件总结。',
    requires: ['Node.js >= 16'],
    install: 'git clone --depth 1 https://github.com/quark-clouddrive/quarkclouddrive_offical.git && bash quarkclouddrive_offical/skills/quarkclouddrive/scripts/install.sh',
    docs: 'https://github.com/quark-clouddrive/quarkclouddrive_offical',
    note: '官方安装脚本会下载 CLI 并引导浏览器登录；安装与登录都需要你确认。',
    tags: ['storage', 'quark', 'official'],
  },
])

export function findSkill(id) {
  return SKILL_CATALOG.find(function (entry) { return entry.id === String(id || '') }) || null
}

/** 交给 agent 的安装提示词：安装到全局 skills 目录并验证。 */
export function buildSkillInstallPrompt(skill) {
  return [
    '请帮我安装这个官方技能：「' + String(skill.name) + '」（' + String(skill.id) + '）。',
    '',
    '仓库：https://github.com/' + String(skill.repo),
    '许可证：' + String(skill.license),
    '要求：' + skill.requires.join('、'),
    '',
    '步骤：',
    '1) 先检查 Node.js 版本是否满足要求（依赖 tab 可见）；',
    '2) 把仓库克隆到临时目录，只运行 skills/' + String(skill.id) + '/scripts/install.sh；',
    '3) 安装目录必须是全局 skills 目录（~/.agents/skills/' + String(skill.id) + '），不要装到项目级目录；',
    '4) 脚本如果需要浏览器登录或交互，先停下来告诉我，不要代填账号密码；',
    '5) 安装后检查 SKILL.md 是否存在、技能是否被加载，并把结果告诉我。',
    '',
    '安装命令（供参考）：',
    '```bash',
    String(skill.install),
    '```',
    '',
    '不要在回复或日志里输出任何 token、cookie 或账号密码。',
  ].join('\n')
}
