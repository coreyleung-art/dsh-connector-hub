// M7 通道事件：飞书 challenge/消息、Telegram 归一化与长轮询、收件箱上限。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendEvent, handleFeishu, normalizeTelegram, pollTelegramOnce, readEvents, setTelegramOffset, startTelegramPolling,
} from '../lib/channel-events.js'

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'chan-events-'))
  return { dir, file: join(dir, 'events.json') }
}

test('飞书：url_verification 回 challenge；token 不匹配拒绝', () => {
  const ok = handleFeishu({ type: 'url_verification', challenge: 'abc' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.challenge, 'abc')
  const bad = handleFeishu({ type: 'url_verification', token: 'wrong', challenge: 'abc' }, { verificationToken: 'right' })
  assert.equal(bad.status, 403)
})

test('飞书：消息事件归一化（文本截断、发送者/会话保留）', () => {
  const result = handleFeishu({
    header: { event_type: 'im.message.receive_v1', token: 't' },
    event: {
      sender: { sender_id: { open_id: 'ou_1' } },
      message: { chat_id: 'oc_1', content: JSON.stringify({ text: '你好 '.repeat(100) }) },
    },
  }, { verificationToken: 't' })
  assert.equal(result.status, 200)
  assert.equal(result.event.channel, 'feishu')
  assert.equal(result.event.chat_id, 'oc_1')
  assert.equal(result.event.sender, 'ou_1')
  assert.ok(result.event.text.length <= 200)
})

test('收件箱：只保留最近 50 条', () => {
  const { dir, file } = tempFile()
  try {
    for (let i = 0; i < 55; i += 1) appendEvent({ channel: 'telegram', kind: 'message', text: 'm' + i }, file)
    const data = readEvents(file)
    assert.equal(data.events.length, 50)
    assert.equal(data.events[0].text, 'm5')
    assert.equal(data.events[49].text, 'm54')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Telegram：update 归一化；pollTelegramOnce 推进 offset', async () => {
  assert.equal(normalizeTelegram({ update_id: 1 }), null)
  const event = normalizeTelegram({ update_id: 7, message: { text: 'hi', chat: { id: 123 }, from: { username: 'u' } } })
  assert.equal(event.chat_id, '123')
  assert.equal(event.sender, 'u')

  const fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, result: [{ update_id: 7 }, { update_id: 9 }] }) })
  const result = await pollTelegramOnce({ token: 't', offset: 5, fetchImpl })
  assert.equal(result.next_offset, 10)
  assert.equal(result.updates.length, 2)
})

test('Telegram：长轮询把事件写进收件箱，stop 后停止', async () => {
  const { dir, file } = tempFile()
  try {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, result: [{ update_id: 1, message: { text: 'ping', chat: { id: 1 }, from: { id: 2 } } }] }) })
    const stop = startTelegramPolling({ file, getToken: async () => 't', fetchImpl, intervalMs: 5 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    stop()
    const data = readEvents(file)
    assert.ok(data.events.length >= 1)
    assert.equal(data.events[0].channel, 'telegram')
    assert.equal(data.events[0].text, 'ping')
    assert.ok(data.telegram_offset >= 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Telegram offset 持久化', () => {
  const { dir, file } = tempFile()
  try {
    setTelegramOffset(42, file)
    assert.equal(readEvents(file).telegram_offset, 42)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
