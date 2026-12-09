#!/usr/bin/env node
/**
 * 导入社区专家库：
 *  - PlexPt 中文 Prompt 合集（MIT，124 条）
 *  - ChatDev 多智能体角色（Apache-2.0，9 条）
 *
 * 用法：
 *   node tools/import-experts.mjs           # 读本地缓存 experts/_source-*.json
 *   node tools/import-experts.mjs --fetch   # 从 GitHub 重新下载后导入
 *
 * 输出 experts/imported.json；运行时由 expert-library 合并，不联网。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePlexpt, normalizeChatDev, SOURCES, canImport } from '../lib/expert-import.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outPath = join(root, 'experts', 'imported.json')
const fetchMode = process.argv.includes('--fetch')

const used = ['plexpt-zh', 'chatdev']
const sources = used.map(function (id) {
  const source = SOURCES.find((item) => item.id === id)
  if (source === undefined || canImport(source) !== true) {
    console.error('来源不可导入或不存在：' + id)
    process.exit(1)
  }
  return source
})

async function load(source) {
  const cachePath = join(root, 'experts', '_source-' + source.id + '.json')
  if (fetchMode) {
    const response = await fetch(source.data_url)
    if (!response.ok) throw new Error(source.id + ' 下载失败：HTTP ' + String(response.status))
    const text = await response.text()
    writeFileSync(cachePath, text, 'utf8')
    return text
  }
  return readFileSync(cachePath, 'utf8')
}

const plexpt = JSON.parse(await load(sources[0]))
const chatdev = JSON.parse(await load(sources[1]))
const items = normalizePlexpt(plexpt, { limit: 200 }).concat(normalizeChatDev(chatdev))

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify({
  fetched_at: new Date().toISOString(),
  sources: sources.map(function (source) {
    return {
      id: source.id,
      name: source.name,
      repo: source.repo,
      license: source.license,
      url: source.url,
      data_url: source.data_url,
      note: source.note,
    }
  }),
  count: items.length,
  items: items,
}, null, 2) + '\n', 'utf8')
console.log('已导入 ' + String(items.length) + ' 个社区专家 → ' + outPath)
