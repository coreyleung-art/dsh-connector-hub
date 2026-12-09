// 产品目录：厂商树数据一致性 + 只读查询模板必须存在。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRODUCT_VENDORS, productCount } from '../lib/products.js'
import { CLI_CATALOG } from '../lib/toolkit.js'
import { COMMAND_TEMPLATES } from '../lib/scoped-exec.js'

test('产品目录：厂商/产品 id 唯一，中文名齐全', () => {
  const vendorIds = new Set()
  const productIds = new Set()
  for (const vendor of PRODUCT_VENDORS) {
    assert.ok(!vendorIds.has(vendor.id), '厂商 id 重复：' + vendor.id)
    vendorIds.add(vendor.id)
    assert.ok(vendor.name_zh.length > 0, vendor.id + ' 缺中文厂商名')
    assert.match(vendor.console_root, /^https:\/\//)
    for (const product of vendor.products) {
      assert.ok(!productIds.has(product.id), '产品 id 重复：' + product.id)
      productIds.add(product.id)
      assert.ok(product.name_zh.length > 0, product.id + ' 缺中文名')
      assert.match(product.console_url, /^https:\/\//)
    }
  }
  assert.equal(productCount(), productIds.size)
})

test('产品目录：CLI 必须在目录里，查询模板必须存在', () => {
  const cliIds = new Set(CLI_CATALOG.map((entry) => entry.id))
  for (const vendor of PRODUCT_VENDORS) {
    for (const product of vendor.products) {
      assert.ok(cliIds.has(product.cliBin), product.id + ' 的 CLI 不在目录：' + product.cliBin)
      if (product.query === undefined) continue
      const templates = COMMAND_TEMPLATES[product.query.vendor] || []
      const template = templates.find((item) => item.id === product.query.templateId)
      assert.ok(template, product.id + ' 查询模板不存在：' + product.query.vendor + '/' + product.query.templateId)
      assert.equal(template.write, false, product.id + ' 查询模板必须只读')
    }
  }
})
