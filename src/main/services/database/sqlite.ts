import Database from 'better-sqlite3'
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
  serializeRow
} from './helpers'
import { runDelete, runInsert, runUpdate } from './mutations'
import type { DbAdapter, QueryOptions, RawQueryResult } from './types'

export class SqliteAdapter implements DbAdapter {
  readonly dialect = 'sqlite' as const
  private db: Database.Database | null = null

  constructor(
    readonly connectionId: string,
    private config: ConnectionConfig
  ) {}

  private ensure(): Database.Database {
    if (!this.db) throw new Error('SQLite 连接尚未建立')
    return this.db
  }

  async connect(): Promise<void> {
    const file = this.config.filePath?.trim()
    if (!file) throw new Error('请指定 SQLite 数据库文件路径')
    this.db = new Database(file, { fileMustExist: false })
    this.db.pragma('busy_timeout = 5000')
    this.db.pragma('foreign_keys = ON')
  }

  async close(): Promise<void> {
    try {
      this.db?.close()
    } catch {
      /* ignore */
    }
    this.db = null
  }

  async ping(): Promise<boolean> {
    try {
      this.ensure().prepare('SELECT 1').get()
      return true
    } catch {
      return false
    }
  }

  async serverVersion(): Promise<string> {
    const row = this.ensure().prepare('SELECT sqlite_version() AS v').get() as { v: string }
    return `SQLite ${row.v}`
  }

  currentDatabase(): string | undefined {
    return this.config.database || 'main'
  }

  async begin() { this.ensure().exec('BEGIN') }
  async finish(commit: boolean) { this.ensure().exec(commit ? 'COMMIT' : 'ROLLBACK') }

  private runQuery(sql: string, params: unknown[] = [], opts?: QueryOptions): RawQueryResult & { error?: ReturnType<typeof errorToFields> } {
    const db = this.ensure()
    const start = performance.now()
    try {
      const stmt = db.prepare(sql)
      const maxRows = opts?.maxRows ?? 50000
      if (stmt.reader) {
        const cols = stmt.columns().map((c) => c.name)
        const raw: Record<string, unknown>[] = []
        for (const row of stmt.iterate(...params)) {
          raw.push(row as Record<string, unknown>)
          if (raw.length > maxRows && stmt.readonly) break
        }
        const truncated = raw.length > maxRows
        const sliced = truncated ? raw.slice(0, maxRows) : raw
        return {
          columns: cols,
          rows: sliced.map(serializeRow),
          rowCount: sliced.length,
          affectedRows: null,
          durationMs: performance.now() - start,
          truncated
        }
      }
      const info = stmt.run(...params)
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: info.changes,
        durationMs: performance.now() - start
      }
    } catch (e) {
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: null,
        durationMs: performance.now() - start,
        error: errorToFields(e)
      }
    }
  }

  async query(sql: string, opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    return this.runQuery(sql, opts?.params ?? [], opts)
  }

  async queryStrict(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult> {
    const r = this.runQuery(sql, params, opts)
    if (r.error) {
      const err = new Error(r.error.message) as Error & { code?: string }
      err.code = r.error.code
      throw err
    }
    return r
  }

  async listDatabases(): Promise<string[]> {
    const rows = this.ensure().prepare('PRAGMA database_list').all() as { name: string }[]
    return rows.map((r) => r.name)
  }

  async listObjects(database?: string): Promise<DbObjects> {
    const dbName = database || this.currentDatabase() || 'main'
    const q = quoteIdent('sqlite', dbName)
    const rows = this.ensure()
      .prepare(`SELECT name, type FROM ${q}.sqlite_master WHERE type IN ('table','view','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as { name: string; type: string }[]
    return {
      tables: rows.filter((r) => r.type === 'table').map((r) => r.name),
      views: rows.filter((r) => r.type === 'view').map((r) => r.name),
      procedures: [],
      functions: [],
      triggers: rows.filter((r) => r.type === 'trigger').map((r) => r.name)
    }
  }

  async getTableStructure(database: string | undefined, table: string): Promise<TableStructure> {
    const dbName = database || this.currentDatabase() || 'main'
    const db = this.ensure()
    const q = quoteIdent('sqlite', dbName)
    const t = quoteIdent('sqlite', table)
    const colsRaw = db.prepare(`PRAGMA ${q}.table_xinfo(${t})`).all() as {
      cid: number
      name: string
      type: string
      notnull: number
      dflt_value: string | null
      pk: number
      hidden?: number
    }[]
    const cols = colsRaw.filter((c) => c.hidden !== 1)
    const indexesRaw = db.prepare(`PRAGMA ${q}.index_list(${t})`).all() as { name: string; unique: number; origin: string; partial: number }[]
    const indexes = indexesRaw.map((ix) => {
      const info = db.prepare(`PRAGMA ${q}.index_info(${quoteIdent('sqlite', ix.name)})`).all() as { name: string }[]
      return {
        name: ix.name,
        columns: info.map((c) => c.name),
        unique: !!ix.unique,
        primary: ix.origin === 'pk',
        type: ix.origin
      }
    })
    const fksRaw = db.prepare(`PRAGMA ${q}.foreign_key_list(${t})`).all() as {
      id: number
      seq: number
      table: string
      from: string
      to: string
      on_update: string
      on_delete: string
    }[]
    const fkMap = new Map<number, { columns: string[]; refColumns: string[]; refTable: string; onDelete?: string; onUpdate?: string }>()
    for (const fk of fksRaw) {
      const cur = fkMap.get(fk.id) ?? { columns: [], refColumns: [], refTable: fk.table, onDelete: fk.on_delete, onUpdate: fk.on_update }
      cur.columns.push(fk.from)
      cur.refColumns.push(fk.to)
      fkMap.set(fk.id, cur)
    }
    const foreignKeys = [...fkMap.entries()].map(([id, fk]) => ({
      name: `fk_${table}_${id}`,
      columns: fk.columns,
      refTable: fk.refTable,
      refColumns: fk.refColumns,
      onDelete: fk.onDelete,
      onUpdate: fk.onUpdate
    }))
    const ddlRow = db.prepare(`SELECT sql FROM ${q}.sqlite_master WHERE type IN ('table','view') AND name = ?`).get(table) as { sql?: string } | undefined
    return {
      database: dbName,
      table,
      columns: cols.map((c, idx) => ({
        name: c.name,
        dataType: c.type || 'ANY',
        nullable: !c.notnull && c.pk === 0,
        defaultValue: c.dflt_value,
        primaryKey: c.pk > 0,
        autoIncrement: c.pk > 0 && /integer/i.test(c.type || ''),
        ordinal: idx + 1
      })),
      indexes,
      foreignKeys,
      ddl: ddlRow?.sql ?? null
    }
  }

  async getTableDdl(database: string | undefined, table: string): Promise<string | null> {
    const dbName = database || this.currentDatabase() || 'main'
    const q = quoteIdent('sqlite', dbName)
    const row = this.ensure().prepare(`SELECT sql FROM ${q}.sqlite_master WHERE name = ?`).get(table) as { sql?: string } | undefined
    return row?.sql ?? null
  }

  async getObjectDefinition(database: string | undefined, type: DbObjectType, name: string): Promise<string | null> {
    if (type === 'procedure' || type === 'function') return null
    const dbName = database || this.currentDatabase() || 'main'
    const q = quoteIdent('sqlite', dbName)
    const row = this.ensure()
      .prepare(`SELECT sql FROM ${q}.sqlite_master WHERE name = ? AND type = ?`)
      .get(name, type) as { sql?: string } | undefined
    return row?.sql ?? null
  }

  async getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult> {
    const dbName = req.database || this.currentDatabase() || 'main'
    const db = this.ensure()
    const start = performance.now()
    const ref = `${quoteIdent('sqlite', dbName)}.${quoteIdent('sqlite', req.table)}`
    const pb = new ParamBuilder('sqlite')
    const where = buildWhereClause('sqlite', req.filters, pb)
    const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM ${ref}${where}`).get(...pb.params) as { cnt: number }
    const order = buildOrderBy('sqlite', req.orderBy)
    const { suffix } = buildPagination('sqlite', req.page * req.pageSize, req.pageSize)
    const query = `SELECT * FROM ${ref}${where}${order || ' ORDER BY rowid'}${suffix}`
    let rows: Record<string, unknown>[]
    let queryUsed = query
    try {
      rows = db.prepare(query).all(...pb.params) as Record<string, unknown>[]
    } catch {
      // WITHOUT ROWID 表回退
      queryUsed = `SELECT * FROM ${ref}${where}${order}${suffix}`
      rows = db.prepare(queryUsed).all(...pb.params) as Record<string, unknown>[]
    }
    const structure = await this.getTableStructure(dbName, req.table)
    const pkCols = structure.columns.filter((c) => c.primaryKey).map((c) => c.name)
    const columns = structure.columns.map((c) => ({ name: c.name, dataType: c.dataType, primaryKey: c.primaryKey }))
    return {
      columns: columns.length ? columns : rows[0] ? Object.keys(rows[0]).map((k) => ({ name: k })) : [],
      rows: rows.map(serializeRow),
      total: countRow.cnt,
      page: req.page,
      pageSize: req.pageSize,
      durationMs: performance.now() - start,
      primaryKeys: pkCols,
      query: queryUsed,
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
    const r = this.runQuery(`EXPLAIN QUERY PLAN ${sql}`)
    if (r.error) {
      return { ok: false, dialect: 'sqlite', planText: '', durationMs: performance.now() - start, source: 'native', error: r.error.message }
    }
    const planText = r.rows.map((row) => `${'  '.repeat(Number(row.parent ?? 0))}${row.detail}`).join('\n')
    return { ok: true, dialect: 'sqlite', planText, planRows: r.rows, durationMs: performance.now() - start, source: 'native' }
  }
}