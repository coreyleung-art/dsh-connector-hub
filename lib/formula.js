// 安全公式子集：自研 tokenizer + Pratt/递归下降解析，不使用 eval/Function。
// 支持：字段引用、数字/字符串、+ - * /、比较、&& || !、IF/AND/OR/NOT/TODAY/DAYS/CONCAT/LEN。

export class FormulaError extends Error {
  constructor(message) {
    super(message)
    this.name = 'FormulaError'
  }
}

const FUNCTIONS = new Set(['IF', 'AND', 'OR', 'NOT', 'TODAY', 'DAYS', 'CONCAT', 'LEN'])

function tokenize(source) {
  const text = String(source || '')
  const tokens = []
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (/\s/.test(char)) { index += 1; continue }
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[index + 1] || ''))) {
      const match = /^[0-9]+(\.[0-9]+)?/.exec(text.slice(index))
      tokens.push({ type: 'number', value: Number(match[0]) })
      index += match[0].length
      continue
    }
    if (char === '"' || char === "'") {
      let value = ''
      let i = index + 1
      let closed = false
      while (i < text.length) {
        if (text[i] === '\\' && i + 1 < text.length) { value += text[i + 1]; i += 2; continue }
        if (text[i] === char) { closed = true; i += 1; break }
        value += text[i]
        i += 1
      }
      if (!closed) throw new FormulaError('字符串未闭合')
      tokens.push({ type: 'string', value: value })
      index = i
      continue
    }
    if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(index))
      tokens.push({ type: 'ident', value: match[0] })
      index += match[0].length
      continue
    }
    const two = text.slice(index, index + 2)
    if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||') {
      tokens.push({ type: 'op', value: two })
      index += 2
      continue
    }
    if ('+-*/<>!(),'.includes(char)) {
      tokens.push({ type: 'op', value: char })
      index += 1
      continue
    }
    throw new FormulaError('无法识别字符：' + char)
  }
  tokens.push({ type: 'eof' })
  return tokens
}

function parse(tokens) {
  let index = 0
  function peek() { return tokens[index] }
  function next() { return tokens[index++] }
  function expect(value) {
    const token = next()
    if (token.type !== 'op' || token.value !== value) throw new FormulaError('缺少 ' + value)
  }
  function parseOr() {
    let node = parseAnd()
    while (peek().type === 'op' && peek().value === '||') { next(); node = { type: 'binary', op: '||', left: node, right: parseAnd() } }
    return node
  }
  function parseAnd() {
    let node = parseEquality()
    while (peek().type === 'op' && peek().value === '&&') { next(); node = { type: 'binary', op: '&&', left: node, right: parseEquality() } }
    return node
  }
  function parseEquality() {
    let node = parseComparison()
    while (peek().type === 'op' && (peek().value === '==' || peek().value === '!=')) {
      const op = next().value
      node = { type: 'binary', op: op, left: node, right: parseComparison() }
    }
    return node
  }
  function parseComparison() {
    let node = parseAdditive()
    while (peek().type === 'op' && ['<', '<=', '>', '>='].includes(peek().value)) {
      const op = next().value
      node = { type: 'binary', op: op, left: node, right: parseAdditive() }
    }
    return node
  }
  function parseAdditive() {
    let node = parseMultiplicative()
    while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value
      node = { type: 'binary', op: op, left: node, right: parseMultiplicative() }
    }
    return node
  }
  function parseMultiplicative() {
    let node = parseUnary()
    while (peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = next().value
      node = { type: 'binary', op: op, left: node, right: parseUnary() }
    }
    return node
  }
  function parseUnary() {
    if (peek().type === 'op' && peek().value === '!') { next(); return { type: 'unary', op: '!', operand: parseUnary() } }
    if (peek().type === 'op' && peek().value === '-') { next(); return { type: 'unary', op: '-', operand: parseUnary() } }
    return parsePrimary()
  }
  function parsePrimary() {
    const token = next()
    if (token.type === 'number' || token.type === 'string') return { type: 'literal', value: token.value }
    if (token.type === 'ident') {
      const lower = token.value.toLowerCase()
      if (lower === 'true' || lower === 'false' || lower === 'null') {
        return { type: 'literal', value: lower === 'true' ? true : (lower === 'false' ? false : null) }
      }
      if (peek().type === 'op' && peek().value === '(') {
        next()
        const args = []
        if (!(peek().type === 'op' && peek().value === ')')) {
          for (;;) {
            args.push(parseOr())
            if (peek().type === 'op' && peek().value === ',') { next(); continue }
            break
          }
        }
        expect(')')
        if (!FUNCTIONS.has(token.value)) throw new FormulaError('未知函数：' + token.value)
        return { type: 'call', name: token.value, args: args }
      }
      return { type: 'field', key: token.value }
    }
    if (token.type === 'op' && token.value === '(') {
      const node = parseOr()
      expect(')')
      return node
    }
    throw new FormulaError('意外的 token：' + String(token.value || token.type))
  }
  const root = parseOr()
  if (peek().type !== 'eof') throw new FormulaError('公式结尾有多余内容')
  return root
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value)
  throw new FormulaError('需要数字')
}

function toText(value) {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}

function toDate(value) {
  if (value instanceof Date) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date
  }
  if (typeof value === 'number') return new Date(value)
  throw new FormulaError('需要日期')
}

function compare(op, left, right) {
  let a = left
  let b = right
  if (op === '==' || op === '!=') {
    const equal = toText(a) === toText(b)
    return op === '==' ? equal : !equal
  }
  if (typeof a === 'number' || typeof b === 'number') { a = toNumber(a); b = toNumber(b) } else { a = toText(a); b = toText(b) }
  if (op === '<') return a < b
  if (op === '<=') return a <= b
  if (op === '>') return a > b
  return a >= b
}

function evaluate(node, context) {
  if (node.type === 'literal') return node.value
  if (node.type === 'field') return context && context.values ? context.values[node.key] : undefined
  if (node.type === 'unary') {
    const value = evaluate(node.operand, context)
    return node.op === '!' ? !value : -toNumber(value)
  }
  if (node.type === 'binary') {
    if (node.op === '&&') return Boolean(evaluate(node.left, context)) && Boolean(evaluate(node.right, context))
    if (node.op === '||') return Boolean(evaluate(node.left, context)) || Boolean(evaluate(node.right, context))
    const left = evaluate(node.left, context)
    const right = evaluate(node.right, context)
    if (['==', '!=', '<', '<=', '>', '>='].includes(node.op)) return compare(node.op, left, right)
    if (node.op === '+') {
      if (typeof left === 'string' || typeof right === 'string') return toText(left) + toText(right)
      return toNumber(left) + toNumber(right)
    }
    if (node.op === '-') return toNumber(left) - toNumber(right)
    if (node.op === '*') return toNumber(left) * toNumber(right)
    if (node.op === '/') {
      const divisor = toNumber(right)
      if (divisor === 0) throw new FormulaError('除数为 0')
      return toNumber(left) / divisor
    }
  }
  if (node.type === 'call') {
    if (node.name === 'IF') {
      if (node.args.length !== 3) throw new FormulaError('IF 需要 3 个参数')
      return Boolean(evaluate(node.args[0], context)) ? evaluate(node.args[1], context) : evaluate(node.args[2], context)
    }
    if (node.name === 'AND') return node.args.every(function (arg) { return Boolean(evaluate(arg, context)) })
    if (node.name === 'OR') return node.args.some(function (arg) { return Boolean(evaluate(arg, context)) })
    if (node.name === 'NOT') return !Boolean(evaluate(node.args[0], context))
    if (node.name === 'TODAY') return new Date().toISOString().slice(0, 10)
    if (node.name === 'DAYS') {
      const a = toDate(evaluate(node.args[0], context))
      const b = toDate(evaluate(node.args[1], context))
      return Math.round((a.getTime() - b.getTime()) / 86400000)
    }
    if (node.name === 'CONCAT') return node.args.map(function (arg) { return toText(evaluate(arg, context)) }).join('')
    if (node.name === 'LEN') return toText(evaluate(node.args[0], context)).length
  }
  throw new FormulaError('无法求值')
}

/** 编译公式，返回 {ok, value} 或 {ok:false,error}；永不抛。 */
export function evaluateFormula(expression, values) {
  try {
    const ast = parse(tokenize(expression))
    return { ok: true, value: evaluate(ast, { values: values || {} }) }
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : '公式错误' }
  }
}

/** 供测试/校验：语法是否合法（不求值）。 */
export function validateFormula(expression) {
  try {
    parse(tokenize(expression))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : '公式错误' }
  }
}
