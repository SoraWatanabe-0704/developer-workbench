import { type DbDialect, type EnvironmentType } from './connections'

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
