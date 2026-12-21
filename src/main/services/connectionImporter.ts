import type { ConnectionInput } from '../../shared/types'

function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    out[m[1]] = value
  }
  return out
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function connName(kind: string, host: string, db?: string): string {
  const label: Record<string, string> = { mysql: 'MySQL', postgres: 'PostgreSQL', redis: 'Redis', elasticsearch: 'Elasticsearch' }
  return `${label[kind] ?? kind} · ${host}${db ? '/' + db : ''}`
}

/** 常用 .env 变量到连接类型的映射 */
const ENV_KEYS = [
  'DATABASE_URL',
  'MYSQL_URL',
  'MARIADB_URL',
  'POSTGRES_URL',
  'POSTGRESQL_URL',
  'PGURL',
  'REDIS_URL',
  'REDISS_URL',
  'ELASTICSEARCH_URL',
  'ES_URL'
]

/** 从 .env 文本解析数据库 / Redis / ES 连接（支持 URL 形式与分散的 HOST/PORT/USER/PASSWORD 变量） */
export function parseEnvConnections(text: string): { connections: ConnectionInput[]; warnings: string[] } {
  const env = parseEnvText(text)
  const warnings: string[] = []
  const connections: ConnectionInput[] = []
  const seen = new Set<string>()

  const push = (input: ConnectionInput): void => {
    const c = input.config
    const key = `${input.kind}|${c.host ?? c.filePath ?? ''}|${c.port ?? ''}|${c.database ?? ''}|${c.username ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    connections.push(input)
  }

  for (const key of ENV_KEYS) {
    const val = env[key]
    if (!val) continue
    try {
      const u = new URL(val)
      const proto = u.protocol.replace(':', '').toLowerCase()
      const host = u.hostname
      const port = u.port ? Number(u.port) : undefined
      const username = u.username ? safeDecode(u.username) : undefined
      const password = u.password ? safeDecode(u.password) : undefined
      const database = u.pathname.replace(/^\//, '') || undefined
      const secrets: Record<string, string> = {}
      if (password) secrets.password = password
      if (proto === 'mysql' || proto === 'mariadb') {
        push({
          kind: 'mysql',
          name: connName('mysql', host, database),
          group: '导入',
          remark: `从 .env 变量 ${key} 导入`,
          config: { host, port: port ?? 3306, username: username || 'root', database: database || '', timeoutMs: 10000 },
          secrets
        })
      } else if (proto === 'postgres' || proto === 'postgresql') {
        push({
          kind: 'postgres',
          name: connName('postgres', host, database),
          group: '导入',
          remark: `从 .env 变量 ${key} 导入`,
          config: { host, port: port ?? 5432, username: username || 'postgres', database: database || 'postgres', timeoutMs: 10000 },
          secrets
        })
      } else if (proto === 'redis' || proto === 'rediss') {
        push({
          kind: 'redis',
          name: connName('redis', host),
          group: '导入',
          remark: `从 .env 变量 ${key} 导入`,
          config: { host, port: port ?? 6379, redisMode: 'standalone', db: Number(u.searchParams.get('db') ?? (database && /^\d+$/.test(database) ? database : 0)) || 0, tls: proto === 'rediss' || undefined, aclUsername: username, timeoutMs: 10000 },
          secrets
        })
      } else if (proto === 'http' || proto === 'https') {
        if (!/ELASTIC|ES_/i.test(key)) continue
        push({
          kind: 'elasticsearch',
          name: connName('elasticsearch', host),
          group: '导入',
          remark: `从 .env 变量 ${key} 导入`,
          config: { esScheme: proto === 'https' ? 'https' : 'http', host, port: port ?? 9200, username, esAuthType: password ? 'basic' : 'none', timeoutMs: 15000 },
          secrets
        })
      } else {
        warnings.push(`变量 ${key} 的协议 ${proto} 暂不支持`)
      }
    } catch {
      warnings.push(`变量 ${key} 不是合法的 URL，已跳过`)
    }
  }

  // 分散变量：MySQL
  if (!connections.some((c) => c.kind === 'mysql') && (env.MYSQL_HOST || env.MYSQL_DATABASE)) {
    const host = env.MYSQL_HOST || '127.0.0.1'
    const database = env.MYSQL_DATABASE || ''
    const secrets: Record<string, string> = {}
    if (env.MYSQL_PASSWORD) secrets.password = env.MYSQL_PASSWORD
    push({
      kind: 'mysql',
      name: connName('mysql', host, database || undefined),
      group: '导入',
      remark: '从 .env 导入',
      config: { host, port: Number(env.MYSQL_PORT) || 3306, username: env.MYSQL_USER || 'root', database, timeoutMs: 10000 },
      secrets
    })
  }
  // PostgreSQL
  if (!connections.some((c) => c.kind === 'postgres') && (env.PGHOST || env.PGDATABASE)) {
    const host = env.PGHOST || '127.0.0.1'
    const database = env.PGDATABASE || 'postgres'
    const secrets: Record<string, string> = {}
    if (env.PGPASSWORD) secrets.password = env.PGPASSWORD
    push({
      kind: 'postgres',
      name: connName('postgres', host, database),
      group: '导入',
      remark: '从 .env 导入',
      config: { host, port: Number(env.PGPORT) || 5432, username: env.PGUSER || 'postgres', database, timeoutMs: 10000 },
      secrets
    })
  }
  // Redis
  if (!connections.some((c) => c.kind === 'redis') && (env.REDIS_HOST || env.REDIS_PASSWORD)) {
    const host = env.REDIS_HOST || '127.0.0.1'
    const secrets: Record<string, string> = {}
    if (env.REDIS_PASSWORD) secrets.password = env.REDIS_PASSWORD
    push({
      kind: 'redis',
      name: connName('redis', host),
      group: '导入',
      remark: '从 .env 导入',
      config: { host, port: Number(env.REDIS_PORT) || 6379, redisMode: 'standalone', db: Number(env.REDIS_DB) || 0, aclUsername: env.REDIS_USERNAME, timeoutMs: 10000 },
      secrets
    })
  }
  // ES 分散变量
  if (!connections.some((c) => c.kind === 'elasticsearch') && (env.ES_HOST || env.ELASTICSEARCH_HOST)) {
    const host = env.ES_HOST || env.ELASTICSEARCH_HOST
    push({
      kind: 'elasticsearch',
      name: connName('elasticsearch', host),
      group: '导入',
      remark: '从 .env 导入',
      config: { esScheme: env.ES_SCHEME === 'https' ? 'https' : 'http', host, port: Number(env.ES_PORT || env.ELASTICSEARCH_PORT) || 9200, esAuthType: 'none', timeoutMs: 15000 }
    })
  }

  if (connections.length === 0 && warnings.length === 0) warnings.push('未在文本中找到可识别的数据库 / Redis / Elasticsearch 连接配置')
  return { connections, warnings }
}
