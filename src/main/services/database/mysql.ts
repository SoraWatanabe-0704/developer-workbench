import mysql from 'mysql2/promise'
import type {
  ConnectionConfig,
  DbObjectType,
  DbObjects,
  ExplainResponse,
  RowMutationRequest,
  RowMutationResponse,
  TableDataRequest,
  TableDataResult,
  TableStructure
} from '../../../shared/types'
import {
  ParamBuilder,
  buildOrderBy,
  buildPagination,
  buildWhereClause,
  errorToFields,
  quoteIdent,
  quoteTableRef,
  serializeRow
} from './helpers'
import { runDelete, runInsert, runUpdate } from './mutations'
import type { DbAdapter, QueryOptions, RawQueryResult } from './types'

export class MysqlAdapter implements DbAdapter {
  readonly dialect = 'mysql' as const
  private pool: mysql.Pool | null = null

  constructor(
    readonly connectionId: string,
    private config: ConnectionConfig,
    private secrets: Record<string, string>
  ) {}

  private ensure(): mysql.Pool {
    if (!this.pool) throw new Error('MySQL 连接尚未建立')
    return this.pool
  }

  private connectionOptions(): mysql.ConnectionOptions {
    return {
      host: this.config.host || '127.0.0.1',
      port: this.config.port || 3306,
      user: this.config.username || 'root',
      password: this.secrets.password || '',
      database: this.config.database || undefined,
      connectTimeout: this.config.timeoutMs || 10000,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      multipleStatements: false,
      supportBigNumbers: true,
      bigNumberStrings: true,
      decimalNumbers: false,
      dateStrings: true
    }
  }

  async connect(): Promise<void> {
    this.pool = mysql.createPool({ ...this.connectionOptions(), waitForConnections: true, connectionLimit: 4 })
    const conn = await this.pool.getConnection()
    conn.release()
  }

  async close(): Promise<void> {
    try {
      await this.pool?.end()
    } catch {
      /* ignore */
    }
    this.pool = null
  }

  async ping(): Promise<boolean> {
    try {
      await this.ensure().query('SELECT 1')
      return true
    } catch {
      return false
    }
  }

  async serverVersion(): Promise<string> {
    const [rows] = await this.ensure().query('SELECT VERSION() AS v')
    const v = (rows as { v: string }[])[0]?.v ?? ''
    return `MySQL ${v}`
  }

  currentDatabase(): string | undefined {
    return this.config.database
  }

  private pinned?: mysql.PoolConnection
  async begin(database?: string) {
    const c = await this.ensure().getConnection()
    try { await c.beginTransaction() } catch (error) { c.destroy(); throw error }
    this.pinned = c
  }
  async finish(commit: boolean) {
    const c = this.pinned!
    try {
      await (commit ? c.commit() : c.rollback())
    } finally {
      this.pinned = undefined
      c.destroy()
    }
  }

  private async exec(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    const start = performance.now()
    let conn: mysql.PoolConnection | null = null
    try {
      const pool = this.ensure()
      const timeout = opts?.timeoutMs ?? this.config.timeoutMs ?? 30000
      const selectedDb = opts?.database?.trim() || this.currentDatabase()
      // 独占连接：便于记录 threadId 以支持取消正在执行的查询
      conn = this.pinned ?? await pool.getConnection()
      opts?.control?.check()
      if (selectedDb) {
        // 在同一个连接上先 USE 选中的库，保证后续语句默认落在这个库
        await conn.query(`USE ${quoteIdent('mysql', selectedDb)}`)
      }
      const threadId = Number(conn.threadId)
      opts?.control?.attach(async () => {
        if (!Number.isSafeInteger(threadId) || threadId <= 0) throw new Error('无效的 MySQL 线程标识')
        const admin = await mysql.createConnection(this.connectionOptions())
        try {
          await admin.query({ sql: 'KILL QUERY ' + threadId, timeout: 5000 })
        } finally {
          await admin.end()
        }
      })
      const [rows, fields] = await (params.length ? conn.execute({ sql, timeout, rowsAsArray: false }, params as mysql.ExecuteValues) : conn.query({ sql, timeout, rowsAsArray: false }))
      const maxRows = opts?.maxRows ?? 50000
      if (Array.isArray(rows)) {
        // 结果集（SELECT / SHOW / EXPLAIN）
        let list = rows as Record<string, unknown>[]
        if (list.length > 0 && Array.isArray(list[0])) {
          // 存储过程多结果集：取第一个
          list = list[0] as unknown as Record<string, unknown>[]
        }
        const f = (fields as mysql.FieldPacket[] | undefined) ?? []
        const columns = f.length ? f.map((x) => x.name) : list[0] ? Object.keys(list[0]) : []
        const truncated = list.length > maxRows
        const sliced = truncated ? list.slice(0, maxRows) : list
        return {
          columns,
          rows: sliced.map((r) => serializeRow(r as Record<string, unknown>)),
          rowCount: sliced.length,
          affectedRows: null,
          durationMs: performance.now() - start,
          truncated,
          columnTypes: f.map((x) => String(x.columnType))
        }
      }
      const header = rows as mysql.ResultSetHeader
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: header.affectedRows ?? 0,
        durationMs: performance.now() - start
      }
    } catch (e) {
      return { columns: [], rows: [], rowCount: 0, affectedRows: null, durationMs: performance.now() - start, error: errorToFields(e) }
    } finally {
      await opts?.control?.detach()
      if (!this.pinned) {
        if (opts?.database && opts.database !== this.currentDatabase() || /^\s*use\b/i.test(sql)) conn?.destroy()
        else conn?.release()
      }
    }
  }

  async query(sql: string, opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    return this.exec(sql, opts?.params ?? [], opts)
  }

  async queryStrict(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult> {
    const r = await this.exec(sql, params, opts)
    if (r.error) {
      const err = new Error(r.error.message) as Error & { code?: string }
      err.code = r.error.code
      throw err
    }
    return r
  }

  async listDatabases(): Promise<string[]> {
    const [rows] = await this.ensure().query('SHOW DATABASES')
    return (rows as { Database: string }[]).map((r) => r.Database).sort()
  }

  async listObjects(database?: string): Promise<DbObjects> {
    const db = database || this.currentDatabase()
    if (!db) throw new Error('未指定数据库')
    const pool = this.ensure()
    const [tables] = await pool.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
      [db]
    )
    const [views] = await pool.query(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'VIEW' ORDER BY TABLE_NAME",
      [db]
    )
    const [routines] = await pool.query(
      'SELECT ROUTINE_NAME AS name, ROUTINE_TYPE AS type FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME',
      [db]
    )
    const [triggers] = await pool.query('SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME', [db])
    return {
      tables: (tables as { name: string }[]).map((r) => r.name),
      views: (views as { name: string }[]).map((r) => r.name),
      procedures: (routines as { name: string; type: string }[]).filter((r) => r.type === 'PROCEDURE').map((r) => r.name),
      functions: (routines as { name: string; type: string }[]).filter((r) => r.type === 'FUNCTION').map((r) => r.name),
      triggers: (triggers as { name: string }[]).map((r) => r.name)
    }
  }

  async getTableStructure(database: string | undefined, table: string): Promise<TableStructure> {
    const db = database || this.currentDatabase()
    if (!db) throw new Error('未指定数据库')
    const pool = this.ensure()
    const [colRows] = await pool.query(
      `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY, EXTRA, COLUMN_COMMENT, ORDINAL_POSITION
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
      [db, table]
    )
    const [idxRows] = await pool.query(
      `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX, INDEX_TYPE
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
      [db, table]
    )
    const [fkRows] = await pool.query(
      `SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
      [db, table]
    )
    const cols = colRows as Record<string, string>[]
    const idxMap = new Map<string, { name: string; columns: string[]; unique: boolean; primary: boolean; type?: string }>()
    for (const r of idxRows as Record<string, string>[]) {
      const name = String(r.INDEX_NAME)
      const cur = idxMap.get(name) ?? { name, columns: [], unique: String(r.NON_UNIQUE) === '0', primary: name === 'PRIMARY', type: String(r.INDEX_TYPE) }
      cur.columns.push(String(r.COLUMN_NAME))
      idxMap.set(name, cur)
    }
    const fkMap = new Map<string, { name: string; columns: string[]; refTable: string; refColumns: string[]; onDelete?: string; onUpdate?: string }>()
    for (const r of fkRows as Record<string, string>[]) {
      const name = String(r.CONSTRAINT_NAME)
      const cur = fkMap.get(name) ?? {
        name,
        columns: [],
        refTable: String(r.REFERENCED_TABLE_NAME),
        refColumns: [],
        onDelete: String(r.DELETE_RULE),
        onUpdate: String(r.UPDATE_RULE)
      }
      cur.columns.push(String(r.COLUMN_NAME))
      cur.refColumns.push(String(r.REFERENCED_COLUMN_NAME))
      fkMap.set(name, cur)
    }
    const ddl = await this.getTableDdl(db, table)
    const [tblRows] = await pool.query('SELECT TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [db, table])
    return {
      database: db,
      table,
      columns: cols.map((c, i) => ({
        name: c.COLUMN_NAME,
        dataType: c.COLUMN_TYPE,
        nullable: c.IS_NULLABLE === 'YES',
        defaultValue: c.COLUMN_DEFAULT ?? null,
        primaryKey: c.COLUMN_KEY === 'PRI',
        autoIncrement: /auto_increment/i.test(c.EXTRA || ''),
        comment: c.COLUMN_COMMENT || '',
        ordinal: i + 1
      })),
      indexes: [...idxMap.values()],
      foreignKeys: [...fkMap.values()],
      ddl,
      comment: (tblRows as { TABLE_COMMENT?: string }[])[0]?.TABLE_COMMENT || ''
    }
  }

  async getTableDdl(database: string | undefined, table: string): Promise<string | null> {
    const db = database || this.currentDatabase()
    if (!db) return null
    try {
      const [rows] = await this.ensure().query(`SHOW CREATE TABLE ${quoteTableRef('mysql', { database: db, table })}`)
      const r = (rows as Record<string, string>[])[0]
      return r?.['Create Table'] ?? r?.['Create View'] ?? null
    } catch {
      return null
    }
  }

  async getObjectDefinition(database: string | undefined, type: DbObjectType, name: string): Promise<string | null> {
    const db = database || this.currentDatabase()
    if (!db) return null
    const ref = `${quoteIdent('mysql', db)}.${quoteIdent('mysql', name)}`
    const stmt =
      type === 'view'
        ? `SHOW CREATE VIEW ${ref}`
        : type === 'procedure'
          ? `SHOW CREATE PROCEDURE ${ref}`
          : type === 'function'
            ? `SHOW CREATE FUNCTION ${ref}`
            : `SHOW CREATE TRIGGER ${ref}`
    try {
      const [rows] = await this.ensure().query(stmt)
      const row = (rows as Record<string, unknown>[])[0]
      if (!row) return null
      const preferred = Object.keys(row).find((k) => /^(Create (View|Procedure|Function|Trigger)|SQL Original Statement)$/i.test(k))
      if (preferred && row[preferred]) return String(row[preferred])
      const fallback = Object.values(row).find((v) => typeof v === 'string' && /\bCREATE\b/i.test(v))
      return fallback ? String(fallback) : null
    } catch {
      return null
    }
  }

  async getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult> {
    const db = req.database || this.currentDatabase()
    if (!db) throw new Error('未指定数据库')
    const start = performance.now()
    const pool = this.ensure()
    const ref = quoteTableRef('mysql', { database: db, table: req.table })
    const pb = new ParamBuilder('mysql')
    const where = buildWhereClause('mysql', req.filters, pb)
    const [countRows] = await pool.query(`SELECT COUNT(*) AS cnt FROM ${ref}${where}`, pb.params)
    const total = Number((countRows as { cnt: number }[])[0]?.cnt ?? 0)
    const order = buildOrderBy('mysql', req.orderBy)
    const { suffix } = buildPagination('mysql', req.page * req.pageSize, req.pageSize)
    const query = `SELECT * FROM ${ref}${where}${order}${suffix}`
    const [rows, fields] = await pool.query(query, pb.params)
    const f = (fields as mysql.FieldPacket[] | undefined) ?? []
    const structure = await this.getTableStructure(db, req.table)
    const columns = f.length
      ? f.map((x) => ({ name: x.name, dataType: String(x.columnType) }))
      : structure.columns.map((c) => ({ name: c.name, dataType: c.dataType, primaryKey: c.primaryKey }))
    return {
      columns,
      rows: (rows as Record<string, unknown>[]).map(serializeRow),
      total,
      page: req.page,
      pageSize: req.pageSize,
      durationMs: performance.now() - start,
      primaryKeys: structure.columns.filter((c) => c.primaryKey).map((c) => c.name),
      query,
      countQuery: `SELECT COUNT(*) AS cnt FROM ${ref}${where}`
    }
  }

  async insertRow(req: RowMutationRequest): Promise<RowMutationResponse> {
    return runInsert(this, req)
  }

  async updateRow(req: RowMutationRequest): Promise<RowMutationResponse> {
    return runUpdate(this, req)
  }

  async deleteRow(req: RowMutationRequest): Promise<RowMutationResponse> {
    return runDelete(this, req)
  }

  async explain(sql: string, database?: string): Promise<ExplainResponse> {
    const start = performance.now()
    const r = await this.exec(`EXPLAIN ${sql}`, [], { database })
    if (r.error) {
      return { ok: false, dialect: 'mysql', planText: '', durationMs: performance.now() - start, source: 'native', error: r.error.message }
    }
    return {
      ok: true,
      dialect: 'mysql',
      planText: formatMysqlExplain(r.rows),
      planRows: r.rows,
      durationMs: performance.now() - start,
      source: 'native'
    }
  }
}

function formatMysqlExplain(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? 'NULL').length)))
  const line = (vals: string[]): string => vals.map((v, i) => v.padEnd(widths[i])).join(' | ')
  return [line(cols), widths.map((w) => '-'.repeat(w)).join('-+-'), ...rows.map((r) => line(cols.map((c) => String(r[c] ?? 'NULL'))))].join('\n')
}