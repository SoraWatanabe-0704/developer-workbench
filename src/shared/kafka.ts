export interface KafkaCluster {
  id: string
  controller: number
  brokers: { id: number; host: string; port: number; rack: string | null }[]
  topics: { name: string; count: number; unhealthy: number }[]
}

export interface KafkaPartition {
  partition: number
  leader: number
  replicas: number[]
  isr: number[]
  start: string
  end: string
}

export interface KafkaGroup {
  id: string
  state: string
}

export interface KafkaGroupDetail {
  state: string
  members: { id: string; client: string; host: string; assignments: string[] }[]
  offsets: { topic: string; partition: number; current: string; end: string | null; lag: string | null }[]
}

export interface KafkaQuery {
  topic: string
  partitions?: number[]
  offset?: string
  from?: string
  to?: string
  latest?: boolean
  key?: string
  contains?: string
  headers?: Record<string, string>
  filter?: Record<string, string | number | boolean | null>
  limit?: number
}

export interface KafkaRow {
  partition: number
  offset: string
  timestamp: number
  key: string | null
  value: string | null
  headers: [string, string | null][]
  bytes: number
  truncated: boolean
}

export interface KafkaProgress {
  id: string
  scanned: number
  bytes: number
  matched: number
  rows: KafkaRow[]
}
export type KafkaStop = 'done' | 'cancelled' | 'limit' | 'timeout' | 'budget'

export interface KafkaSend {
  topic: string
  partition?: number
  key?: string
  value: string
  headers: Record<string, string>
  format: 'json' | 'text'
}
export interface KafkaReceipt {
  partition: number
  offset: string
  durationMs: number
}

export const MAX_SCAN = 10000
export const MAX_BYTES = 16 * 1024 * 1024
export const SCAN_TIMEOUT = 30000

export function parseBrokers(input?: string) {
  const addresses = input?.trim().split(/[\s,]+/) ?? []
  if (!addresses.length || addresses.length > 32) throw new Error('Expected 1–32 Kafka brokers')
  return addresses.map(address => {
    const match = /^(?:\[([a-fA-F0-9:]+)\]|([\w.-]+)):(\d{1,5})$/.exec(address)
    if (!match || !Number(match[3]) || Number(match[3]) > 65535) throw new Error('Expected broker host:port')
    return { host: match[1] || match[2], port: Number(match[3]) }
  })
}

export function checkTopic(topic: string): void {
  if (typeof topic !== 'string' || !/^[a-zA-Z0-9._-]{1,249}$/.test(topic) || topic === '.' || topic === '..') throw new Error('Invalid Kafka topic')
}

export function checkHeaders(input: unknown): asserts input is Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.entries(input).some(([key, value]) => !key || typeof value !== 'string')) {
    throw new Error('Headers must be a JSON object with string values')
  }
}

export function checkQuery(q: KafkaQuery): void {
  checkTopic(q.topic)
  const allowed = ['topic', 'partitions', 'offset', 'from', 'to', 'latest', 'key', 'contains', 'headers', 'filter', 'limit']
  const unknown = Object.keys(q).filter(k => !allowed.includes(k))
  if (unknown.length) throw new Error('Unknown query field: ' + unknown.join(', '))
  if (q.limit !== undefined && (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > 1000)) throw new Error('Limit must be 1–1000')
  if (q.partitions !== undefined && (!Array.isArray(q.partitions) || !q.partitions.length ||
    q.partitions.some(p => !Number.isInteger(p) || p < 0))) throw new Error('Invalid partitions')
  if (q.offset !== undefined && (typeof q.offset !== 'string' || !/^\d{1,19}$/.test(q.offset) ||
    BigInt(q.offset) > 9223372036854775807n)) throw new Error('Offset must be a non-negative int64 string')
  for (const time of [q.from, q.to]) {
    if (time !== undefined && (typeof time !== 'string' || !(Date.parse(time) >= 0))) throw new Error('Invalid timestamp')
  }
  if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to)) throw new Error('Invalid time range')
  if (q.latest !== undefined && typeof q.latest !== 'boolean') throw new Error('Invalid latest option')
  if (q.latest && (q.offset !== undefined || q.from || q.to)) throw new Error('Choose latest or an explicit range')
  for (const text of [q.key, q.contains]) if (text !== undefined && typeof text !== 'string') throw new Error('Invalid text filter')
  if (q.headers !== undefined) checkHeaders(q.headers)
  if (q.filter !== undefined && (!q.filter || typeof q.filter !== 'object' || Array.isArray(q.filter) ||
    Object.values(q.filter).some(v => v !== null && !['number', 'string', 'boolean'].includes(typeof v)))) {
    throw new Error('Filter must be a JSON object with scalar values')
  }
  if (q.filter && Object.values(q.filter).some(v => typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER))) {
    throw new Error('Numeric filter exceeds safe precision. Use the contains filter for large IDs.')
  }
}

export function matchesQuery(q: KafkaQuery, row: KafkaRow): boolean {
  if (q.from && row.timestamp < Date.parse(q.from) || q.to && row.timestamp > Date.parse(q.to)) return false
  if (q.key !== undefined && q.key !== row.key) return false
  if (q.contains && !row.value?.includes(q.contains)) return false
  if (q.headers && !Object.entries(q.headers).every(([k, v]) => row.headers.some(([key, val]) => k === key && v === val))) return false
  if (q.filter) {
    try {
      const data = JSON.parse(row.value ?? '')
      return !!data && typeof data === 'object' && Object.entries(q.filter).every(([k, v]) => Object.hasOwn(data, k) && data[k] === v)
    } catch { return false }
  }
  return true
}

// Only change whitespace outside strings. Round-tripping through JS numbers would corrupt int64 IDs.
export function prettyJson(text: string): string {
  try { JSON.parse(text) } catch { return text }
  let depth = 0, result = '', quoted = false, last = ''
  const newline = () => '\n' + '  '.repeat(depth)
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      result += c
      if (c === '\\') result += text[++i]
      else if (c === '"') quoted = false
      continue
    }
    if (/\s/.test(c)) continue
    const closing = c === ']' || c === '}'
    if (closing) depth--
    if (last === '[' || last === '{') {
      if (!closing) result += newline()
    } else if (closing || last === ',') result += newline()
    if (c === '[' || c === '{') depth++
    if (depth > 64 || result.length > 4 * 1024 * 1024) return text
    result += c === ':' ? ': ' : c
    quoted = c === '"'
    last = c
  }
  return result
}
