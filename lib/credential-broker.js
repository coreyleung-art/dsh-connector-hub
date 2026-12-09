// 凭据 Broker（M25）：只在内存里等待用户输入，不落盘。
import { randomUUID } from 'node:crypto'

export function createCredentialBroker(options = {}) {
  const timeoutMs = Math.min(300000, Math.max(1000, Number(options.timeoutMs) || 120000))
  const pending = new Map()
  const emit = typeof options.onEvent === 'function' ? options.onEvent : function () {}

  function requestWithId(spec, options = {}) {
    if (pending.size >= 5) return { error: '同时最多 5 个凭据请求' }
    const id = randomUUID().slice(0, 8)
    const waitMs = Math.min(900000, Math.max(1000, Number(options.timeoutMs) || timeoutMs))
    const promise = new Promise(function (resolve, reject) {
      const timer = setTimeout(function () {
        pending.delete(id)
        emit('timeout', { id: id, spec: spec })
        reject(Object.assign(new Error('等待凭据输入超时'), { code: 'CREDENTIAL_TIMEOUT' }))
      }, waitMs)
      pending.set(id, {
        id: id,
        spec: spec,
        createdAt: new Date().toISOString(),
        resolve: function (values) { clearTimeout(timer); pending.delete(id); emit('submitted', { id: id, spec: spec }); resolve(values) },
        reject: function (error) { clearTimeout(timer); pending.delete(id); emit('cancelled', { id: id, spec: spec }); reject(error) },
      })
      emit('requested', { id: id, spec: spec })
    })
    promise.catch(function () {})
    return { id: id, promise: promise }
  }

  function request(spec) {
    const created = requestWithId(spec)
    if (created.error) return Promise.reject(Object.assign(new Error(created.error), { code: 'TOO_MANY_REQUESTS' }))
    return created.promise
  }

  /** 由 Host 侧直接完成（Device Flow 拿到 token 后调用），跳过表单校验。 */
  function resolve(id, values) {
    const entry = pending.get(String(id || ''))
    if (entry === undefined) return { ok: false, error: '请求不存在或已结束' }
    entry.resolve(values && typeof values === 'object' ? values : {})
    return { ok: true, request_id: entry.id }
  }

  function submit(id, values) {
    const entry = pending.get(String(id || ''))
    if (entry === undefined) return { ok: false, error: '请求不存在或已结束' }
    const fields = entry.spec && Array.isArray(entry.spec.fields) ? entry.spec.fields : []
    const clean = {}
    for (const field of fields) {
      const value = values && typeof values[field.key] === 'string' ? values[field.key] : ''
      if (field.required === true && value.trim() === '') return { ok: false, error: '请填写 ' + String(field.label || field.key) }
      if (value !== '') clean[field.key] = value
    }
    entry.resolve(clean)
    return { ok: true, request_id: entry.id }
  }

  function cancel(id) {
    const entry = pending.get(String(id || ''))
    if (entry === undefined) return { ok: false, error: '请求不存在或已结束' }
    entry.reject(Object.assign(new Error('用户取消了凭据输入'), { code: 'CREDENTIAL_CANCELLED' }))
    return { ok: true, request_id: entry.id }
  }

  function list() {
    return Array.from(pending.values()).map(function (entry) {
      return {
        id: entry.id,
        connector: String(entry.spec && entry.spec.connectorId || ''),
        displayName: String(entry.spec && entry.spec.displayName || ''),
        usage: String(entry.spec && entry.spec.usage || ''),
        fields: (entry.spec && entry.spec.fields || []).map(function (field) {
          return { key: field.key, label: field.label, type: field.type || 'password', placeholder: field.placeholder || '' }
        }),
        createdAt: entry.createdAt,
        device: entry.spec && entry.spec.device ? entry.spec.device : null,
      }
    })
  }

  function dispose() {
    for (const entry of pending.values()) {
      entry.reject(Object.assign(new Error('Broker 已关闭'), { code: 'CREDENTIAL_BROKER_CLOSED' }))
    }
    pending.clear()
  }

  return { request: request, requestWithId: requestWithId, resolve: resolve, submit: submit, cancel: cancel, list: list, dispose: dispose, timeoutMs: timeoutMs }
}
