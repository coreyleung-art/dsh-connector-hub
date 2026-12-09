// 安全公式引擎：求值、惰性分支、错误处理、无 eval。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateFormula, validateFormula } from '../lib/formula.js'

test('公式：算术/字符串/字段引用', () => {
  assert.deepEqual(evaluateFormula('1 + 2 * 3', {}), { ok: true, value: 7 })
  assert.equal(evaluateFormula('"a" + "b"', {}).value, 'ab')
  assert.equal(evaluateFormula('progress / 100', { progress: 50 }).value, 0.5)
  assert.equal(evaluateFormula('amount > 10 && status == "open"', { amount: 12, status: 'open' }).value, true)
})

test('公式：IF 惰性分支，不执行未选中分支', () => {
  assert.equal(evaluateFormula('IF(true, "ok", 1 / 0)', {}).value, 'ok')
  assert.equal(evaluateFormula('IF(false, 1 / 0, "safe")', {}).value, 'safe')
})

test('公式：DAYS / TODAY / CONCAT / LEN', () => {
  assert.equal(evaluateFormula('DAYS("2026-01-02", "2026-01-01")', {}).value, 1)
  assert.match(evaluateFormula('TODAY()', {}).value, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(evaluateFormula('CONCAT("a", "-", 1)', {}).value, 'a-1')
  assert.equal(evaluateFormula('LEN("hello")', {}).value, 5)
})

test('公式：错误返回 ok:false，不抛、不执行任意代码', () => {
  assert.equal(evaluateFormula('1 / 0', {}).ok, false)
  assert.equal(evaluateFormula('UNKNOWN(1)', {}).ok, false)
  assert.equal(evaluateFormula('process.exit(1)', {}).ok, false)
  assert.equal(validateFormula('IF(1, 2, 3)').ok, true)
  assert.equal(validateFormula('IF(1, 2').ok, false)
})
