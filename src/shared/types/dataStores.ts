// ---------------------------------- Redis ----------------------------------

export interface RedisKeyInfo {
  key: string
  type: string
  /** 秒；-1 永不过期 */
  ttl: number
}

export interface RedisScanResult {
  cursor: string
  keys: RedisKeyInfo[]
  done: boolean
  durationMs: number
}

export type RedisValuePayload =
  | { kind: 'string'; value: string }
  | { kind: 'hash'; entries: { field: string; value: string }[] }
  | { kind: 'list'; items: string[] }
  | { kind: 'set'; members: string[] }
  | { kind: 'zset'; members: { member: string; score: number }[] }
  | { kind: 'stream'; entries: { id: string; fields: [string, string][] }[] }
  | { kind: 'none' }

export interface RedisKeyDetail {
  key: string
  type: string
  ttl: number
  value: RedisValuePayload
  size?: number
  truncated?: boolean
}

export interface RedisCommandResult {
  id: string
  command: string
  ok: boolean
  value: unknown
  formatted: string
  type: string
  durationMs: number
  error?: string
  /** 危险命令需要二次确认 */
  needsConfirm?: boolean
  confirmReason?: string
  /** 是否被策略禁止 */
  blocked?: boolean
  blockReason?: string
}

// ------------------------------ Elasticsearch ------------------------------

export interface EsClusterInfo {
  ok: boolean
  clusterName: string
  version: string
  status: string
  nodes: number
  indices: number
  docs?: number
}

export interface EsIndexInfo {
  name: string
  health: string
  status: string
  docsCount: number
  storeSize: string
  primaryShards: number
  replicas: number
  uuid?: string
}

export interface EsIndexDetail {
  name: string
  settings: Record<string, unknown>
  mappings: Record<string, unknown>
  stats?: Record<string, unknown>
}

export interface EsSearchHit {
  _index: string
  _id: string
  _score: number | null
  _source: Record<string, unknown> | null
  highlight?: Record<string, unknown>
  sort?: unknown[]
}

export interface EsSearchResult {
  took: number
  timedOut: boolean
  total: number | null
  totalRelation?: string
  hits: EsSearchHit[]
  aggregations?: Record<string, unknown>
  raw: Record<string, unknown>
}

export interface EsDslRequest {
  connectionId: string
  index?: string
  dsl: string
  page?: number
  pageSize?: number
}

// ------------------------------ Redis analytics -----------------------------

export interface RedisSlowlogEntry {
  id: number
  timestamp: number
  durationUs: number
  command: string
  clientAddr: string
  clientName: string
}

export interface RedisBigKeyInfo {
  key: string
  type: string
  sizeBytes: number
  elements: number | null
  ttl: number
}

export interface RedisBigKeyResult {
  scanned: number
  sampled: boolean
  keys: RedisBigKeyInfo[]
  durationMs: number
}

export interface RedisClusterNodeInfo {
  id: string
  address: string
  flags: string[]
  masterId: string | null
  slots: string
  linkState: string
}

export interface RedisInfoResult {
  sections: { section: string; entries: { key: string; value: string }[] }[]
}

export interface RedisPubSubEvent {
  connectionId: string
  channel: string
  message: string
  ts: number
}

// ------------------------------ Elasticsearch -------------------------------

export interface EsIndexTemplateInfo {
  name: string
  indexPatterns: string[]
  priority?: number
  body: string
}

export interface EsAliasInfo {
  alias: string
  indices: string[]
  isWriteIndex?: boolean
}

export interface EsSnapshotRepoInfo {
  name: string
  type?: string
  settings?: Record<string, unknown>
}

export interface EsSnapshotInfo {
  name: string
  state?: string
  indices?: string[]
  startTime?: string | null
  endTime?: string | null
}
