import oracledb from 'oracledb'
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

// CLOB 直接取为字符串
try {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(oracledb as any).fetchAsString = [(oracledb as any).CLOB]
} catch {
  /* ignore */
}

/**
 * Oracle 适配器（node-oracledb Thin 模式，无需 Instant Client）
 * 说明：Oracle 需要单独验证驱动、运行环境及部署兼容性（见 PRD 13.1）。
 */
export class OracleAdapter implements DbAdapter {
  readonly dialect = 'oracle' as const
  private pool: oracledb.Pool | null = null

  constructor(
    readonly connectionId: string,
    private config: ConnectionConfig,
    private secrets: Record<string, string>
  ) {}

  private ensure(): oracledb.Pool {
    if (!this.pool) throw new Error('Oracle 连接尚未建立')
    return this.pool
  }

  private connectString(): string {
    const host = this.config.host || '127.0.0.1'
    const port = this.config.port || 1521
    const svc = this.config.serviceName || this.config.database || ''
    return svc ? `${host}:${port}/${svc}` : `${host}:${port}`
  }

  async connect(): Promise<void> {
    this.pool = await oracledb.createPool({
      user: this.config.username || '',
      password: this.secrets.password || '',
      connectString: this.connectString(),
      poolMin: 0,
      poolMax: 4,
      poolIncrement: 1,
      queueTimeout: this.config.timeoutMs || 15000
    })
    const conn = await this.pool.getConnection()
    await conn.close()
  }

  async close(): Promise<void> {
    try {
      await (this.pool as unknown as { close(drain?: boolean): Promise<void> } | null)?.close(false)
    } catch {
      /* ignore */
    }
    this.pool = null
  }

  async ping(): Promise<boolean> {
    let conn: oracledb.Connection | null = null
    try {
      conn = await this.ensure().getConnection()
      await conn.execute('SELECT 1 FROM dual')
      return true
    } catch {
      return false
    } finally {
      try {
        await conn?.close()
      } catch {
        /* ignore */
      }
    }
  }

  async serverVersion(): Promise<string> {
    const r = await this.queryStrict('SELECT banner FROM v$version WHERE ROWNUM = 1')
    return String(r.rows[0]?.BANNER ?? 'Oracle')
  }

  currentDatabase(): string | undefined {
    return this.config.username ? this.config.username.toUpperCase() : undefined
  }

  private pinned?: oracledb.Connection
  async begin(database?: string) {
    const c = await this.ensure().getConnection()

    this.pinned = c
  }
  async finish(commit: boolean) {
    const c = this.pinned!
    try {
      await (commit ? c.commit() : c.rollback())
    } finally {
      this.pinned = undefined
      await c.close()
    }
  }

  private async exec(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    const start = performance.now()
    let conn: oracledb.Connection | null = null
    try {
      conn = this.pinned ?? await this.ensure().getConnection()
      conn.callTimeout = opts?.timeoutMs || this.config.timeoutMs || 30000
      opts?.control?.check()
      const selectedDb = opts?.database?.trim() || this.currentDatabase()
      if (selectedDb) {
        await conn.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${quoteIdent('oracle', selectedDb)}`)
      }
      const maxRows = opts?.maxRows ?? 50000
      const active = conn
      opts?.control?.attach(async () => { await active.break() })
      const res = await conn.execute(sql, params as oracledb.BindParameters, {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        maxRows: maxRows + 1,
        autoCommit: !this.pinned
      })
      if (res.metaData && res.metaData.length > 0) {
        const all = (res.rows ?? []) as unknown as Record<string, unknown>[]
        const truncated = all.length > maxRows
        const sliced = truncated ? all.slice(0, maxRows) : all
        return {
          columns: res.metaData.map((m: { name: string }) => m.name),
          rows: sliced.map((r) => serializeRow(r)),
          rowCount: sliced.length,
          affectedRows: null,
          durationMs: performance.now() - start,
          truncated
        }
      }
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: typeof (res as { rowsAffected?: unknown }).rowsAffected === 'number' ? ((res as { rowsAffected?: number }).rowsAffected as number) : 0,
        durationMs: performance.now() - start
      }
    } catch (e) {
      return { columns: [], rows: [], rowCount: 0, affectedRows: null, durationMs: performance.now() - start, error: errorToFields(e) }
    } finally {
      await opts?.control?.detach()
      try {
        if (!this.pinned) await conn?.close()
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
    const r = await this.queryStrict('SELECT username AS name FROM all_users ORDER BY username')
    return r.rows.map((x) => String(x.NAME ?? x.name))
  }

  async listObjects(database?: string): Promise<DbObjects> {
    const owner = (database || this.currentDatabase() || '').toUpperCase()
    if (!owner) return { tables: [], views: [], procedures: [], functions: [], triggers: [] }
    const tables = await this.queryStrict('SELECT table_name AS name FROM all_tables WHERE owner = :p1 ORDER BY table_name', [owner])
    const views = await this.queryStrict('SELECT view_name AS name FROM all_views WHERE owner = :p1 ORDER BY view_name', [owner])
    const objs = await this.queryStrict("SELECT object_name AS name, object_type AS type FROM all_objects WHERE owner = :p1 AND object_type IN ('PROCEDURE','FUNCTION','TRIGGER') ORDER BY object_name", [owner])
    const pick = (t: string): string[] => objs.rows.filter((r) => String(r.TYPE) === t).map((r) => String(r.NAME))
    return {
      tables: tables.rows.map((r) => String(r.NAME)),
      views: views.rows.map((r) => String(r.NAME)),
      procedures: pick('PROCEDURE'),
      functions: pick('FUNCTION'),
      triggers: pick('TRIGGER')
    }
  }

  async getTableStructure(database: string | undefined, table: string): Promise<TableStructure> {
    const owner = (database || this.currentDatabase() || '').toUpperCase()
    const t = table.toUpperCase()
    const cols = await this.queryStrict(
      `SELECT column_name, data_type, data_length, data_precision, data_scale, nullable, data_default, column_id,
       (SELECT comments FROM all_col_comments k WHERE k.owner=c.owner AND k.table_name=c.table_name AND k.column_name=c.column_name) AS column_comment
       FROM all_tab_columns c WHERE owner = :p1 AND table_name = :p2 ORDER BY column_id`,
      [owner, t]
    )
    const pk = await this.queryStrict(
      `SELECT cc.column_name FROM all_constraints c JOIN all_cons_columns cc ON c.owner = cc.owner AND c.constraint_name = cc.constraint_name
       WHERE c.owner = :p1 AND c.table_name = :p2 AND c.constraint_type = 'P'`,
      [owner, t]
    )
    const pkSet = new Set(pk.rows.map((r) => String(r.COLUMN_NAME)))
    const idx = await this.queryStrict(
      `SELECT i.index_name, i.uniqueness, ic.column_name, ic.column_position FROM all_indexes i
       JOIN all_ind_columns ic ON i.owner = ic.index_owner AND i.index_name = ic.index_name
       WHERE i.table_owner = :p1 AND i.table_name = :p2 ORDER BY i.index_name, ic.column_position`,
      [owner, t]
    )
    const idxMap = new Map<string, { name: string; columns: string[]; unique: boolean; primary: boolean }>()
    for (const r of idx.rows) {
      const name = String(r.INDEX_NAME)
      const cur = idxMap.get(name) ?? { name, columns: [], unique: String(r.UNIQUENESS) === 'UNIQUE', primary: false }
      cur.columns.push(String(r.COLUMN_NAME))
      idxMap.set(name, cur)
    }
    const fks = await this.queryStrict(
      `SELECT c.constraint_name, cc.column_name, r.table_name AS ref_table, rcc.column_name AS ref_column, c.delete_rule
       FROM all_constraints c
       JOIN all_cons_columns cc ON c.owner = cc.owner AND c.constraint_name = cc.constraint_name
       JOIN all_constraints r ON c.r_owner = r.owner AND c.r_constraint_name = r.constraint_name
       JOIN all_cons_columns rcc ON r.owner = rcc.owner AND r.constraint_name = rcc.constraint_name AND rcc.position = cc.position
       WHERE c.constraint_type = 'R' AND c.owner = :p1 AND c.table_name = :p2 ORDER BY c.constraint_name, cc.position`,
      [owner, t]
    )
    const fkMap = new Map<string, { name: string; columns: string[]; refTable: string; refColumns: string[]; onDelete?: string }>()
    for (const r of fks.rows) {
      const name = String(r.CONSTRAINT_NAME)
      const cur = fkMap.get(name) ?? { name, columns: [], refTable: String(r.REF_TABLE), refColumns: [], onDelete: String(r.DELETE_RULE || '') }
      cur.columns.push(String(r.COLUMN_NAME))
      cur.refColumns.push(String(r.REF_COLUMN))
      fkMap.set(name, cur)
    }
    const columns = cols.rows.map((r, i) => {
      let dt = String(r.DATA_TYPE)
      if (dt === 'NUMBER' && r.DATA_PRECISION !== null && r.DATA_PRECISION !== undefined) {
        dt += r.DATA_SCALE ? `(${r.DATA_PRECISION},${r.DATA_SCALE})` : `(${r.DATA_PRECISION})`
      } else if ((dt === 'VARCHAR2' || dt === 'NVARCHAR2' || dt === 'CHAR' || dt === 'NCHAR') && r.DATA_LENGTH && Number(r.DATA_LENGTH) <= 4000) {
        dt += `(${r.DATA_LENGTH})`
      }
      return {
        name: String(r.COLUMN_NAME),
        dataType: dt,
        comment:r.COLUMN_COMMENT?String(r.COLUMN_COMMENT):undefined,
        nullable: String(r.NULLABLE) === 'Y',
        defaultValue: r.DATA_DEFAULT !== null && r.DATA_DEFAULT !== undefined ? String(r.DATA_DEFAULT).trim() : null,
        primaryKey: pkSet.has(String(r.COLUMN_NAME)),
        autoIncrement: false,
        ordinal: i + 1
      }
    })
    let ddl: string | null = await this.getTableDdl(owner, t)
    if (!ddl && columns.length) {
      ddl = generateCreateTableDdl('oracle', quoteTableRef('oracle', { schema: owner, table: t }), columns, [...pkSet])
    }
    return { database: owner, schema: owner, table: t, columns, indexes: [...idxMap.values()], foreignKeys: [...fkMap.values()], ddl }
  }

  async getTableDdl(database: string | undefined, table: string): Promise<string | null> {
    const owner = (database || this.currentDatabase() || '').toUpperCase()
    try {
      const r = await this.queryStrict("SELECT DBMS_METADATA.GET_DDL('TABLE', :p1, :p2) AS ddl FROM dual", [table.toUpperCase(), owner])
      const v = r.rows[0]?.DDL
      return v ? String(v) : null
    } catch {
      return null
    }
  }

  async getObjectDefinition(database: string | undefined, type: DbObjectType, name: string): Promise<string | null> {
    const owner = (database || this.currentDatabase() || '').toUpperCase()
    if (!owner) return null
    const objType = type.toUpperCase()
    try {
      const r = await this.queryStrict("SELECT DBMS_METADATA.GET_DDL(:p1, :p2, :p3) AS ddl FROM dual", [objType, name.toUpperCase(), owner])
      const v = r.rows[0]?.DDL ?? r.rows[0]?.ddl
      return v ? String(v) : null
    } catch {
      return null
    }
  }

  async getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult> {
    const owner = (req.database || req.schema || this.currentDatabase() || '').toUpperCase()
    const table = req.table.toUpperCase()
    const start = performance.now()
    const ref = quoteTableRef('oracle', { schema: owner, table })
    const pb = new ParamBuilder('oracle')
    const where = buildWhereClause('oracle', req.filters, pb)
    const countRes = await this.queryStrict(`SELECT COUNT(*) AS cnt FROM ${ref}${where}`, pb.params)
    const total = Number(countRes.rows[0]?.CNT ?? 0)
    const order = buildOrderBy('oracle', req.orderBy)
    const { suffix } = buildPagination('oracle', req.page * req.pageSize, req.pageSize)
    const query = `SELECT * FROM ${ref}${where}${order}${suffix}`
    const res = await this.queryStrict(query, pb.params)
    const structure = await this.getTableStructure(owner, table)
    return {
      columns: res.columns.length ? res.columns.map((c) => ({ name: c })) : structure.columns.map((c) => ({ name: c.name, dataType: c.dataType, primaryKey: c.primaryKey })),
      rows: res.rows,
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
    let conn: oracledb.Connection | undefined
    try {
      conn=await this.ensure().getConnection()
      const schema=database||this.currentDatabase()
      if(schema)await conn.execute('ALTER SESSION SET CURRENT_SCHEMA = '+quoteIdent('oracle',schema))
      await conn.execute(`EXPLAIN PLAN SET STATEMENT_ID = 'WB_EXPLAIN' FOR ${sql}`)
      const rows=await conn.execute("SELECT PLAN_TABLE_OUTPUT AS line FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', 'WB_EXPLAIN', 'TYPICAL'))")
      const planText=(rows.rows??[]).map(r=>String(r[0]??"")).join('\n')
      return { ok: true, dialect: 'oracle', planText, durationMs: performance.now() - start, source: 'native' }
    } catch (e) {
      return { ok: false, dialect: 'oracle', planText: '', durationMs: performance.now() - start, source: 'native', error: (e as Error).message }
    } finally { await conn?.close() }
  }
}