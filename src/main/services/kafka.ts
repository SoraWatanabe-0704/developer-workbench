import { isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Admin, BaseOptions, ClusterTopicMetadata, Consumer } from '@platformatic/kafka'
import type { Connection, ConnectionConfig, Environment } from '../../shared/types'
import {
  parseBrokers, checkHeaders, checkQuery, checkTopic, matchesQuery, MAX_BYTES, MAX_SCAN, SCAN_TIMEOUT,
  type KafkaCluster, type KafkaGroup, type KafkaGroupDetail, type KafkaPartition, type KafkaProgress,
  type KafkaQuery, type KafkaReceipt, type KafkaRow, type KafkaSend, type KafkaStop
} from '../../shared/kafka'

export interface KafkaTarget {
  connection: Connection
  secrets: Record<string, string>
}

export function kafkaOptions(config: ConnectionConfig, secrets: Record<string, string>): BaseOptions {
  const bootstrapBrokers = parseBrokers(config.kafkaBrokers)
  const options: BaseOptions = {
    clientId: 'developer-workbench', bootstrapBrokers, autocreateTopics: false,
    retries: 0, connectTimeout: 6000, requestTimeout: 10000, timeout: 12000
  }
  if (config.ssl) {
    options.tls = { rejectUnauthorized: true, ...(config.kafkaCa?.trim() ? { ca: config.kafkaCa.trim() } : {}) }
    options.tlsServerName = bootstrapBrokers.some(b => !isIP(b.host))
  }
  if (config.kafkaSasl) {
    if (!config.username?.trim() || !secrets.password) throw new Error('Kafka SASL credentials required')
    options.sasl = { mechanism: config.kafkaSasl, username: config.username.trim(), password: secrets.password }
  }
  return options
}

export function checkSend(request: KafkaSend, env?: Environment): void {
  if (env?.isProduction || env?.type === 'production') throw new Error('生产环境禁止发送 Kafka 消息 / Production sends disabled')
  checkTopic(request.topic)
  if (request.topic.startsWith('__')) throw new Error('Internal topic')
  if (request.partition !== undefined && (!Number.isInteger(request.partition) || request.partition < 0)) throw new Error('Invalid partition')
  if (typeof request.value !== 'string' || (request.key !== undefined && typeof request.key !== 'string') ||
    !['json', 'text'].includes(request.format)) throw new Error('Invalid Kafka message')
  checkHeaders(request.headers)
  if (Buffer.byteLength(request.value) + Buffer.byteLength(request.key ?? '') + Buffer.byteLength(JSON.stringify(request.headers)) > 1024 * 1024) {
    throw new Error('Message exceeds 1 MiB')
  }
  if (request.format === 'json') {
    try { JSON.parse(request.value) } catch { throw new Error('Invalid JSON body') }
  }
}

async function withAdmin<T>(target: KafkaTarget, fn: (admin: Admin) => Promise<T>): Promise<T> {
  const { Admin } = await import('@platformatic/kafka')
  const admin = new Admin(kafkaOptions(target.connection.config, target.secrets))
  try { return await fn(admin) } finally { await admin.close().catch(() => undefined) }
}

export async function cluster(target: KafkaTarget): Promise<KafkaCluster> {
  return withAdmin(target, async admin => {
    const names = await admin.listTopics()
    const meta = await admin.metadata({ topics: names, autocreateTopics: false })
    return {
      id: meta.id, controller: meta.controllerId,
      brokers: Array.from(meta.brokers, ([id, broker]) => ({ id, ...broker, rack: broker.rack ?? null })),
      topics: Array.from(meta.topics, ([name, topic]) => ({
        name, count: topic.partitionsCount,
        unhealthy: topic.partitions.filter(p => p.leader < 0 || p.isr.length < p.replicas.length).length
      })).sort((a, b) => a.name.localeCompare(b.name))
    }
  })
}

async function metadata(client: Admin | Consumer, name: string): Promise<ClusterTopicMetadata> {
  checkTopic(name)
  const result = (await client.metadata({ topics: [name], autocreateTopics: false })).topics.get(name)
  if (!result) throw new Error('Kafka topic unavailable')
  return result
}

export async function partitions(target: KafkaTarget, name: string): Promise<KafkaPartition[]> {
  return withAdmin(target, async admin => {
    const topic = await metadata(admin, name)
    const offsets = async (timestamp: bigint) => {
      const result = await admin.listOffsets({ topics: [{ name, partitions: topic.partitions.map((_, partitionIndex) => ({ partitionIndex, timestamp })) }] })
      return new Map(result[0]?.partitions.map(p => [p.partitionIndex, String(p.offset)]))
    }
    const start = await offsets(-2n)
    const end = await offsets(-1n)
    return topic.partitions.map(({ leader, isr, replicas }, partition) => ({
      partition, leader, isr, replicas, start: start.get(partition) ?? '—', end: end.get(partition) ?? '—'
    }))
  })
}

export function groups(target: KafkaTarget): Promise<KafkaGroup[]> {
  return withAdmin(target, async admin => Array.from(await admin.listGroups(), ([id, group]) => ({
    id, state: group.state
  })).sort((a, b) => a.id.localeCompare(b.id)))
}

export function groupDetail(target: KafkaTarget, id: string): Promise<KafkaGroupDetail> {
  return withAdmin(target, async admin => {
    const group = (await admin.describeGroups({ groups: [id] })).get(id)
    if (!group) throw new Error('Unknown group')
    const committed = (await admin.listConsumerGroupOffsets({ groups: [id] }))[0]?.topics ?? []
    const latest = committed.length ? await admin.listOffsets({ topics: committed.map(t => ({
      name: t.name, partitions: t.partitions.map(p => ({ partitionIndex: p.partitionIndex, timestamp: -1n }))
    })) }) : []
    const ends = new Map(latest.flatMap(t => t.partitions.map(p => [t.name + ':' + p.partitionIndex, p.offset] as const)))
    return {
      state: group.state,
      members: Array.from(group.members.values(), m => ({
        id: m.id, client: m.clientId, host: m.clientHost,
        assignments: Array.from(m.assignments?.values() ?? [], a => a.topic + ' [' + a.partitions.join(', ') + ']')
      })),
      offsets: committed.flatMap(t => t.partitions.map(p => {
        const end = ends.get(t.name + ':' + p.partitionIndex)
        const current = p.committedOffset
        return { topic: t.name, partition: p.partitionIndex, current: String(current), end: end?.toString() ?? null,
          lag: end === undefined || current < 0n || end < current ? null : String(end - current) }
      }))
    }
  })
}

export async function produce(target: KafkaTarget, request: KafkaSend): Promise<KafkaReceipt> {
  const start = Date.now()
  const { Producer } = await import('@platformatic/kafka')
  const producer = new Producer({ ...kafkaOptions(target.connection.config, target.secrets), idempotent: false, acks: -1 })
  try {
    const topic = (await producer.metadata({ topics: [request.topic], autocreateTopics: false })).topics.get(request.topic)
    if (!topic || request.partition !== undefined && request.partition >= topic.partitionsCount) throw new Error('Topic or partition unavailable')
    const result = await producer.send({ messages: [{
      topic: request.topic, partition: request.partition,
      key: request.key !== undefined ? Buffer.from(request.key) : undefined, value: Buffer.from(request.value),
      headers: new Map(Object.entries(request.headers).map(([k, v]) => [Buffer.from(k), Buffer.from(v)]))
    }] })
    const offset = result.offsets?.[0]
    if (!offset) throw new Error('No acknowledgement. Check the topic before retrying.')
    return { partition: offset.partition, offset: String(offset.offset), durationMs: Date.now() - start }
  } finally { await producer.close().catch(() => undefined) }
}

// Manual fetch requests only. No subscribe, group join, heartbeats or offset commits.
export async function browse(target: KafkaTarget, id: string, query: KafkaQuery, live: boolean, signal: AbortSignal,
  emit: (progress: KafkaProgress) => void): Promise<KafkaStop> {
  checkQuery(query)
  const { Consumer, IS_CONTROL } = await import('@platformatic/kafka')
  if (signal.aborted) return 'cancelled'
  const client = new Consumer({ ...kafkaOptions(target.connection.config, target.secrets), groupId: 'wb-preview-' + randomUUID() })
  let timedOut = false
  let closing: Promise<void> | undefined
  const close = () => { closing ??= client.close().catch(() => undefined) }
  const deadline = live ? undefined : setTimeout(() => { timedOut = true; close() }, SCAN_TIMEOUT)
  signal.addEventListener('abort', close, { once: true })
  let scanned = 0, bytes = 0, matched = 0
  let rows: KafkaRow[] = []
  const limit = query.limit ?? 100
  const latest = !live && query.latest
  let recent: KafkaRow[] = []
  // Keep the most recent candidates across leaders instead of filling the limit from partition zero.
  const flush = (final = false) => {
    if (latest) {
      recent = recent.concat(rows).sort((a, b) => b.timestamp - a.timestamp || a.partition - b.partition ||
        Number(BigInt(b.offset) - BigInt(a.offset))).slice(0, limit)
      rows = final ? recent : []
    }
    emit({ id, scanned, bytes, matched, rows })
    rows = []
  }
  try {
    const topic = await metadata(client, query.topic)
    const selected = query.partitions ? [...new Set(query.partitions)] : topic.partitions.map((_, i) => i)
    if (!selected.length || selected.some(i => !topic.partitions[i])) throw new Error('Unknown partition')
    const offsets = async (timestamp: bigint) => {
      const result = (await client.listOffsets({ topics: [query.topic], timestamp, isolationLevel: 1 })).get(query.topic)
      if (!result) throw new Error('Offsets unavailable')
      return result
    }
    const end = await offsets(-1n)
    const first = live ? end : await offsets(-2n)
    const from = !live && query.from ? await offsets(BigInt(Date.parse(query.from))) : null
    const cursor = selected.map(index => {
      let start = live ? end[index] : query.latest ? end[index] - BigInt(limit) : BigInt(query.offset ?? '0')
      if (from && from[index] < 0n) start = end[index]
      else if (from && from[index] > start) start = from[index]
      return { index, next: start < first[index] ? first[index] : start }
    })
    flush()
    while (!signal.aborted && !timedOut) {
      const active = cursor.filter(p => live || p.next < end[p.index])
      if (!active.length) return matched > limit ? 'limit' : 'done'
      const leaders = new Map<number, typeof active>()
      for (const p of active) {
        const node = topic.partitions[p.index].leader
        if (!leaders.has(node)) leaders.set(node, [])
        leaders.get(node)!.push(p)
      }
      for (const [node, targets] of leaders) {
        if (signal.aborted || timedOut) break
        const result = await client.fetch({
          node, maxWaitTime: live ? 400 : 150, minBytes: 1, maxBytes: 1024 * 1024, isolationLevel: 1,
          topics: [{ topicId: topic.id, partitions: targets.map(({ index, next }) => ({
            partition: index, fetchOffset: next, currentLeaderEpoch: -1, lastFetchedEpoch: -1, partitionMaxBytes: 512 * 1024
          })) }]
        })
        if (result.errorCode) throw new Error('Kafka fetch error ' + result.errorCode)
        for (const part of result.responses[0]?.partitions ?? []) {
          if (part.errorCode) throw new Error('Partition error ' + part.errorCode)
          const pos = targets.find(p => p.index === part.partitionIndex)!
          for (const batch of part.records ?? []) {
            const next = batch.firstOffset + BigInt(batch.lastOffsetDelta) + 1n
            if (!(batch.attributes & IS_CONTROL)) for (const record of batch.records) {
              const offset = batch.firstOffset + BigInt(record.offsetDelta)
              if (offset < pos.next || !live && offset >= end[pos.index]) continue
              if (!live && (scanned >= MAX_SCAN || bytes + record.length > MAX_BYTES)) return 'budget'
              bytes += record.length
              scanned++
              const row: KafkaRow = {
                partition: pos.index, offset: String(offset), timestamp: Number(batch.firstTimestamp + record.timestampDelta),
                key: record.key?.toString() ?? null, value: record.value?.toString() ?? null,
                headers: record.headers.map(([k, v]) => [k?.toString() ?? '', v?.toString() ?? null]),
                bytes: record.length, truncated: false
              }
              if (!matchesQuery(query, row)) continue
              if (record.length > 256 * 1024 || row.headers.length > 100) {
                row.truncated = true
                row.value = row.value?.slice(0, 128 * 1024) ?? null
                row.key = row.key?.slice(0, 4096) ?? null
                row.headers = row.headers.slice(0, 100).map(([k, v]) => [k.slice(0, 128), v?.slice(0, 512) ?? null])
              }
              rows.push(row)
              matched++
              if (!live && !latest && matched >= limit) return 'limit'
              if (rows.length >= 200) flush()
            }
            if (next > pos.next) pos.next = next
          }
        }
        flush()
      }
      if (live && !signal.aborted) await sleep(200, undefined, { signal })
    }
    return timedOut ? 'timeout' : 'cancelled'
  } catch (error) {
    if (timedOut) return 'timeout'
    if (signal.aborted) return 'cancelled'
    throw error
  } finally {
    clearTimeout(deadline)
    signal.removeEventListener('abort', close)
    close()
    if (rows.length || recent.length) flush(true)
    await closing
  }
}
