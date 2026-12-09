#!/usr/bin/env node
/**
 * 凭据注入运行器（M24）：从 0600 env 文件加载变量后启动 MCP/CLI。
 * patch 里只出现 env 文件路径，不出现值。
 *
 * 用法：node credential-runner.js --env-file ~/.connector-hub/env/baidu-netdisk.env -- netdisk-mcp-server
 */
import { spawn } from 'node:child_process'
import { readEnvFile } from '../lib/credential-env.js'

/** 把 args 里的 ${VAR} 替换成 env 值；未定义的保留原样。 */
export function expandArgs(args, env) {
  return (Array.isArray(args) ? args : []).map(function (arg) {
    return String(arg).replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, function (match, key) {
      return env && typeof env[key] === 'string' ? env[key] : match
    })
  })
}

function main() {
  const argv = process.argv.slice(2)
  const index = argv.indexOf('--env-file')
  const envFile = index >= 0 ? String(argv[index + 1] || '') : ''
  const separator = argv.indexOf('--')
  const command = separator >= 0 ? argv[separator + 1] : ''
  const args = separator >= 0 ? argv.slice(separator + 2) : []
  if (envFile === '' || command === '') {
    process.stderr.write('用法：credential-runner.js --env-file <file> -- <command> [args...]\n')
    process.exit(2)
  }
  const loaded = readEnvFile(envFile)
  if (Object.keys(loaded).length === 0) {
    process.stderr.write('[credential-runner] env 文件为空或不存在：' + envFile + '\n')
    process.exit(2)
  }
  const child = spawn(command, expandArgs(args, loaded), {
    stdio: 'inherit',
    env: Object.assign({}, process.env, loaded),
    windowsHide: true,
  })
  child.on('error', function (error) {
    process.stderr.write('[credential-runner] 启动失败：' + String(error && error.message ? error.message : error) + '\n')
    process.exit(1)
  })
  child.on('exit', function (code, signal) {
    process.exit(typeof code === 'number' ? code : (signal ? 1 : 0))
  })
}

if (process.argv[1] && /credential-runner\.js$/.test(String(process.argv[1]).replace(/\\/g, '/'))) {
  main()
}
