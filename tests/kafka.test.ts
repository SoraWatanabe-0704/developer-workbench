import { it, expect, vi } from 'vitest'
import { checkQuery, matchesQuery, prettyJson, type KafkaRow } from '../src/shared/kafka'
import { browse, checkSend, cluster, groups, groupDetail, partitions, produce, kafkaOptions } from '../src/main/services/kafka'
import type { Connection, Environment } from '../src/shared/types'

const message = { topic: 'orders', format: 'json' as const, key: 'id-42', headers: { event: 'paid' }, value: '{"paid":true}' }

it('validates broker addresses and keeps TLS verification on', () => {
  const options = kafkaOptions({ kafkaBrokers: 'one:9092, two:9093', ssl: true, username: 'test', kafkaSasl: 'PLAIN' }, { password: 'fixture' })
  expect(options.bootstrapBrokers).toHaveLength(2)
  expect(options.tls?.rejectUnauthorized).toBe(true)
  expect(options.autocreateTopics).toBe(false)
  expect(() => kafkaOptions({ kafkaBrokers: 'bad:65536' }, {})).toThrow()
})

it('rejects production, internal topics and malformed payloads', () => {
  expect(() => checkSend(message, { isProduction: true } as Environment)).toThrow(/Production/)
  expect(() => checkSend(message, { type: 'production' } as Environment)).toThrow(/Production/)
  expect(() => checkSend({ ...message, topic: '__consumer_offsets' })).toThrow()
  expect(() => checkSend({ ...message, value: '{' })).toThrow()
  expect(() => checkSend({ ...message, value: 'x'.repeat(1048577) })).toThrow()
})

it('validates bounded queries and combines exact key, headers, JSON and content filters', () => {
  const q = { topic: 'orders', key: 'id-42', headers: message.headers, filter: { paid: true }, contains: 'paid' }
  const row: KafkaRow = { ...message, timestamp: 12, headers: [['event', 'other'], ['event', 'paid']], bytes: 30, truncated: false, offset: '0', partition: 0 }
  checkQuery({ ...q, offset: '9007199254740993' })
  expect(matchesQuery(q, row)).toBe(true)
  expect(matchesQuery(q, { ...row, key: 'other' })).toBe(false)
  expect(matchesQuery(q, { ...row, value: null })).toBe(false)
  expect(() => checkQuery({ ...q, offset: '-1' })).toThrow()
  expect(() => checkQuery({ ...q, filter: { id: Number.MAX_SAFE_INTEGER + 1 } })).toThrow(/precision/)
  expect(() => checkQuery({ ...q, limit: 5001 })).toThrow()
  expect(() => checkQuery({ ...q, partitions: [-1] })).toThrow()
})

it('keeps large numbers, escaped strings and duplicate keys intact when formatting JSON', () => {
  const raw = '{"id":9223372036854775807,"id":1.0500,"s":"a, {\\"}", "list":[true,{}]}'
  expect(prettyJson(raw)).toContain('9223372036854775807')
  expect(prettyJson(raw)).toContain('1.0500')
  expect(JSON.parse(prettyJson(raw))).toEqual(JSON.parse(raw))
  expect(prettyJson('plain')).toBe('plain')
})

if (process.env.WB_TEST_KAFKA) {
  it('reads a disposable multi-partition topic without joining a group and stops a live read', async () => {
    const { Admin } = await import('@platformatic/kafka')
    const config = { kafkaBrokers: process.env.WB_TEST_KAFKA }
    const target = { connection: { config } as Connection, secrets: {} }
    const admin = new Admin(kafkaOptions(config, {}))
    const topic = 'wb-test-' + crypto.randomUUID()
    const groupId = topic + '-group'
    await admin.createTopics({ topics: [topic], partitions: 2, replicas: 1 })
    try {
      expect((await cluster(target)).topics.some(t => t.name === topic)).toBe(true)
      const before = Date.now() - 1000
      const receipt = await produce(target, { ...message, topic, partition: 1 })
      expect(receipt).toMatchObject({ partition: 1, offset: '0' })
      expect((await partitions(target, topic))[1].end).toBe('1')
      const rows: KafkaRow[] = []
      const controller = new AbortController()
      const status = await browse(target, 'history', { topic, from: new Date(before).toISOString(), key: message.key,
        headers: message.headers, filter: { paid: true } }, false, controller.signal, p => rows.push(...p.rows))
      expect(status).toBe('done')
      expect(rows).toHaveLength(1)
      await produce(target, { ...message, topic, partition: 0 })
      await new Promise(resolve => setTimeout(resolve, 10))
      await produce(target, { ...message, topic, partition: 1, value: '{"latest":true}' })
      const recent: KafkaRow[] = []
      await browse(target, 'recent', { topic, latest: true, limit: 1 }, false, controller.signal, p => recent.push(...p.rows))
      expect(recent.map(r => r.value)).toEqual(['{"latest":true}'])
      const oldGroups = await groups(target)
      let ready!: () => void
      const opened = new Promise<void>(resolve => { ready = resolve })
      const live = browse(target, 'live', { topic }, true, controller.signal, p => {
        ready()
        if (p.rows.length) {
          rows.push(...p.rows)
          controller.abort()
        }
      })
      await Promise.race([opened, live])
      await produce(target, { topic, value: 'next', format: 'text', headers: {} })
      expect(await live).toBe('cancelled')
      expect(rows.map(r => r.value)).toEqual([message.value, 'next'])
      expect(await groups(target)).toEqual(oldGroups)
      // A freshly formatted broker may still be electing the internal offsets topic leaders.
      await vi.waitFor(() => admin.alterConsumerGroupOffsets({ groupId, topics: [{ name: topic, partitionOffsets: [{ partition: 1, offset: 0n }] }] }), { timeout: 5000 })
      const detail = await groupDetail(target, groupId)
      expect(detail.offsets[0].current).toBe('0')
      expect(Number(detail.offsets[0].lag)).toBeGreaterThan(0)
    } finally {
      await admin.deleteGroups({ groups: [groupId] }).catch(() => undefined)
      await admin.deleteTopics({ topics: [topic] })
      await admin.close()
    }
  })
}
