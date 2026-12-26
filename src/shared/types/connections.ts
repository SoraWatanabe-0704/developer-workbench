// ------------------------------ Connections --------------------------------

export const DB_KINDS = ['mysql', 'postgres', 'oracle', 'sqlserver', 'sqlite'] as const
export type DbDialect = (typeof DB_KINDS)[number]
export type ConnectionKind = DbDialect | 'ssh' | 'redis' | 'elasticsearch' | 'kafka'

export interface ConnectionKindMeta {
  kind: ConnectionKind
  label: string
  defaultPort: number | null
  isDatabase: boolean
}

export const CONNECTION_KIND_META: Record<ConnectionKind, ConnectionKindMeta> = {
  mysql: { kind: 'mysql', label: 'MySQL', defaultPort: 3306, isDatabase: true },
  postgres: { kind: 'postgres', label: 'PostgreSQL', defaultPort: 5432, isDatabase: true },
  oracle: { kind: 'oracle', label: 'Oracle', defaultPort: 1521, isDatabase: true },
  sqlserver: { kind: 'sqlserver', label: 'SQL Server', defaultPort: 1433, isDatabase: true },
  sqlite: { kind: 'sqlite', label: 'SQLite', defaultPort: null, isDatabase: true },
  ssh: { kind: 'ssh', label: 'SSH / Server', defaultPort: 22, isDatabase: false },
  redis: { kind: 'redis', label: 'Redis', defaultPort: 6379, isDatabase: false },
  kafka: { kind: 'kafka', label: 'Kafka', defaultPort: 9092, isDatabase: false },
  elasticsearch: { kind: 'elasticsearch', label: 'Elasticsearch', defaultPort: 9200, isDatabase: false }
}

export interface SshTunnelConfig {
  enabled: boolean
  host: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  privateKeyPath?: string
}

export interface JumpHostConfig {
  host: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  privateKeyPath?: string
  keepAliveInterval?: number
}

/** 连接的非敏感配置（敏感字段单独加密存储） */
export interface ConnectionConfig {
  kafkaBrokers?: string
  kafkaSasl?: 'PLAIN' | 'SCRAM-SHA-256' | 'SCRAM-SHA-512'
  kafkaCa?: string
  // 通用
  host?: string
  port?: number
  database?: string
  username?: string
  timeoutMs?: number
  ssl?: boolean
  // 数据库
  serviceName?: string // Oracle service name
  instanceName?: string // SQL Server 实例名（可选）
  filePath?: string // SQLite 文件路径
  // 数据库 / Redis 的 SSH 隧道
  sshTunnel?: SshTunnelConfig
  // SSH
  authType?: 'password' | 'privateKey'
  privateKeyPath?: string
  jumpHost?: JumpHostConfig
  keepAliveInterval?: number
  encoding?: string
  // Redis
  redisMode?: 'standalone' | 'sentinel' | 'cluster'
  sentinels?: { host: string; port: number }[]
  sentinelName?: string
  sentinelPassword?: boolean
  db?: number
  tls?: boolean
  aclUsername?: string
  // Elasticsearch
  esScheme?: 'http' | 'https'
  esAuthType?: 'none' | 'basic' | 'apiKey'
  apiKeyId?: string
}

export interface Connection {
  id: string
  kind: ConnectionKind
  name: string
  group: string
  environmentId: string | null
  favorite: boolean
  remark: string
  config: ConnectionConfig
  /** 已保存的敏感字段名称（不含明文） */
  secretKeys: string[]
  createdAt: number
  updatedAt: number
}

export interface ConnectionInput {
  id?: string
  kind: ConnectionKind
  name: string
  group?: string
  environmentId?: string | null
  favorite?: boolean
  remark?: string
  config: ConnectionConfig
  /** 新建或修改后的明文敏感字段；空字符串/undefined 在编辑时表示保持原值 */
  secrets?: Record<string, string>
  /** 明确要求清除的敏感字段名 */
  removeSecrets?: string[]
}

export interface ConnectionTestResult {
  ok: boolean
  message: string
  latencyMs?: number
  detail?: string
  /** SSH 首次连接指纹确认 */
  hostKey?: SshHostKeyPrompt
  serverVersion?: string
}

export interface SshHostKeyPrompt {
  host: string
  port: number
  fingerprint: string
  reason: 'unknown' | 'mismatch'
  previous?: string
}

// ------------------------------ Environments -------------------------------

export type EnvironmentType = 'development' | 'testing' | 'staging' | 'production' | 'custom'

export interface Environment {
  id: string
  name: string
  type: EnvironmentType
  color: string
  isProduction: boolean
  createdAt: number
}

export const ENVIRONMENT_TYPE_META: Record<EnvironmentType, { label: string; color: string; production: boolean }> = {
  development: { label: 'Development', color: '#22c55e', production: false },
  testing: { label: 'Testing', color: '#3b82f6', production: false },
  staging: { label: 'Staging', color: '#f59e0b', production: false },
  production: { label: 'Production', color: '#ef4444', production: true },
  custom: { label: 'Custom', color: '#8b5cf6', production: false }
}

// --------------------------- Connection import ------------------------------

export interface EnvImportResult {
  created: number
  skipped: number
  connections: string[]
  warnings: string[]
}
