import { mask } from './studio'
import type { Connection, ConnectionConfig } from './types'

export interface Profile {
  id: string
  name: string
  url: string
  api: 'v1' | 'v3'
  environmentId: string | null
  sshId: string
  project: string
  namespace: string
  hasAuth?: boolean
}
export interface Origin {
  profileId: string
  namespace: string
  group: string
  dataId: string
}
export type NacosAction = 'namespaces' | 'list' | 'read' | 'history' | 'version' | 'services' | 'instances' | 'publish'
export interface Query extends Origin {
  action: NacosAction
  page?: number
  version?: string
  before?: string
  content?: string
  type?: string
}
export interface ConfigItem {
  dataId: string
  group: string
  type?: string
}
export interface Resource extends Origin {
  kind: 'mysql' | 'postgres' | 'redis' | 'elasticsearch' | 'kafka'
  host: string
  port: number
  username: string
  database: string
  tls: boolean
  service: string
  property: string
}
export interface ResourceLink extends Resource {
  id: string
  project: string
  connectionId: string
  updatedAt: number
}
export interface ImportBatch {
  environmentId: string | null
  project: string
  groups: { resources: Resource[]; existingId?: string; existingVersion?: number; password?: string }[]
}
export function configFor(r: Resource): ConnectionConfig {
  const { host, port, username, database, tls } = r
  switch (r.kind) {
    case 'redis':
      return { host, port, aclUsername: username, db: Number(database), tls, redisMode: 'standalone' }
    case 'elasticsearch':
      return { host, port, username, esScheme: tls ? 'https' : 'http', esAuthType: username ? 'basic' : 'none' }
    case 'kafka':
      return { kafkaBrokers: host, ssl: tls }
    case 'postgres':
      return { host, port, username, database, ssl: tls }
    case 'mysql':
      return { host, port, username, ssl: tls }
  }
}
function brokers(value: string) {
  return value
    .toLowerCase()
    .split(',')
    .map((k) => k.trim())
    .sort()
    .join(',')
}
// MySQL 以实例为单位，Redis 和 PostgreSQL 的默认库属于连接身份。
export function identity(kind: string, c: ConnectionConfig, env: string | null) {
  const host = kind === 'kafka' ? brokers(c.kafkaBrokers || '') : c.host?.trim().toLowerCase()
  const port =
    kind === 'kafka' ? 0 : c.port || ({ mysql: 3306, postgres: 5432, redis: 6379, elasticsearch: 9200 } as Record<string, number>)[kind]
  const user = kind === 'redis' ? c.aclUsername : c.username
  const scope =
    kind === 'redis'
      ? [c.redisMode || 'standalone', c.db || 0]
      : kind === 'postgres'
        ? c.database
        : kind === 'elasticsearch'
          ? c.esAuthType || 'none'
          : kind === 'kafka'
            ? [c.kafkaSasl, c.kafkaCa || '']
            : null
  return JSON.stringify([
    kind,
    env,
    host,
    port,
    user || '',
    scope,
    kind === 'redis' ? !!c.tls : kind === 'elasticsearch' ? c.esScheme === 'https' : !!c.ssl
  ])
}
export function groupResources(rows: Resource[], env: string | null, connections: Connection[]) {
  const groups = new Map<string, Resource[]>()
  for (const r of rows) {
    const key = identity(r.kind, configFor(r), env)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(r)
  }
  return [...groups].map(([key, resources]) => {
    const matches = connections.filter((c) => identity(c.kind, c.config, c.environmentId) === key)
    const direct = matches.filter((c) => !c.config.sshTunnel?.enabled)
    return { key, resources, matches, defaultId: direct.length === 1 ? direct[0].id : direct.length ? '' : 'new' }
  })
}
export function linkKey(r: Resource, project: string, connectionId: string) {
  return JSON.stringify([project, connectionId, r.database, r.service, r.profileId, r.namespace, r.group, r.dataId, r.property])
}
export function validateResource(r: Resource) {
  if (
    !['mysql', 'postgres', 'redis', 'elasticsearch', 'kafka'].includes(r.kind) ||
    !r.service?.trim() ||
    !r.host ||
    !Number.isInteger(r.port) ||
    r.port < 1 ||
    r.port > 65535 ||
    [r.host, r.username, r.database, r.service].some((x) => typeof x !== 'string' || x.includes('${')) ||
    /[\s@/\\?#]/.test(r.host)
  )
    return false
  if (r.kind === 'mysql' || r.kind === 'postgres') return !!r.username.trim() && !!r.database
  if (r.kind === 'kafka')
    return r.host.split(',').every((broker) => /^[-\w.]+:\d+$/.test(broker) && +broker.split(':')[1] > 0 && +broker.split(':')[1] <= 65535)
  if (r.kind === 'redis') return /^\d+$/.test(r.database)
  return true
}

export interface NacosResult {
  items?: ConfigItem[]
  content?: string
  type?: string
  choices?: { value: string; label: string }[]
  instances?: { ip: string; port: number; healthy: boolean; enabled: boolean }[]
}

// Extend common masking for JDBC userinfo, XML credentials and Nginx headers.
export function maskConfig(text: string) {
  return mask(text)
    .replace(/(\b(?:mysql|postgresql|rediss?):\/\/)[^/\s@]+@/gi, '$1•••@')
    .replace(/(<(?:password|secret|token|apiKey)>)[\s\S]*?(<\/[^>]+>)/gi, '$1•••$2')
    .replace(/((?:proxy_set_header|add_header)\s+(?:Authorization|Cookie|Set-Cookie|X-Api-Key)\s+)[^;\n]*/gi, '$1•••')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '•••')
}
