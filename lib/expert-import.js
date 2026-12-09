/**
 * 专家库导入：把第三方角色数据集规范化为中枢专家格式。
 * 安全原则：只接受许可证白名单来源；文本只做展示/复制，不执行。
 */
import { createHash } from 'node:crypto'

export const LICENSE_ALLOWLIST = Object.freeze(['MIT', 'Apache-2.0', 'CC0-1.0'])

export const SOURCES = Object.freeze([
  {
    id: 'plexpt-zh',
    name: 'awesome-chatgpt-prompts-zh',
    repo: 'PlexPt/awesome-chatgpt-prompts-zh',
    license: 'MIT',
    url: 'https://github.com/PlexPt/awesome-chatgpt-prompts-zh',
    data_url: 'https://raw.githubusercontent.com/PlexPt/awesome-chatgpt-prompts-zh/main/prompts-zh.json',
    format: 'plexpt-json',
    note: '中文角色 Prompt 合集（124 条），可直接复制使用。',
  },
  {
    id: 'persona-skills',
    name: 'awesome-ai-persona-skills',
    repo: 'momozi1996/awesome-ai-persona-skills',
    license: 'MIT',
    url: 'https://github.com/momozi1996/awesome-ai-persona-skills',
    data_url: 'https://raw.githubusercontent.com/momozi1996/awesome-ai-persona-skills/main/persona-skills.md',
    format: 'markdown-list',
    note: '100+ 人格技能合集；格式为 Markdown，需人工挑选后再导入。',
  },
  {
    id: 'chatdev',
    name: 'ChatDev',
    repo: 'OpenBMB/ChatDev',
    license: 'Apache-2.0',
    url: 'https://github.com/OpenBMB/ChatDev',
    data_url: 'https://raw.githubusercontent.com/OpenBMB/ChatDev/chatdev1.0/CompanyConfig/Default/RoleConfig.json',
    format: 'chatdev-roles',
    note: '多智能体团队角色（CEO/CPO/CTO/程序员/审查员/测试等 9 个），Apache-2.0。',
  },
  {
    id: 'prompts-chat',
    name: 'prompts.chat（原 awesome-chatgpt-prompts）',
    repo: 'f/prompts.chat',
    license: 'NOASSERTION',
    url: 'https://github.com/f/prompts.chat',
    format: 'unknown',
    note: '体量最大（17 万星），但 LICENSE 为 Other/NOASSERTION，未确认可再分发，默认不导入。',
  },
])

export function findSource(id) {
  return SOURCES.find(function (source) { return source.id === String(id || '') }) || null
}

export function canImport(source) {
  return source !== null && LICENSE_ALLOWLIST.includes(String(source.license))
}

function slug(text, fallback) {
  const ascii = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const hash = createHash('sha256').update(String(text || '')).digest('hex').slice(0, 6)
  return (ascii === '' ? (fallback || 'role') : ascii) + '-' + hash
}

/** 规范化 PlexPt prompts-zh.json：[{act, prompt}] */
export function normalizePlexpt(raw, options = {}) {
  const source = findSource('plexpt-zh')
  if (canImport(source) !== true) throw new Error('来源许可证不在白名单：plexpt-zh')
  const limit = Number.isInteger(options.limit) ? options.limit : 200
  const minPrompt = Number.isInteger(options.minPrompt) ? options.minPrompt : 40
  const seen = new Set()
  const items = []
  if (!Array.isArray(raw)) throw new Error('数据格式错误：期望数组')
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const name = String(entry.act || '').trim()
    const prompt = String(entry.prompt || '').trim()
    if (name === '' || prompt.length < minPrompt) continue
    const key = prompt.replace(/\s+/g, ' ').slice(0, 200)
    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      id: 'community-plexpt-' + slug(name),
      name: name.slice(0, 40),
      tagline: prompt.replace(/\s+/g, ' ').slice(0, 28),
      description: prompt.replace(/\s+/g, ' ').slice(0, 90),
      tags: ['community'],
      prompt: prompt.slice(0, 4000),
      source: {
        id: source.id,
        name: source.name,
        repo: source.repo,
        license: source.license,
        url: source.url,
      },
    })
    if (items.length >= limit) break
  }
  return items
}

export const CHATDEV_ROLE_ZH = Object.freeze({
  'Chief Executive Officer': '首席执行官（CEO）',
  'Chief Product Officer': '首席产品官（CPO）',
  'Chief Technology Officer': '首席技术官（CTO）',
  'Chief Human Resource Officer': '首席人力资源官（CHRO）',
  'Chief Creative Officer': '首席创意官（CCO）',
  Counselor: '顾问',
  Programmer: '程序员',
  'Code Reviewer': '代码审查员',
  'Software Test Engineer': '软件测试工程师',
})

/** 规范化 ChatDev RoleConfig.json：{roleName: [prompt lines]} */
export function normalizeChatDev(raw, options = {}) {
  const source = findSource('chatdev')
  if (canImport(source) !== true) throw new Error('来源许可证不在白名单：chatdev')
  const minPrompt = Number.isInteger(options.minPrompt) ? options.minPrompt : 60
  const items = []
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('数据格式错误：期望对象')
  for (const [roleName, value] of Object.entries(raw)) {
    const original = (Array.isArray(value) ? value.join('\n\n') : String(value || ''))
      .replace(/\{chatdev_prompt\}/g, '')
      .replace(/\{task\}/g, '（用户任务）')
      .replace(/\{[a-z_]+\}/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (original.length < minPrompt) continue
    const zh = CHATDEV_ROLE_ZH[roleName] || roleName
    items.push({
      id: 'community-chatdev-' + slug(roleName),
      name: zh,
      tagline: 'ChatDev 团队角色 · ' + roleName,
      description: '多智能体协作团队中的「' + zh + '」角色设定',
      tags: ['community', 'team'],
      prompt: '你是 ChatDev 多智能体团队中的「' + zh + '」。以下为原始角色设定（英文），请按此角色工作。\n\n' + original.slice(0, 4000),
      source: {
        id: source.id,
        name: source.name,
        repo: source.repo,
        license: source.license,
        url: source.url,
      },
    })
  }
  return items
}

/** 合并内置与导入：按 prompt 去重，内置优先。 */
export function mergeExperts(builtin, imported) {
  const seen = new Set()
  const out = []
  for (const expert of (builtin || []).concat(imported || [])) {
    const key = String(expert.prompt || '').replace(/\s+/g, ' ').slice(0, 200)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    out.push(expert)
  }
  return out
}
