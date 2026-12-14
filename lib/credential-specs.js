// 连接器凭据声明（M25 P0）：GitHub 先支持 PAT，Device Flow 留 P1。
export const CREDENTIAL_SPECS = Object.freeze({
  github: Object.freeze({
    connectorId: 'github',
    displayName: 'GitHub',
    credentialMode: 'ephemeral',
    usage: '读取仓库、Issue 或代码搜索结果，完成本次 Agent 任务。',
    fields: [
      {
        key: 'GITHUB_TOKEN',
        label: 'GitHub Personal Access Token',
        type: 'password',
        secret: true,
        required: true,
        placeholder: 'ghp_... 或 github_pat_...',
      },
    ],
    invalidPatterns: [/HTTP 401/, /Bad credentials/i],
  }),
})

export function specFor(connectorId) {
  return CREDENTIAL_SPECS[String(connectorId || '')] || null
}
