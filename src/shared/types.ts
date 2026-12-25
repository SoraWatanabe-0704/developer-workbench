// ============================================================================
// Developer Workbench — 共享类型定义（主进程 / preload / 渲染进程共用）
// ============================================================================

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

// -------------------------------- Database ---------------------------------

export type SqlKind =
  | 'SELECT'
  | 'SHOW'
  | 'DESCRIBE'
  | 'EXPLAIN'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'REPLACE'
  | 'MERGE'
  | 'ALTER'
  | 'DROP'
  | 'TRUNCATE'
  | 'CREATE'
  | 'CALL'
  | 'USE'
  | 'TRANSACTION'
  | 'OTHER'

export type SqlRiskLevel = 'safe' | 'confirm' | 'danger'
export type SqlExecutionMode = 'manual' | 'auto' | 'mixed'

export interface SqlStatementAnalysis {
  index: number
  statement: string
  kind: SqlKind
  risk: SqlRiskLevel
  /** danger 级别需要二次确认 */
  doubleConfirm: boolean
  reason: string
  targets: string[]
  crossDatabase: boolean
  /** 多语句执行时是否需要用户确认（结合执行模式） */
  requiresConfirm: boolean
  aiAllowedAuto: boolean
}

export interface SqlConfirmationItem {
  index: number
  statement: string
  kind: SqlKind
  risk: SqlRiskLevel
  doubleConfirm: boolean
  reason: string
  targets: string[]
  crossDatabase: boolean
}

export interface ResultError {
  message: string
  code?: string
  line?: number
  column?: number
  position?: number
}

export interface QueryResult {
  index: number
  statement: string
  kind: SqlKind
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  affectedRows: number | null
  durationMs: number
  error?: ResultError
  truncated?: boolean
}

export interface SqlExecuteRequest {
  transactionId?: string
  bindings?: Record<string, string | number | null>
  expectOne?: boolean
  queryId?: string
  connectionId: string
  sql: string
  mode?: SqlExecutionMode
  /** 用户已确认（通过确认弹窗后回传） */
  confirmed?: boolean
  aiGenerated?: boolean
  /** 仅执行第 N 条语句（“执行当前语句”） */
  onlyStatementIndex?: number
  /** 本次执行使用的默认数据库 / Schema（由 SQL 编辑器选中的库带入；不传则用连接配置默认库） */
  database?: string
  maxRows?: number
}

export interface SqlExecuteResponse {
  status: 'ok' | 'awaiting-confirmation' | 'blocked' | 'error'
  results?: QueryResult[]
  confirmations?: SqlConfirmationItem[]
  error?: string
  totalDurationMs?: number
  connectionId?: string
  environmentId?: string | null
  environmentType?: EnvironmentType | null
  analysis?: SqlStatementAnalysis[]
  /** 用户主动取消了执行 */
  cancelled?: boolean
}

export interface DbColumn {
  name: string
  dataType: string
  nullable: boolean
  defaultValue: string | null
  primaryKey: boolean
  autoIncrement: boolean
  comment?: string
  ordinal: number
}

export interface DbIndex {
  name: string
  columns: string[]
  unique: boolean
  primary: boolean
  type?: string
}

export interface DbForeignKey {
  name: string
  columns: string[]
  refTable: string
  refColumns: string[]
  onDelete?: string
  onUpdate?: string
}

export interface TableStructure {
  database?: string
  schema?: string
  table: string
  columns: DbColumn[]
  indexes: DbIndex[]
  foreignKeys: DbForeignKey[]
  ddl: string | null
  comment?: string
}

export interface DbObjects {
  tables: string[]
  views: string[]
  procedures: string[]
  functions: string[]
  triggers: string[]
}

export type DbObjectType = 'view' | 'procedure' | 'function' | 'trigger'

export interface TableDataFilter {
  column: string
  op: '=' | '!=' | '>' | '>=' | '<' | '<=' | 'LIKE' | 'NOT LIKE' | 'IS NULL' | 'IS NOT NULL' | 'IN'
  value: string
}

export interface TableDataRequest {
  connectionId: string
  database?: string
  schema?: string
  table: string
  page: number
  pageSize: number
  filters?: TableDataFilter[]
  orderBy?: { column: string; direction: 'ASC' | 'DESC' }[]
}

export interface TableDataResult {
  columns: { name: string; dataType?: string; primaryKey?: boolean }[]
  rows: Record<string, unknown>[]
  total: number | null
  page: number
  pageSize: number
  durationMs: number
  primaryKeys: string[]
  /** 实际执行的分页查询 SQL（用于展示） */
  query: string
  countQuery?: string | null
}

export interface RowMutationRequest {
  connectionId: string
  database?: string
  schema?: string
  table: string
  /** 主键或原始行值，用于定位行 */
  pk: Record<string, unknown>
  /** 新增/更新的列值 */
  values?: Record<string, unknown>
}

export interface RowMutationResponse {
  ok: boolean
  affectedRows: number
  sql: string
  error?: string
}

export interface ExplainResponse {
  ok: boolean
  dialect: DbDialect
  planText: string
  planRows?: Record<string, unknown>[]
  durationMs: number
  /** 原生执行计划，与 AI 分析严格区分 */
  source: 'native'
  error?: string
}

// ---------------------------------- SSH ------------------------------------

export interface SshSessionInfo {
  id: string
  connectionId: string
  host: string
  port: number
  username: string
  connectedAt: number
  status: 'connected' | 'disconnected' | 'error'
}

export interface TerminalCreateRequest {
  color?:boolean
  termId: string
  kind: 'ssh' | 'local'
  connectionId?: string
  shell?: string
  cwd?: string
  cols: number
  rows: number
}

export interface TerminalDataEvent {
  termId: string
  data: string
}

export interface TerminalExitEvent {
  termId: string
  exitCode: number | null
  signal?: string
}

// ---------------------------------- SFTP -----------------------------------

export interface SftpEntry {
  name: string
  path: string
  type: 'file' | 'directory' | 'symlink'
  size: number
  mtime: number | null
  mode: number | null
  permissions: string
}

export interface SftpListResult {
  path: string
  entries: SftpEntry[]
  parent: string | null
}

export interface TransferProgress {
  id: string
  connectionId: string
  direction: 'upload' | 'download'
  fileName: string
  localPath: string
  remotePath: string
  transferred: number
  total: number
  percent: number
  status: 'running' | 'done' | 'error' | 'cancelled'
  error?: string
}

export interface RemoteFileReadResult {
  path: string
  content: string
  size: number
  offset: number
  length: number
  truncated: boolean
  mtime: number | null
  binary: boolean
}

export interface RemoteFileWriteRequest {
  connectionId: string
  path: string
  content: string
  /** 期望的原始 mtime，用于外部变更检测（可选） */
  expectedMtime?: number | null
  force?: boolean
}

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

// ------------------------------- API Client --------------------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export interface KeyValueItem {
  id: string
  key: string
  value: string
  enabled: boolean
  secret?: boolean
  description?: string
}

export type ApiAuthType = 'inherit' | 'none' | 'basic' | 'bearer' | 'apikey' | 'oauth2'

export interface ApiAuth {
  type: ApiAuthType
  username?: string
  password?: string
  token?: string
  apiKeyName?: string
  apiKeyValue?: string
  apiKeyIn?: 'header' | 'query'
  oauth2?: {
    grantType?: 'client_credentials' | 'authorization_code'
    tokenUrl?: string
    clientId?: string
    clientSecret?: string
    scope?: string
    accessToken?: string
  }
}

export type ApiBodyType = 'none' | 'json' | 'raw' | 'form-data' | 'urlencoded' | 'binary'

export interface ApiFormField extends KeyValueItem {
  kind?: 'text' | 'file'
  filePath?: string
}

export interface ApiBody {
  type: ApiBodyType
  raw?: string
  rawContentType?: string
  formData?: ApiFormField[]
  urlencoded?: KeyValueItem[]
  binaryFilePath?: string
}

export interface ApiScripts {
  preRequest?: string
  test?: string
}

export interface ApiRequestConfig {
  method: HttpMethod
  url: string
  params: KeyValueItem[]
  headers: KeyValueItem[]
  auth: ApiAuth
  body: ApiBody
  scripts: ApiScripts
  timeoutMs?: number
  followRedirects?: boolean
}

export interface ApiCollection {
  id: string
  name: string
  description: string
  variables: KeyValueItem[]
  auth: ApiAuth
  createdAt: number
  updatedAt: number
}

export interface ApiFolderData {
  description?: string
  auth?: ApiAuth
}

export interface ApiItem {
  id: string
  collectionId: string
  parentId: string | null
  type: 'folder' | 'request'
  name: string
  sortOrder: number
  data: ApiRequestConfig | ApiFolderData
  createdAt: number
  updatedAt: number
}

export interface ApiVarEnvironment {
  id: string
  name: string
  vars: KeyValueItem[]
  isProduction: boolean
  createdAt: number
  updatedAt: number
}

export interface ApiTestResult {
  name: string
  passed: boolean
  error?: string
  durationMs: number
}

export interface ApiSendResult {
  ok: boolean
  status: number
  statusText: string
  headers: { key: string; value: string }[]
  contentType: string
  bodyText: string
  bodyBase64?: string
  size: number
  durationMs: number
  truncated: boolean
  finalUrl: string
  method: string
  resolvedHeaders: { key: string; value: string }[]
  tests: ApiTestResult[]
  consoleLogs: string[]
  error?: string
  errorStack?: string
  variableChanges?: { scope: 'environment' | 'local' | 'globals'; key: string; value: string | null }[]
}

export interface ApiHistoryEntry {
  id: string
  ts: number
  collectionId: string | null
  requestId: string | null
  name: string
  method: string
  url: string
  status: number | null
  durationMs: number | null
  ok: boolean
  request: ApiRequestConfig
}

export interface ApiSendOptions {
  request: ApiRequestConfig
  /** 父级（Folder/Collection）认证，用于 inherit */
  inheritedAuth?: ApiAuth
  environmentId?: string | null
  collectionId?: string | null
  collectionVariables?: KeyValueItem[]
  requestId?: string | null
  recipeName?: string
}

// ----------------------------------- AI ------------------------------------

export type AiProviderType = 'openai' | 'ollama' | 'custom'

export interface AiProvider {
  id: string
  name: string
  type: AiProviderType
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
  timeoutMs: number
  /** 输入 Token 单价（美元 / 百万 Token），用于费用估算；0 表示未配置 */
  inputPricePer1M: number
  /** 输出 Token 单价（美元 / 百万 Token） */
  outputPricePer1M: number
  secretKeys: string[]
  createdAt: number
  updatedAt: number
}

export interface AiProviderInput {
  id?: string
  name: string
  type: AiProviderType
  baseUrl: string
  model: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  inputPricePer1M?: number
  outputPricePer1M?: number
  apiKey?: string
  removeApiKey?: boolean
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AiContextSection {
  title: string
  module?: string
  content: string
  /** 稳定标识：重复授权同一来源时按 key 替换，避免上下文重复堆积 */
  key?: string
  /** 来源标签页 id，用于检测快照是否已更新 */
  tabId?: string
  /** 授权时对应标签页快照的 revision；当前 revision 变化时提示「内容已更新」 */
  sourceRevision?: number
  /** 授权时间戳 */
  updatedAt?: number
}

export interface AiChatRequest {
  requestId?: string
  providerId?: string
  messages: AiMessage[]
  /** 用户显式授权提供的上下文（未授权的内容不会发送） */
  context?: AiContextSection[]
  systemPrompt?: string
  skill?: AiSkillName
  /** 模块上下文参数（由主进程读取真实 Schema/日志等，仅限用户已授权的范围） */
  skillParams?: Record<string, unknown>
}

export interface AiAgentToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  risk?: 'safe' | 'confirm' | 'danger'
  riskReason?: string
}

export interface AiAgentToolCallWire {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AiAgentRequestMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  name?: string
  tool_calls?: AiAgentToolCallWire[]
}

export type AiAgentTargetKind = 'ssh' | 'local'

export interface AiAgentStepRequest {
  providerId?: string
  /** 目标类型：ssh=SSH 运维 Agent，local=本地终端 Agent；缺省为 ssh 兼容旧调用 */
  targetKind?: AiAgentTargetKind
  connectionId?: string
  termId?: string
  targetLabel: string
  allowedLocalPaths: string[]
  /** 用户显式授权的上下文（仅本地终端 Agent 透传，避免越权） */
  context?: AiContextSection[]
  messages: AiAgentRequestMessage[]
  /** ssh：绑定单台 SSH 主机的受限运维 Agent；general：全局多模块 Agent（数据库 / Redis / ES / HTTP / SSH / MCP） */
  mode?: 'ssh' | 'general'
}

export interface AiAgentStepResult {
  ok: boolean
  content: string
  toolCalls?: AiAgentToolCall[]
  provider?: string
  model?: string
  durationMs?: number
  fallbackMode?: boolean
}

export interface AiAgentExecRequest {
  targetKind?: AiAgentTargetKind
  connectionId?: string
  termId?: string
  tool: string
  args: Record<string, unknown>
  allowedLocalPaths: string[]
  mode?: 'ssh' | 'general'
}

export interface AiAgentExecResult {
  ok: boolean
  result?: unknown
  error?: string
}

export interface SemanticEnumValue {
  value: string
  label: string
}

export interface SemanticColumn {
  name: string
  /** 实时类型（只读展示，由元数据刷新） */
  dataType?: string
  /** 实时库注释（只读展示） */
  comment?: string
  businessName?: string
  description?: string
  synonyms?: string[]
  enums?: SemanticEnumValue[]
  unit?: string
  enabled?: boolean
}

export interface SemanticIndex {
  name: string
  columns: string[]
  unique?: boolean
  note?: string
  enabled?: boolean
}

export interface SemanticTable {
  name: string
  businessName?: string
  description?: string
  synonyms?: string[]
  grain?: string
  filters?: string
  comment?: string
  columns: SemanticColumn[]
  indexes: SemanticIndex[]
  enabled?: boolean
}

export interface SemanticRelation {
  id: string
  leftTable: string
  leftColumns: string[]
  rightTable: string
  rightColumns: string[]
  cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M'
  description?: string
  condition?: string
  enabled?: boolean
}

export interface SemanticGlossaryItem {
  term: string
  definition: string
  enabled?: boolean
}

export interface SemanticModel {
  connectionId: string
  database?: string
  tables: SemanticTable[]
  relations: SemanticRelation[]
  glossary: SemanticGlossaryItem[]
  updatedAt?: number
}

export type AiSkillName =
  | 'forward-diagnose'
  | 'diagram'
  | 'java-dto'
  | 'text2sql'
  | 'sql-explain'
  | 'sql-optimize'
  | 'sql-fix'
  | 'sql-convert'
  | 'shell-explain'
  | 'shell-generate'
  | 'shell-error'
  | 'log-analyze'
  | 'redis-generate'
  | 'redis-explain'
  | 'redis-script-generate'
  | 'redis-script-explain'
  | 'redis-script-fix'
  | 'es-script-generate'
  | 'es-script-fix'
  | 'es-dsl-generate'
  | 'es-dsl-explain'
  | 'es-dsl-fix'
  | 'api-generate'
  | 'api-explain-response'
  | 'api-generate-tests'
  | 'api-generate-types'

export interface AiStreamEvent {
  requestId: string
  type: 'delta' | 'done' | 'error'
  delta?: string
  error?: string
  durationMs?: number
}

export interface AiSkillResult {
  ok: boolean
  text: string
  /** 解析后的结构化结果（例如 text2sql 的 sql 与 explanation） */
  data?: Record<string, unknown>
  error?: string
  provider?: string
  model?: string
  durationMs?: number
}

// ----------------------------- Operation Logs ------------------------------

export interface OperationLogEntry {
  id: string
  ts: number
  module: string
  connectionId: string | null
  connectionName: string | null
  environment: string | null
  action: string
  target: string | null
  result: 'success' | 'failure' | 'cancelled' | 'pending'
  detail: string | null
  aiGenerated: boolean
  userConfirmed: boolean
}

export interface OperationLogQuery {
  limit?: number
  offset?: number
  module?: string
  result?: string
  text?: string
  since?: number
  until?: number
}

// --------------------------------- Settings --------------------------------

export interface LayoutState {
  sidebarWidth: number
  sidebarCollapsed: boolean
  aiPanelWidth: number
  aiPanelOpen: boolean
  bottomPanelHeight: number
  bottomPanelOpen: boolean
  bottomPanelTab: 'terminal' | 'output' | 'logs'
}

export interface RedactionRule {
  id: string
  name: string
  /** JS 正则源码（不带首尾 / 与 flags；匹配时使用全局匹配） */
  pattern: string
  replacement: string
  enabled: boolean
}

export interface RedactionSettings {
  enabled: boolean
  rules: RedactionRule[]
}

export const DEFAULT_REDACTION_RULES: RedactionRule[] = [
  { id: 'phone', name: '手机号', pattern: '(?<!\\d)1[3-9]\\d{9}(?!\\d)', replacement: '[手机号]', enabled: true },
  { id: 'email', name: '邮箱', pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', replacement: '[邮箱]', enabled: true },
  { id: 'idcard', name: '身份证号', pattern: '(?<!\\d)[1-9]\\d{5}(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])\\d{3}[\\dXx](?!\\d)', replacement: '[身份证号]', enabled: true },
  { id: 'secret', name: '密钥 / Token', pattern: '(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\\s+[A-Za-z0-9._-]{16,}|(?:password|passwd|secret|token|api[_-]?key)\\s*[=:]\\s*[^\\s,;"\']{6,})', replacement: '[密钥]', enabled: true },
  { id: 'bankcard', name: '银行卡号', pattern: '(?<!\\d)[4-6]\\d{15,18}(?!\\d)', replacement: '[银行卡号]', enabled: false }
]

export interface ShellDangerRule {
  id: string
  name: string
  pattern: string
  enabled: boolean
}

export const DEFAULT_SHELL_DANGER_RULES: ShellDangerRule[] = [
  { id: 'ssh-stop', name: '停止/重启/禁用系统服务', pattern: '(systemctl|service)\\s+(stop|restart|disable|mask)\\b', enabled: true },
  { id: 'firewall-off', name: '关闭防火墙', pattern: '(ufw|firewalld).*(disable|stop)', enabled: true },
  { id: 'rm-rf', name: '递归强制删除', pattern: 'rm\\s+-[a-zA-Z]*r[a-zA-Z]*f|rm\\s+-[a-zA-Z]*f[a-zA-Z]*r', enabled: true }
]

export type Locale = 'zh-CN' | 'zh-TW' | 'en-US' | 'ja-JP'
export interface DbPolicy { readOnly: boolean; maxRows: number; timeoutMs: number }
export interface SqlJob { id:string; connectionId:string; database?:string; sql:string; minutes:number; next:number; enabled:boolean; last?:string; sample?:string }
export interface AppSettings {
  terminalOptions?: import('./terminal').TerminalOptions
  sqlLegacyRun?: boolean
  sqlIndent?: number
  sqlLowercase?: boolean
  theme: 'light' | 'dark' | 'system'
  locale: Locale
  editorFontFamily: string
  editorFontSize: number
  editorFontWeight: number
  editorLineHeight: number
  editorLigatures: boolean
  fontProfiles: import('./fonts').FontProfiles
  presentationMode: boolean
  uiScale: number
  animations: boolean
  sqlExecutionMode: SqlExecutionMode
  studioGlobal?: boolean
  shortcuts: Record<string, string>
  layout: LayoutState
  knownHosts: Record<string, string>
  apiGlobalVariables: KeyValueItem[]
  activeEnvironmentId: string | null
  /** AI 发送前敏感信息脱敏 */
  aiRedaction: RedactionSettings
  /** 每月 AI Token 预算上限（0 表示不限制） */
  aiMonthlyTokenBudget: number
  /** 是否已完成首次启动引导 */
  onboardingDone: boolean
  /** Shell 危险命令自定义规则（在生产环境中默认拒绝执行高危命令） */
  shellDangerRules: ShellDangerRule[]
  shellDenyHighRiskInProduction: boolean
  /** API 调试代理（如 http://127.0.0.1:7890，留空直连） */
  apiProxyUrl: string
  /** API 调试自动保存并发送 Cookie */
  apiUseCookies: boolean
  /** 内置 MCP Server（供 Claude Code / Cursor 等外部 AI 工具连接） */
  mcpServerEnabled: boolean
  mcpServerPort: number
  mcpServerToken: string
}

export const DEFAULT_SHORTCUTS: Record<string, string> = {
  studio: 'Mod+Shift+U',
  inspect: 'Mod+Shift+J',
  reopen: 'Mod+Shift+T',
  globalSearch: 'Mod+P',
  commandPalette: 'Mod+Shift+P',
  newTab: 'Mod+T',
  closeTab: 'Mod+W',
  executeSql: 'Mod+Enter',
  toggleAi: 'Mod+Shift+A',
  openSettings: 'Mod+,',
  newWindow: 'Mod+Shift+N'
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  locale: 'zh-CN',
  editorFontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
  editorFontSize: 13,
  editorFontWeight: 400,
  editorLineHeight: 0,
  editorLigatures: false,
  fontProfiles: {},
  presentationMode: false,
  uiScale: 1,
  animations: true,
  sqlExecutionMode: 'mixed',
  shortcuts: DEFAULT_SHORTCUTS,
  layout: {
    sidebarWidth: 280,
    sidebarCollapsed: false,
    aiPanelWidth: 400,
    aiPanelOpen: false,
    bottomPanelHeight: 230,
    bottomPanelOpen: false,
    bottomPanelTab: 'terminal'
  },
  knownHosts: {},
  apiGlobalVariables: [],
  activeEnvironmentId: null,
  aiRedaction: { enabled: true, rules: DEFAULT_REDACTION_RULES },
  aiMonthlyTokenBudget: 0,
  onboardingDone: false,
  shellDangerRules: DEFAULT_SHELL_DANGER_RULES,
  shellDenyHighRiskInProduction: true,
  apiProxyUrl: '',
  apiUseCookies: true,
  mcpServerEnabled: false,
  mcpServerPort: 3927,
  mcpServerToken: ''
}

// --------------------------------- Backup ----------------------------------

export interface BackupPayload {
  app: 'developer-workbench'
  version: number
  exportedAt: number
  includeSecrets: boolean
  environments: Environment[]
  connections: (Omit<Connection, 'secretKeys'> & { secrets?: Record<string, string> | string })[]
  aiProviders: (AiProvider & { apiKey?: string; secretsEncrypted?: string | null })[]
  apiCollections: ApiCollection[]
  apiItems: ApiItem[]
  apiEnvironments: ApiVarEnvironment[]
  settings: Partial<AppSettings>
}

// ------------------------------ Workspace Tabs -----------------------------

export type WorkspaceTabType =
  | 'diagram'
  | 'studio'
  | 'dashboard'
  | 'sql'
  | 'table-data'
  | 'table-structure'
  | 'text2sql'
  | 'terminal'
  | 'sftp'
  | 'ssh-forwards'
  | 'file-editor'
  | 'redis-browser'
  | 'redis-command'
  | 'es-index'
  | 'es-dsl'
  | 'kafka'
  | 'api'
  | 'connections'
  | 'environments'
  | 'settings'
  | 'logs'

export interface WorkspaceTabParams {
  terminalCwd?: string
  fileLine?:number
  forwardPort?:number
  followTerminal?:string
  termIcon?:string
  groupColor?: string
  projectId?: string
  apiEnvironment?:string|null
  scopeEnv?:string
  focusColumn?: string
  dbLookup?: string
  lookupDb?:string
  lookupSchema?:string
  lookupNonce?:number
  connectionId?: string
  database?: string
  schema?: string
  table?: string
  path?: string
  index?: string
  requestId?: string
  collectionId?: string
  termKind?: 'ssh' | 'local'
  shell?: string
  title?: string
  sql?: string
  draftRequest?: unknown
  aiGenerated?: boolean
  /** 单例标签页（操作日志等）重复打开时用于触发页内刷新，不新增标签 */
  nonce?: number
  /** SQL 编辑器当前关联的本地 .sql 文件路径 */
  filePath?: string
  /** API 调试模式：HTTP / WebSocket / SSE */
  apiMode?: 'http' | 'ws' | 'sse'
}

export interface WorkspaceTab {
  id: string
  type: WorkspaceTabType
  title: string
  params: WorkspaceTabParams
  pinned?: boolean
}

// ------------------------------ Multi Window -------------------------------

/** 新窗口启动时恢复的标签页（不含窗口内 id，由目标窗口重新分配） */
export type WindowBootstrapTab = Pick<WorkspaceTab, 'type' | 'title' | 'params' | 'pinned'>

export interface WindowInitPayload {
  tabs: WindowBootstrapTab[]
  activeIndex?: number
}

export const MAX_PREVIEW_ROWS = 2000

// --------------------------- Session / Favorites ----------------------------

export interface SessionState {
  tabs: (WindowBootstrapTab & { id?: string })[]
  activeTabId: string | null
  activeModule: string
  activeByModule: Record<string, string | null>
}

export type FavoriteModule = 'sql' | 'es' | 'shell' | 'redis'

export interface QueryFavorite {
  id: string
  module: FavoriteModule
  connectionId: string | null
  name: string
  content: string
  createdAt: number
  updatedAt: number
}

export interface QueryFavoriteInput {
  id?: string
  module: FavoriteModule
  connectionId?: string | null
  name: string
  content: string
}

// -------------------------- AI Usage / Conversations ------------------------

export interface AiUsageStats {
  monthTokens: number
  monthPromptTokens: number
  monthCompletionTokens: number
  monthCostUsd: number
  monthRequests: number
  totalTokens: number
  totalCostUsd: number
  budgetTokens: number
  byModel: { providerName: string; model: string; requests: number; promptTokens: number; completionTokens: number; costUsd: number }[]
  days: { date: string; tokens: number; costUsd: number }[]
}

export interface AiConversationMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  error?: string
  durationMs?: number
  provider?: string
  ts: number
  toolCalls?: {
    id: string
    name: string
    args: Record<string, unknown>
    status: 'pending' | 'running' | 'done' | 'error' | 'rejected'
    result?: unknown
    error?: string
    risk?: 'safe' | 'confirm' | 'danger'
    riskReason?: string
  }[]
}

export interface AiConversation {
  id: string
  title: string
  messages: AiConversationMessage[]
  context: AiContextSection[]
  createdAt: number
  updatedAt: number
}

export interface AiConversationInput {
  id?: string
  title?: string
  messages: AiConversationMessage[]
  context?: AiContextSection[]
}

export interface PromptTemplate {
  id: string
  title: string
  content: string
  category: string
  builtin: boolean
  createdAt: number
  updatedAt: number
}

export interface PromptTemplateInput {
  id?: string
  title: string
  content: string
  category?: string
}

export interface CustomSkill {
  id: string
  name: string
  description: string
  systemPrompt: string
  inputHint: string
  createdAt: number
  updatedAt: number
}

export interface CustomSkillInput {
  id?: string
  name: string
  description: string
  systemPrompt: string
  inputHint?: string
}

// ----------------------------------- MCP ------------------------------------

export interface McpServerConfig {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface McpServerInput {
  id?: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  enabled?: boolean
}

export interface McpToolInfo {
  serverId: string
  serverName: string
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpCallResult {
  ok: boolean
  content?: unknown
  error?: string
  durationMs?: number
}

// ------------------------------ Database extras -----------------------------

export interface ImportRowsRequest {
  connectionId: string
  database?: string
  schema?: string
  table: string
  columns: string[]
  rows: (Record<string, unknown> | unknown[])[]
  /** true 时先清空目标表再写入 */
  truncateFirst?: boolean
}

export interface ImportRowsResult {
  ok: boolean
  inserted: number
  failed: number
  errors: string[]
  truncated?: boolean
}

export interface SchemaDiffColumn {
  name: string
  status: 'same' | 'different' | 'onlyA' | 'onlyB'
  a?: string
  b?: string
}

export interface SchemaDiffTable {
  name: string
  status: 'same' | 'different' | 'onlyA' | 'onlyB'
  columns: SchemaDiffColumn[]
  indexesOnlyA: string[]
  indexesOnlyB: string[]
}

export interface SchemaDiffResult {
  tables: SchemaDiffTable[]
  summary: { same: number; different: number; onlyA: number; onlyB: number }
  generatedAt: number
}

export interface SchemaCompareRequest {
  a: { connectionId: string; database?: string }
  b: { connectionId: string; database?: string }
}

export interface DataTransferRequest {
  source: { connectionId: string; database?: string; schema?: string; table: string }
  target: { connectionId: string; database?: string; schema?: string; table: string }
  createIfNotExists: boolean
  truncateFirst?: boolean
}

export interface DataTransferResult {
  ok: boolean
  copiedRows: number
  created: boolean
  targetTable: string
  error?: string
  durationMs: number
}

export interface DumpRequest {
  connectionId: string
  database?: string
  schema?: string
  tables?: string[]
  includeStructure: boolean
  includeData: boolean
  maxRowsPerTable?: number
}

export interface DumpResult {
  path: string
  tables: number
  statements: number
  bytes: number
  durationMs: number
  warnings: string[]
}

export interface RestoreFileRequest {
  connectionId: string
  database?: string
  filePath: string
}

export interface RestoreFileResult {
  ok: boolean
  statements: number
  failed: number
  errors: string[]
  durationMs: number
}

// ------------------------------ Port Forwarding -----------------------------

export type ForwardMode = 'local' | 'remote' | 'dynamic'
export interface PortForwardRule {
  mode: ForwardMode
  jumpIds: string[]
  autoStart: boolean
  reconnect: boolean
  notify: boolean
  id: string
  name: string
  connectionId: string
  localHost: string
  localPort: number
  remoteHost: string
  remotePort: number
}

export interface PortForwardStatus extends PortForwardRule {
  status: 'starting' | 'running' | 'stopped' | 'error' | 'retrying'
  uploaded: number
  downloaded: number
  uploadRate: number
  downloadRate: number
  retries: number
  retryAt?: number
  boundPort?: number
  startedAt?: number
  error?: string
  connections: number
}

// ------------------------------ API Runner / WS -----------------------------

export interface CollectionRunOptions {
  collectionId: string
  folderId?: string | null
  environmentId?: string | null
  stopOnFailure?: boolean
  delayMs?: number
  iterations?: number
}

export interface CollectionRunItemResult {
  itemId: string
  name: string
  method: string
  url: string
  status: number | null
  ok: boolean
  durationMs: number
  tests: ApiTestResult[]
  error?: string
}

export interface CollectionRunResult {
  collectionId: string
  total: number
  passed: number
  failed: number
  durationMs: number
  items: CollectionRunItemResult[]
}

export interface ApiStreamRequest {
  streamId: string
  request: ApiRequestConfig
  inheritedAuth?: ApiAuth
  environmentId?: string | null
  collectionVariables?: KeyValueItem[]
}

export interface ApiWsRequest {
  wsId: string
  url: string
  headers?: { key: string; value: string }[]
  protocols?: string[]
  environmentId?: string | null
}

export interface ApiStreamEvent {
  id: string
  type: 'open' | 'message' | 'close' | 'error'
  data?: string
  code?: number
  error?: string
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

// --------------------------- Connection import ------------------------------

export interface EnvImportResult {
  created: number
  skipped: number
  connections: string[]
  warnings: string[]
}

// ---------------------------------- MCP -------------------------------------

export interface McpToolCallRequest {
  serverId: string
  name: string
  args: Record<string, unknown>
}