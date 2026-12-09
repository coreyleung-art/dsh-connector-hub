// 资源查询结果解析：JSON 列表/包装对象/纯文本回退/截断。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseResources } from '../lib/product-resources.js'

test('Lambda 列表：解析出名称/运行时/更新时间', () => {
  const stdout = JSON.stringify({ Functions: [
    { FunctionName: 'api', Runtime: 'nodejs20.x', LastModified: '2026-11-01T10:00:00Z' },
    { FunctionName: 'worker', Runtime: 'python3.12', LastModified: '2026-10-30T08:00:00Z' },
  ] })
  const parsed = parseResources('lambda-list', stdout)
  assert.equal(parsed.title, 'Lambda 函数')
  assert.deepEqual(parsed.columns.map((column) => column.key), ['name', 'runtime', 'updated'])
  assert.equal(parsed.rows[0].name, 'api')
  assert.equal(parsed.rows[1].runtime, 'python3.12')
})

test('tccli 包装对象：自动解包 Response.InstanceSet', () => {
  const stdout = JSON.stringify({ Response: { InstanceSet: [
    { InstanceId: 'lhins-123', InstanceName: 'web-1', InstanceStatus: 'RUNNING' },
  ], TotalCount: 1 } })
  const parsed = parseResources('lighthouse', stdout)
  assert.equal(parsed.title, 'Lighthouse 实例')
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].name, 'web-1')
  assert.equal(parsed.rows[0].status, 'RUNNING')
})

test('纯文本：回退为输出行，不丢内容', () => {
  const parsed = parseResources('run-list', 'api\nworker\n')
  assert.equal(parsed.columns[0].key, 'line')
  assert.deepEqual(parsed.rows.map((row) => row.line), ['api', 'worker'])
})

test('空输出返回 null；超过 50 行标记截断', () => {
  assert.equal(parseResources('s3-ls', '   '), null)
  const lines = Array.from({ length: 60 }, (_, index) => 'bucket-' + String(index)).join('\n')
  const parsed = parseResources('s3-ls', lines)
  assert.equal(parsed.rows.length, 50)
  assert.equal(parsed.truncated, true)
})
