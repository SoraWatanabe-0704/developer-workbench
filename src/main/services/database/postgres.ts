import pg from 'pg'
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
  generateCreateTableDdl,
  quoteIdent,
  quoteTableRef,
  serializeRow
} from './helpers'
import { runDelete, runInsert, runUpdate } from './mutations'
import type { DbAdapter, QueryOptions, RawQueryResult } from './types'

const SCHEMA = 'public'

export class PostgresAdapter implements DbAdapter {
  readonly dialect = 'postgres' as const
  private pool: pg.Pool | null = null
  /** 按数据库名懒加载的额外连接池（SQL 编辑器选中非默认数据库时使用） */
  private dbPools = new Map<string, pg.Pool>()

  constructor(
    readonly connectionId: string,
    private config: ConnectionConfig,
    private secrets: Record<string, string>
  ) {}

  private ensure(): pg.Pool {
    if (!this.pool) throw new Error('PostgreSQL 连接尚未建立')
    return this.pool
  }

  private poolFor(database?: string): pg.Pool {
    const def = this.config.database || 'postgres'
    const db = database?.trim() || def
    if (db === def) return this.ensure()
    let p = this.dbPools.get(db)
    if (!p) {
      p = new pg.Pool({
        host: this.config.host || '127.0.0.1',
        port: this.config.port || 5432,
        user: this.config.username || 'postgres',
        password: this.secrets.password || '',
        database: db,
        connectionTimeoutMillis: this.config.timeoutMs || 10000,
        ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
        max: 2,
        idleTimeoutMillis: 30000
      })
      // 池内连接出错时避免未处理的 error 事件导致主进程崩溃
      p.on('error', () => undefined)
      this.dbPools.set(db, p)
    }
    return p
  }

  async connect(): Promise<void> {
    this.pool = new pg.Pool({
      host: this.config.host || '127.0.0.1',
      port: this.config.port || 5432,
      user: this.config.username || 'postgres',
      password: this.secrets.password || '',
      database: this.config.database || 'postgres',
      connectionTimeoutMillis: this.config.timeoutMs || 10000,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      max: 4,
      idleTimeoutMillis: 30000
    })
    // 验证连接可用
    const client = await this.pool.connect()
    client.release()
  }

  async close(): Promise<void> {
    try {
      await this.pool?.end()
    } catch {
      /* ignore */
    }
    this.pool = null
    for (const p of this.dbPools.values()) {
      try {
        await p.end()
      } catch {
        /* ignore */
      }
    }
    this.dbPools.clear()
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
    const res = await this.ensure().query('SELECT version() AS v')
    const v = String(res.rows[0]?.v ?? '')
    return v.split(',')[0] || v
  }

  currentDatabase(): string | undefined {
    return this.config.database || 'postgres'
  }

  private pinned?: pg.PoolClient
  async begin(database?: string) {
    const c = await this.poolFor(database).connect()
    try { await c.query('BEGIN') } catch (error) { c.release(true); throw error }
    this.pinned = c
  }
  async finish(commit: boolean) {
    const c = this.pinned!
    try {
      const result = await c.query(commit ? 'COMMIT' : 'ROLLBACK')
      if (commit && result.command !== 'COMMIT') throw new Error('事务已回滚')
    } finally {
      this.pinned = undefined
      c.release(true)
    }
  }

  private async exec(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    const start = performance.now()
    let client: pg.PoolClient | null = null
    try {
      client = this.pinned ?? await this.poolFor(opts?.database).connect()
      if (opts?.timeoutMs) await client.query('SET statement_timeout = ' + Math.trunc(opts.timeoutMs))
      const pid = Number((client as unknown as { processID: number }).processID)
      opts?.control?.attach(async () => {
        if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('无效的 PostgreSQL 进程标识')
        const admin = new pg.Client({
          host: this.config.host || '127.0.0.1', port: this.config.port || 5432,
          user: this.config.username || 'postgres', password: this.secrets.password || '',
          database: opts?.database || this.currentDatabase(), ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
          connectionTimeoutMillis: this.config.timeoutMs || 10000, query_timeout: 5000
        })
        try {
          await admin.connect()
          const result = await admin.query('SELECT pg_cancel_backend($1) AS stopped', [pid])
          if (!result.rows[0]?.stopped) throw new Error('PostgreSQL 未能取消该查询')
        } finally {
          await admin.end()
        }
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res: any = await (client.query as any)({ text: sql, values: params, rowMode: 'object' })
      const maxRows = opts?.maxRows ?? 50000
      const fields: { name: string; dataTypeID?: number }[] = res.fields ?? []
      if (fields.length > 0) {
        const all = res.rows as Record<string, unknown>[]
        const truncated = all.length > maxRows
        const rows = (truncated ? all.slice(0, maxRows) : all).map(serializeRow)
        return {
          columns: fields.map((f: { name: string }) => f.name),
          rows,
          rowCount: rows.length,
          affectedRows: null,
          durationMs: performance.now() - start,
          truncated,
          columnTypes: fields.map((f: { dataTypeID?: number }) => String(f.dataTypeID))
        }
      }
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: typeof res.rowCount === 'number' ? res.rowCount : 0,
        durationMs: performance.now() - start
      }
    } catch (e) {
      return { columns: [], rows: [], rowCount: 0, affectedRows: null, durationMs: performance.now() - start, error: errorToFields(e) }
    } finally {
      await opts?.control?.detach()
      try {
        if (!this.pinned) client?.release(!!opts?.timeoutMs)
      } catch {
        /* ignore */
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
    const res = await this.ensure().query('SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname')
    return res.rows.map((r) => String(r.datname))
  }

  async listObjects(database?: string, schema = SCHEMA): Promise<DbObjects> {
    const pool = this.poolFor(database)
    const tables = await pool.query("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY table_name", [schema])
    const views = await pool.query("SELECT table_name AS name FROM information_schema.views WHERE table_schema = $1 ORDER BY table_name", [schema])
    const routines = await pool.query('SELECT routine_name AS name, routine_type AS type FROM information_schema.routines WHERE routine_schema = $1 ORDER BY routine_name', [schema])
    const triggers = await pool.query('SELECT trigger_name AS name FROM information_schema.triggers WHERE trigger_schema = $1 ORDER BY trigger_name', [schema])
    return {
      tables: tables.rows.map((r) => String(r.name)),
      views: views.rows.map((r) => String(r.name)),
      procedures: routines.rows.filter((r) => r.type === 'PROCEDURE').map((r) => String(r.name)),
      functions: routines.rows.filter((r) => r.type === 'FUNCTION').map((r) => String(r.name)),
      triggers: triggers.rows.map((r) => String(r.name))
    }
  }

  private pgType(row: Record<string, unknown>): string {
    const dt = String(row.data_type)
    const udt = String(row.udt_name || '')
    if (dt === 'USER-DEFINED') return udt
    if (dt === 'ARRAY') return udt.replace(/^_/, '') + '[]'
    if (dt === 'character varying' && row.character_maximum_length) return `character varying(${row.character_maximum_length})`
    if (dt === 'character' && row.character_maximum_length) return `character(${row.character_maximum_length})`
    if ((dt === 'numeric' || dt === 'decimal') && row.numeric_precision) {
      return row.numeric_scale !== null && row.numeric_scale !== undefined ? `numeric(${row.numeric_precision},${row.numeric_scale})` : `numeric(${row.numeric_precision})`
    }
    return dt
  }

  async getTableStructure(database: string | undefined, table: string, schema = SCHEMA): Promise<TableStructure> {
    const pool = this.poolFor(database)
    const colsRes = await pool.query(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale, ordinal_position,
         col_description(to_regclass(format('%I.%I',table_schema,table_name)),ordinal_position::integer) AS column_comment
       FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
      [schema, table]
    )
    const pkRes = await pool.query(
      `SELECT kcu.column_name FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name
       WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'PRIMARY KEY'`,
      [schema, table]
    )
    const pkSet = new Set(pkRes.rows.map((r) => String(r.column_name)))
    const idxRes = await pool.query('SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname', [schema, table])
    const indexes = idxRes.rows.map((r) => {
      const def = String(r.indexdef)
      const m = def.match(/\((.*)\)/)
      const cols = m ? m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '').replace(/\s+(ASC|DESC).*$/i, '')) : []
      return { name: String(r.indexname), columns: cols, unique: /CREATE UNIQUE/i.test(def), primary: /PRIMARY KEY/i.test(def) }
    })
    const fkRes = await pool.query(
      `SELECT tc.constraint_name, kcu.column_name, ccu.table_name AS ref_table, ccu.column_name AS ref_column, rc.delete_rule, rc.update_rule
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
       LEFT JOIN information_schema.referential_constraints rc ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
       WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'FOREIGN KEY'`,
      [schema, table]
    )
    const fkMap = new Map<string, { name: string; columns: string[]; refTable: string; refColumns: string[]; onDelete?: string; onUpdate?: string }>()
    for (const r of fkRes.rows) {
      const name = String(r.constraint_name)
      const cur = fkMap.get(name) ?? {
        name,
        columns: [],
        refTable: String(r.ref_table),
        refColumns: [],
        onDelete: r.delete_rule ? String(r.delete_rule) : undefined,
        onUpdate: r.update_rule ? String(r.update_rule) : undefined
      }
      cur.columns.push(String(r.column_name))
      cur.refColumns.push(String(r.ref_column))
      fkMap.set(name, cur)
    }
    const columns = colsRes.rows.map((r, i) => ({
      name: String(r.column_name),
      dataType: this.pgType(r),
      comment:r.column_comment||undefined,
      nullable: r.is_nullable === 'YES',
      defaultValue: r.column_default !== null && r.column_default !== undefined ? String(r.column_default) : null,
      primaryKey: pkSet.has(String(r.column_name)),
      autoIncrement: /nextval\(/i.test(String(r.column_default || '')) || /GENERATED/i.test(String(r.column_default || '')),
      ordinal: i + 1
    }))
    let ddl: string | null = null
    if (columns.length) {
      ddl = generateCreateTableDdl('postgres', quoteTableRef('postgres', { schema, table }), columns, [...pkSet])
    }
    return { database: database || this.currentDatabase(), schema, table, columns, indexes, foreignKeys: [...fkMap.values()], ddl }
  }

  async getTableDdl(database: string | undefined, table: string): Promise<string | null> {
    try {
      const s = await this.getTableStructure(database, table)
      return s.ddl
    } catch {
      return null
    }
  }

  async getObjectDefinition(_database: string | undefined, type: DbObjectType, name: string,schema=SCHEMA): Promise<string | null> {
    const pool = this.poolFor(_database)
    try {
      if (type === 'view') {
        const r = await pool.query(
          "SELECT pg_get_viewdef(c.oid, true) AS ddl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('v','m') LIMIT 1",
          [schema, name]
        )
        const def = r.rows[0]?.ddl
        return def ? `CREATE OR REPLACE VIEW ${quoteIdent('postgres', schema)}.${quoteIdent('postgres', name)} AS\n${String(def)}` : null
      }
      if (type === 'trigger') {
        const r = await pool.query(
          'SELECT pg_get_triggerdef(t.oid) AS ddl FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND t.tgname = $2 AND NOT t.tgisinternal LIMIT 1',
          [schema, name]
        )
        const def = r.rows[0]?.ddl
        return def ? String(def) : null
      }
      const r = await pool.query(
        'SELECT pg_get_functiondef(p.oid) AS ddl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 AND p.proname = $2 ORDER BY p.oid',
        [schema, name]
      )
      const defs = r.rows.map((row) => row.ddl).filter(Boolean).map((x) => String(x))
      return defs.length ? defs.join('\n\n-- ----\n\n') : null
    } catch {
      return null
    }
  }

  async getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult> {
    const start = performance.now()
    const pool = this.poolFor(req.database)
    const ref = quoteTableRef('postgres', { schema: req.schema || SCHEMA, table: req.table })
    const pb = new ParamBuilder('postgres')
    const where = buildWhereClause('postgres', req.filters, pb)
    const countRes = await pool.query(`SELECT COUNT(*)::bigint AS cnt FROM ${ref}${where}`, pb.params)
    const total = Number(countRes.rows[0]?.cnt ?? 0)
    const order = buildOrderBy('postgres', req.orderBy)
    const { suffix } = buildPagination('postgres', req.page * req.pageSize, req.pageSize)
    const query = `SELECT * FROM ${ref}${where}${order}${suffix}`
    const res = await pool.query(query, pb.params)
    const structure = await this.getTableStructure(req.database, req.table, req.schema)
    return {
      columns: (res.fields ?? []).map((f) => ({ name: f.name })),
      rows: (res.rows as Record<string, unknown>[]).map(serializeRow),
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
    try {
      const res = await this.poolFor(database).query(`EXPLAIN (FORMAT JSON) ${sql}`)
      const plan = res.rows[0]?.['QUERY PLAN']
      const planText = JSON.stringify(plan, null, 2)
      return { ok: true, dialect: 'postgres', planText, durationMs: performance.now() - start, source: 'native' }
    } catch (e) {
      return { ok: false, dialect: 'postgres', planText: '', durationMs: performance.now() - start, source: 'native', error: (e as Error).message }
    }
  }
}