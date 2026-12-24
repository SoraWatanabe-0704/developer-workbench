import mssql from 'mssql'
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

export class SqlServerAdapter implements DbAdapter {
  readonly dialect = 'sqlserver' as const
  private pool: mssql.ConnectionPool | null = null

  constructor(
    readonly connectionId: string,
    private config: ConnectionConfig,
    private secrets: Record<string, string>
  ) {}

  private poolConfig(database?: string): mssql.config {
    return {
      server: this.config.host || '127.0.0.1',
      port: this.config.port || 1433,
      user: this.config.username || 'sa',
      password: this.secrets.password || '',
      database: database || this.config.database || 'master',
      connectionTimeout: this.config.timeoutMs || 10000,
      requestTimeout: 60000,
      options: {
        encrypt: !!this.config.ssl,
        trustServerCertificate: true,
        enableArithAbort: true
      },
      pool: { max: 4, min: 0, idleTimeoutMillis: 30000 }
    }
  }

  private ensure(): mssql.ConnectionPool {
    if (!this.pool) throw new Error('SQL Server 连接尚未建立')
    return this.pool
  }

  async connect(): Promise<void> {
    this.pool = await new mssql.ConnectionPool(this.poolConfig()).connect()
  }

  async close(): Promise<void> {
    try {
      await this.pool?.close()
    } catch {
      /* ignore */
    }
    this.pool = null
  }

  async ping(): Promise<boolean> {
    try {
      await this.ensure().request().query('SELECT 1')
      return true
    } catch {
      return false
    }
  }

  async serverVersion(): Promise<string> {
    const r = await this.ensure().request().query('SELECT @@VERSION AS v')
    const v = String(r.recordset?.[0]?.v ?? '')
    return v.split('\n')[0] || v
  }

  currentDatabase(): string | undefined {
    return this.config.database || 'master'
  }

  private pinned?: mssql.Transaction
  async begin(database?: string) {
    const c = await this.ensure().transaction()
    try { await c.begin() } catch (error) { ; throw error }
    this.pinned = c
  }
  async finish(commit: boolean) {
    const c = this.pinned!
    try {
      await (commit ? c.commit() : c.rollback())
    } finally {
      this.pinned = undefined

    }
  }

  private async exec(sql: string, params: unknown[] = [], opts?: QueryOptions): Promise<RawQueryResult & { error?: ReturnType<typeof errorToFields> }> {
    const start = performance.now()
    try {
      const request = (this.pinned ?? this.ensure()).request()
      opts?.control?.attach(async () => { request.cancel() })
      ;(request as unknown as { requestTimeout: number }).requestTimeout = opts?.timeoutMs ?? 60000
      params.forEach((v, i) => {
        if (v === null || v === undefined) request.input(`p${i + 1}`, mssql.NVarChar, null)
        else request.input(`p${i + 1}`, v)
      })
      type RowSet = Record<string, unknown>[] & { columns?: Record<string, unknown> }
      const selectedDb = opts?.database?.trim()
      const finalSql = selectedDb ? `USE ${quoteIdent('sqlserver', selectedDb)};\n${sql}` : sql
      const res = (await request.query(finalSql)) as unknown as { recordset?: RowSet; recordsets?: RowSet[]; rowsAffected?: number[] }
      const maxRows = opts?.maxRows ?? 50000
      let recordset: Record<string, unknown>[] | undefined = res.recordset
      if ((!recordset || recordset.length === 0) && Array.isArray(res.recordsets) && res.recordsets.length > 1) {
        recordset = res.recordsets.find((rs) => rs.length > 0)
      }
      const hasRows = !!(recordset && recordset.length > 0) || !!(res.recordset?.columns && Object.keys(res.recordset.columns).length > 0)
      if (hasRows && recordset) {
        let cols: string[] = []
        if (res.recordset?.columns) cols = Object.keys(res.recordset.columns)
        if (!cols.length && Array.isArray(res.recordsets)) {
          const found = res.recordsets.find((rs) => rs.length > 0 && rs.columns)
          if (found?.columns) cols = Object.keys(found.columns)
        }
        if (!cols.length) cols = Object.keys(recordset[0])
        const truncated = recordset.length > maxRows
        const sliced = truncated ? recordset.slice(0, maxRows) : recordset
        return {
          columns: cols,
          rows: sliced.map((r) => serializeRow(r)),
          rowCount: sliced.length,
          affectedRows: null,
          durationMs: performance.now() - start,
          truncated
        }
      }
      const affected = (res.rowsAffected ?? []).reduce((a, b) => a + b, 0)
      return { columns: [], rows: [], rowCount: 0, affectedRows: affected, durationMs: performance.now() - start }
    } catch (e) {
      return { columns: [], rows: [], rowCount: 0, affectedRows: null, durationMs: performance.now() - start, error: errorToFields(e) }
    } finally {
      await opts?.control?.detach()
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
    const r = await this.ensure().request().query('SELECT name FROM sys.databases WHERE database_id > 4 ORDER BY name')
    return (r.recordset as { name: string }[]).map((x) => x.name)
  }

  async listObjects(database?: string, schema = 'dbo'): Promise<DbObjects> {
    const db = quoteIdent('sqlserver', database || this.currentDatabase() || 'master')
    const req = this.ensure().request()
    const filter = "N'" + schema.replaceAll("'", "''") + "'"
    const tables = await req.query(`SELECT TABLE_NAME AS name FROM ${db}.INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ${filter} AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`)
    const views = await this.ensure().request().query(`SELECT TABLE_NAME AS name FROM ${db}.INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ${filter} AND TABLE_TYPE = 'VIEW' ORDER BY TABLE_NAME`)
    const routines = await this.ensure().request().query(`SELECT ROUTINE_NAME AS name, ROUTINE_TYPE AS type FROM ${db}.INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ${filter} ORDER BY ROUTINE_NAME`)
    const triggers = await this.ensure().request().query(`SELECT t.name FROM ${db}.sys.triggers t JOIN ${db}.sys.objects o ON o.object_id=t.parent_id JOIN ${db}.sys.schemas s ON s.schema_id=o.schema_id WHERE t.parent_class = 1 AND s.name = ${filter} ORDER BY t.name`)
    return {
      tables: (tables.recordset as { name: string }[]).map((x) => x.name),
      views: (views.recordset as { name: string }[]).map((x) => x.name),
      procedures: (routines.recordset as { name: string; type: string }[]).filter((x) => x.type === 'PROCEDURE').map((x) => x.name),
      functions: (routines.recordset as { name: string; type: string }[]).filter((x) => x.type === 'FUNCTION').map((x) => x.name),
      triggers: (triggers.recordset as { name: string }[]).map((x) => x.name)
    }
  }

  private formatType(r: Record<string, unknown>): string {
    const dt = String(r.data_type)
    const len = Number(r.max_length)
    if (['nvarchar', 'nchar'].includes(dt)) return `${dt}(${len === -1 ? 'max' : len / 2})`
    if (['varchar', 'char', 'varbinary', 'binary'].includes(dt)) return `${dt}(${len === -1 ? 'max' : len})`
    if (['decimal', 'numeric'].includes(dt)) return `${dt}(${r.precision},${r.scale})`
    return dt
  }

  async getTableStructure(database: string | undefined, table: string, schema = 'dbo'): Promise<TableStructure> {
    const dbRaw = database || this.currentDatabase() || 'master'
    const db = quoteIdent('sqlserver', dbRaw)
    const colReq = this.ensure().request()
    colReq.input('p1', table)
    colReq.input('p2', schema)
    const colRes = await colReq.query(
      `SELECT c.name AS column_name, ty.name AS data_type, c.max_length, c.precision, c.scale, c.is_nullable, c.is_identity, dc.definition AS default_value, c.column_id, CAST(ep.value AS nvarchar(max)) AS column_comment
       FROM ${db}.sys.columns c
       JOIN ${db}.sys.objects o ON c.object_id = o.object_id
       JOIN ${db}.sys.schemas s ON o.schema_id = s.schema_id
       JOIN ${db}.sys.types ty ON c.user_type_id = ty.user_type_id
       LEFT JOIN ${db}.sys.extended_properties ep ON ep.class=1 AND ep.major_id=c.object_id AND ep.minor_id=c.column_id AND ep.name='MS_Description'
       LEFT JOIN ${db}.sys.default_constraints dc ON c.default_object_id = dc.object_id
       WHERE o.type IN ('U','V') AND o.name = @p1 AND s.name = @p2 ORDER BY c.column_id`
    )
    const pkReq = this.ensure().request()
    pkReq.input('p1', table)
    pkReq.input('p2', schema)
    const pkRes = await pkReq.query(
      `SELECT c.name AS column_name FROM ${db}.sys.indexes i
       JOIN ${db}.sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
       JOIN ${db}.sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
       JOIN ${db}.sys.tables t ON i.object_id = t.object_id
       JOIN ${db}.sys.schemas s ON t.schema_id = s.schema_id
       WHERE i.is_primary_key = 1 AND t.name = @p1 AND s.name = @p2`
    )
    const pkSet = new Set((pkRes.recordset as { column_name: string }[]).map((x) => x.column_name))
    const idxReq = this.ensure().request()
    idxReq.input('p1', table)
    idxReq.input('p2', schema)
    const idxRes = await idxReq.query(
      `SELECT i.name AS index_name, i.is_unique, i.is_primary_key, c.name AS column_name, ic.key_ordinal
       FROM ${db}.sys.indexes i
       JOIN ${db}.sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
       JOIN ${db}.sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
       JOIN ${db}.sys.tables t ON i.object_id = t.object_id
       JOIN ${db}.sys.schemas s ON t.schema_id = s.schema_id
       WHERE i.name IS NOT NULL AND t.name = @p1 AND s.name = @p2 ORDER BY i.name, ic.key_ordinal`
    )
    const idxMap = new Map<string, { name: string; columns: string[]; unique: boolean; primary: boolean }>()
    for (const r of idxRes.recordset as Record<string, unknown>[]) {
      const name = String(r.index_name)
      const cur = idxMap.get(name) ?? { name, columns: [], unique: !!r.is_unique, primary: !!r.is_primary_key }
      cur.columns.push(String(r.column_name))
      idxMap.set(name, cur)
    }
    const fkReq = this.ensure().request()
    fkReq.input('p1', table)
    fkReq.input('p2', schema)
    const fkRes = await fkReq.query(
      `SELECT fk.name AS fk_name, pc.name AS column_name, rt.name AS ref_table, rc.name AS ref_column, fk.delete_referential_action_desc AS del_rule, fk.update_referential_action_desc AS upd_rule
       FROM ${db}.sys.foreign_keys fk
       JOIN ${db}.sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
       JOIN ${db}.sys.tables t ON fk.parent_object_id = t.object_id
       JOIN ${db}.sys.schemas s ON t.schema_id = s.schema_id
       JOIN ${db}.sys.columns pc ON fkc.parent_object_id = pc.object_id AND fkc.parent_column_id = pc.column_id
       JOIN ${db}.sys.tables rt ON fkc.referenced_object_id = rt.object_id
       JOIN ${db}.sys.columns rc ON fkc.referenced_object_id = rc.object_id AND fkc.referenced_column_id = rc.column_id
       WHERE t.name = @p1 AND s.name = @p2 ORDER BY fk.name, fkc.constraint_column_id`
    )
    const fkMap = new Map<string, { name: string; columns: string[]; refTable: string; refColumns: string[]; onDelete?: string; onUpdate?: string }>()
    for (const r of fkRes.recordset as Record<string, unknown>[]) {
      const name = String(r.fk_name)
      const cur = fkMap.get(name) ?? {
        name,
        columns: [],
        refTable: String(r.ref_table),
        refColumns: [],
        onDelete: String(r.del_rule || ''),
        onUpdate: String(r.upd_rule || '')
      }
      cur.columns.push(String(r.column_name))
      cur.refColumns.push(String(r.ref_column))
      fkMap.set(name, cur)
    }
    const columns = (colRes.recordset as Record<string, unknown>[]).map((r, i) => ({
      name: String(r.column_name),
      dataType: this.formatType(r),
      comment:r.column_comment?String(r.column_comment):undefined,
      nullable: !!r.is_nullable,
      defaultValue: r.default_value !== null && r.default_value !== undefined ? String(r.default_value) : null,
      primaryKey: pkSet.has(String(r.column_name)),
      autoIncrement: !!r.is_identity,
      ordinal: i + 1
    }))
    const ddl = columns.length
      ? generateCreateTableDdl('sqlserver', quoteTableRef('sqlserver', { database: dbRaw, schema, table }), columns, [...pkSet])
      : null
    return { database: dbRaw, schema, table, columns, indexes: [...idxMap.values()], foreignKeys: [...fkMap.values()], ddl }
  }

  async getTableDdl(database: string | undefined, table: string): Promise<string | null> {
    try {
      const s = await this.getTableStructure(database, table)
      return s.ddl
    } catch {
      return null
    }
  }

  async getObjectDefinition(database: string | undefined, type: DbObjectType, name: string,schema='dbo'): Promise<string | null> {
    if (!['view', 'procedure', 'function', 'trigger'].includes(type)) return null
    const dbRaw = database || this.currentDatabase() || 'master'
    const db = quoteIdent('sqlserver', dbRaw)
    try {
      const req = this.ensure().request()
      req.input('p1', name)
      req.input('p2', schema)
      const res = await req.query(
        `SELECT TOP 5 m.definition AS ddl FROM ${db}.sys.sql_modules m JOIN ${db}.sys.objects o ON m.object_id = o.object_id JOIN ${db}.sys.schemas s ON s.schema_id=o.schema_id WHERE o.name = @p1 AND s.name=@p2`
      )
      const rows = (res.recordset as { ddl?: string }[]) ?? []
      const defs = rows.map((r) => r.ddl).filter((x): x is string => !!x)
      return defs.length ? defs.join('\n\n-- ----\n\n') : null
    } catch {
      return null
    }
  }

  async getTableData(req: Omit<TableDataRequest, 'connectionId'>): Promise<TableDataResult> {
    const dbRaw = req.database || this.currentDatabase() || 'master'
    const schema = req.schema || 'dbo'
    const start = performance.now()
    const ref = quoteTableRef('sqlserver', { database: dbRaw, schema, table: req.table })
    const pb = new ParamBuilder('sqlserver')
    const where = buildWhereClause('sqlserver', req.filters, pb)
    const countReq = this.ensure().request()
    pb.params.forEach((v, i) => {
      if (v === null || v === undefined) countReq.input(`p${i + 1}`, mssql.NVarChar, null)
      else countReq.input(`p${i + 1}`, v)
    })
    const countRes = await countReq.query(`SELECT COUNT_BIG(*) AS cnt FROM ${ref}${where}`)
    const total = Number((countRes.recordset as { cnt: number | string }[])[0]?.cnt ?? 0)
    const order = buildOrderBy('sqlserver', req.orderBy) || ' ORDER BY (SELECT NULL)'
    const { suffix } = buildPagination('sqlserver', req.page * req.pageSize, req.pageSize)
    const query = `SELECT * FROM ${ref}${where}${order}${suffix}`
    const res = await this.exec(query, pb.params)
    if (res.error) throw new Error(res.error.message)
    const structure = await this.getTableStructure(dbRaw, req.table, schema)
    return {
      columns: res.columns.length ? res.columns.map((c) => ({ name: c })) : structure.columns.map((c) => ({ name: c.name, dataType: c.dataType, primaryKey: c.primaryKey })),
      rows: res.rows,
      total,
      page: req.page,
      pageSize: req.pageSize,
      durationMs: performance.now() - start,
      primaryKeys: structure.columns.filter((c) => c.primaryKey).map((c) => c.name),
      query,
      countQuery: `SELECT COUNT_BIG(*) AS cnt FROM ${ref}${where}`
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
    let explainPool: mssql.ConnectionPool | null = null
    try {
      explainPool = await new mssql.ConnectionPool({ ...this.poolConfig(database || this.currentDatabase()), pool: { max: 1, min: 1 } }).connect()
      await explainPool.request().batch('SET SHOWPLAN_XML ON')
      const r = await explainPool.request().batch(sql)
      let xml = ''
      const rs = r.recordset as Record<string, unknown>[] | undefined
      if (rs && rs.length) {
        const first = rs[0]
        const key = Object.keys(first)[0]
        xml = String(first[key] ?? '')
      }
      await explainPool.request().batch('SET SHOWPLAN_XML OFF')
      return { ok: !!xml, dialect: 'sqlserver', planText: xml || JSON.stringify(rs ?? [], null, 2), planRows: rs, durationMs: performance.now() - start, source: 'native', error: xml ? undefined : '未获取到执行计划' }
    } catch (e) {
      return { ok: false, dialect: 'sqlserver', planText: '', durationMs: performance.now() - start, source: 'native', error: (e as Error).message }
    } finally {
      try {
        await explainPool?.close()
      } catch {
        /* ignore */
      }
    }
  }
}