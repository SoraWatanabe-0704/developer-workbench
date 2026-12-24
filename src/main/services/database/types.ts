import type {
  DbDialect,
  DbObjectType,
  DbObjects,
  ExplainResponse,
  QueryResult,
  RowMutationRequest,
  RowMutationResponse,
  TableDataRequest,
  TableDataResult,
  TableStructure
} from '../../../shared/types'

export interface QueryOptions {
  params?: unknown[]
  control?: import('./queryControl').QueryControl
  maxRows?: number
  timeoutMs?: number
  /** 本次查询的默认数据库 / Schema（不传则使用连接配置的默认库） */
  database?: string
}

/** 适配器统一查询结果（未包装 Statement 信息） */
export interface RawQueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  affectedRows: number | null
  durationMs: number
  truncated?: boolean
  /** 结果列的类型名（可选） */
  columnTypes?: string[]
}

export interface AdapterError extends Error {
  code?: string
  line?: number
  column?: number
  position?: number
}

/**
 * 数据库统一 Adapter 接口（PRD 13.3 原则 1）
 * 所有数据库通过此接口接入，不同数据库的对象类型和能力按各自特性实现。
 */
export interface DbAdapter {
  readonly dialect: DbDialect
  readonly connectionId: string
  begin?(database?: string): Promise<void>
  finish?(commit: boolean): Promise<void>
  connect(): Promise<void>
  close(): Promise<void>
  ping(): Promise<boolean>
  serverVersion(): Promise<string>
  /** 执行单条 SQL（内部用于分发），不抛错，错误放在 error 字段 */
  query(sql: string, opts?: QueryOptions): Promise<RawQueryResult & { error?: AdapterError }>
  /** 执行单条 SQL，出错时抛异常（供元数据查询/行编辑使用） */
  queryStrict(sql: string, params?: unknown[], opts?: QueryOptions): Promise<RawQueryResult>
  listDatabases(): Promise<string[]>
  listObjects(database?: string, schema?: string): Promise<DbObjects>
  getTableStructure(database: string | undefined, table: string, schema?: string): Promise<TableStructure>
  getTableDdl(database: string | undefined, table: string): Promise<string | null>
  /** 读取存储过程 / 函数 / 视图 / 触发器的定义正文（不支持或权限不足时返回 null） */
  getObjectDefinition(database: string | undefined, type: DbObjectType, name: string,schema?:string): Promise<string | null>
  getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult>
  insertRow(req: RowMutationRequest): Promise<RowMutationResponse>
  updateRow(req: RowMutationRequest): Promise<RowMutationResponse>
  deleteRow(req: RowMutationRequest): Promise<RowMutationResponse>
  explain(sql: string, database?: string): Promise<ExplainResponse>
  /** 当前默认数据库/模式名，用于跨库判断 */
  currentDatabase(): string | undefined
}

export type { DbDialect, DbObjects, ExplainResponse, QueryResult, RowMutationRequest, RowMutationResponse, TableDataRequest, TableDataResult, TableStructure }