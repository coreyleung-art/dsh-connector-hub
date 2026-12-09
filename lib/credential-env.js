// 凭据环境文件（M24）：把凭据写成 0600 的 env 文件，patch 只引用文件路径。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const ENV_DIR = path.join(os.homedir(), '.connector-hub', 'env')

/** 将凭据写成 KEY=VALUE 的 env 文件（0600），返回路径。 */
export function writeEnvFile(scope, values, dir) {
  const targetDir = dir || ENV_DIR
  const safe = String(scope || 'default').replace(/[^a-zA-Z0-9._-]/g, '_')
  const file = path.join(targetDir, safe + '.env')
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 })
  const lines = []
  for (const [key, value] of Object.entries(values || {})) {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) continue
    const text = String(value === undefined || value === null ? '' : value)
    if (text === '') continue
    lines.push(key + '=' + text.replace(/\r?\n/g, ''))
  }
  fs.writeFileSync(file, lines.join('\n') + (lines.length > 0 ? '\n' : ''), { encoding: 'utf8', mode: 0o600 })
  try { fs.chmodSync(file, 0o600) } catch (error) { void error }
  return file
}

/** 读取 env 文件为对象；文件不存在返回空对象。 */
export function readEnvFile(file) {
  const out = {}
  try {
    if (!fs.existsSync(file)) return out
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) continue
      const index = trimmed.indexOf('=')
      if (index <= 0) continue
      out[trimmed.slice(0, index)] = trimmed.slice(index + 1)
    }
  } catch (error) {
    return out
  }
  return out
}

/** 目录里的 env 文件清单（只返回文件名/存在，不返回值）。 */
export function listEnvFiles(dir) {
  const target = dir || ENV_DIR
  try {
    return fs.readdirSync(target).filter(function (name) { return name.endsWith('.env') }).map(function (name) {
      return { name: name, path: path.join(target, name) }
    })
  } catch (error) {
    return []
  }
}
