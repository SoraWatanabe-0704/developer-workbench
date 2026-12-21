import { readFileSync, statSync, writeFileSync, appendFileSync } from 'fs'
import { basename } from 'path'
import type {
  DataTransferRequest,
  DataTransferResult,
  DbDialect,
  DumpRequest,
  DumpResult,
  ImportRowsRequest,
  ImportRowsResult,
  RestoreFileRequest,
  RestoreFileResult,
  SchemaCompareRequest,
  SchemaDiffColumn,
  SchemaDiffResult,
  SchemaDiffTable,
  TableStructure
} from '../../shared/types'
import type { ConnectionManager, OperationLogger } from './coreStores'
import type { DatabaseService } from './databaseService'
import type { DbAdapter } from './database/types'
import { generateCreateTableDdl, ParamBuilder, quoteIdent, quoteTableRef, serializeValue } from './database/helpers'
import { splitSqlStatements } from './sqlClassifier'

interface Ref {
  database?: string
  schema?: string
  table: string
}

/** 跨方言的简单类型映射（无法识别时保留原类型） */
export function mapColumnType(from: DbDialect, to: DbDialect, type: string): string {
  if (from === to) return type
  const t = type.trim().toLowerCase()
  const lenMatch = t.match(/^(?:varchar|char|character varying|nvarchar)\((\d+)\)$/)
  const len = lenMatch ? lenMatch[1] : null
  if (/^(int|integer|mediumint|smallint|tinyint|number)/.test(t)) {
    if (to === 'postgres') return 'INTEGER'
    if (to === 'sqlserver') return 'INT'
    if (to === 'oracle') return 'NUMBER(10)'
    if (to === 'sqlite') return 'INTEGER'
    return 'INT'
  }
  if (/^(bigint|bigserial|long)/.test(t)) {
    if (to === 'postgres') return 'BIGINT'
    if (to === 'sqlserver') return 'BIGINT'
    if (to === 'oracle') return 'NUMBER(19)'
    if (to === 'sqlite') return 'INTEGER'
    return 'BIGINT'
  }
  if (/^(bool|boolean|bit)/.test(t)) {
    if (to === 'sqlite') return 'INTEGER'
    if (to === 'mysql') return 'TINYINT(1)'
    if (to === 'oracle') return 'NUMBER(1)'
    return 'BOOLEAN'
  }
  if (/^(decimal|numeric|number)/.test(t)) {
    const m = t.match(/\((\d+)\s*,\s*(\d+)\)/)
    const p = m ? Number(m[1]) : 10
    const s = m ? Number(m[2]) : 0
    if (to === 'sqlite') return 'REAL'
    if (to === 'sqlserver') return `DECIMAL(${p},${s})`
    if (to === 'oracle') return `NUMBER(${p},${s})`
    return `DECIMAL(${p},${s})`
  }
  if (/^(datetime|timestamp|date|time)/.test(t)) {
    if (/date$/.test(t) && !/update/.test(t)) return 'DATE'
    if (to === 'postgres') return 'TIMESTAMP'
    if (to === 'oracle') return 'TIMESTAMP'
    if (to === 'sqlite') return 'TEXT'
    if (to === 'sqlserver') return 'DATETIME2'
    return 'DATETIME'
  }
  if (/^(text|longtext|mediumtext|clob|ntext)/.test(t) || /^(varchar|char|nvarchar)/.test(t)) {
    if (to === 'oracle') return len ? `VARCHAR2(${len})` : 'CLOB'
    if (to === 'sqlserver') return len ? `NVARCHAR(${len})` : 'NVARCHAR(MAX)'
    if (to === 'mysql') return len ? `VARCHAR(${len})` : 'LONGTEXT'
    if (to === 'sqlite') return 'TEXT'
    return 'TEXT'
  }
  if (/blob|binary|bytea|raw|varbinary/.test(t)) {
    if (to === 'sqlite') return 'BLOB'
    if (to === 'postgres') return 'BYTEA'
    if (to === 'oracle') return 'BLOB'
    if (to === 'sqlserver') return 'VARBINARY(MAX)'
    return 'BLOB'
  }
  if (/json/.test(t)) {
    if (to === 'postgres') return 'JSONB'
    if (to === 'mysql') return 'JSON'
    if (to === 'sqlite') return 'TEXT'
    if (to === 'sqlserver') return 'NVARCHAR(MAX)'
    if (to === 'oracle') return 'CLOB'
  }
  return type
}

function literal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'bigint') return v.toString()
  if (v instanceof Date) return `'${v.toISOString()}'`
  if (Buffer.isBuffer(v)) return `X'${v.toString('hex')}'`
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'`
  return `'${String(v).replace(/'/g, "''")}'`
}

export class DatabaseExtrasService {
  constructor(
    private dbService: DatabaseService,
    private conns: ConnectionManager,
    private opLog: OperationLogger
  ) {}

  private connName(connectionId: string): { name: string | null; env: string | null; connectionId: string } {
    const conn = this.conns.get(connectionId)
    return { name: conn?.name ?? null, env: null, connectionId }
  }

  /** 批量参数化插入（失败批次逐行重试以定位坏行） */
  private async insertBatches(
    adapter: DbAdapter,
    ref: Ref,
    columns: string[],
    rows: (Record<string, unknown> | unknown[])[]
  ): Promise<{ inserted: number; errors: string[] }> {
    const dialect = adapter.dialect
    const tableSql = quoteTableRef(dialect, ref)
    const colSql = columns.map((c) => quoteIdent(dialect, c)).join(', ')
    const errors: string[] = []
    let inserted = 0
    let i = 0
    const batchLimit = 200
    const maxParams = 5000
    while (i < rows.length) {
      const batch: unknown[][] = []
      let paramCount = 0
      while (i < rows.length && batch.length < batchLimit && (paramCount + columns.length <= maxParams || batch.length === 0)) {
        const raw = rows[i]
        const arr = Array.isArray(raw) ? raw : columns.map((c) => (raw as Record<string, unknown>)[c])
        batch.push(arr.map((v) => (v === undefined ? null : v)))
        paramCount += columns.length
        i++
      }
      const pb = new ParamBuilder(dialect)
      const tuples = batch
        .map((arr) => '(' + arr.map((v) => pb.add(v)).join(', ') + ')')
        .join(', ')
      const sql = `INSERT INTO ${tableSql} (${colSql}) VALUES ${tuples}`
      try {
        await adapter.queryStrict(sql, pb.params, { database: ref.database })
        inserted += batch.length
      } catch {
        // 整批失败时逐行重试，隔离失败行
        for (const arr of batch) {
          const pb2 = new ParamBuilder(dialect)
          const tuple = '(' + arr.map((v) => pb2.add(v)).join(', ') + ')'
          try {
            await adapter.queryStrict(`INSERT INTO ${tableSql} (${colSql}) VALUES ${tuple}`, pb2.params, { database: ref.database })
            inserted++
          } catch (e2) {
            if (errors.length < 20) errors.push((e2 as Error).message || String(e2))
          }
        }
      }
    }
    return { inserted, errors }
  }

  /** 表数据导入（CSV / JSON 解析在渲染进程完成，这里负责批量写入） */
  async importRows(req: ImportRowsRequest): Promise<ImportRowsResult> {
    const adapter = await this.dbService.getAdapter(req.connectionId)
    const ref: Ref = { database: req.database, schema: req.schema, table: req.table }
    const columns = req.columns.filter((c) => c.trim())
    if (columns.length === 0) throw new Error('没有可导入的列')
    if (!req.rows?.length) return { ok: true, inserted: 0, failed: 0, errors: [] }
    const tableSql = quoteTableRef(adapter.dialect, ref)
    if (req.truncateFirst) {
      await adapter.queryStrict(`DELETE FROM ${tableSql}`, [], { database: req.database })
    }
    const { inserted, errors } = await this.insertBatches(adapter, ref, columns, req.rows)
    const c = this.conns.get(req.connectionId)
    this.opLog.log({
      module: 'database',
      connectionId: req.connectionId,
      connectionName: c?.name ?? null,
      action: '导入表数据',
      target: `${req.table} · ${inserted} 行`,
      result: errors.length ? 'failure' : 'success',
      detail: errors.slice(0, 3).join('; '),
      userConfirmed: true
    })
    return { ok: errors.length === 0, inserted, failed: req.rows.length - inserted, errors }
  }

  private async loadSchemaSide(connectionId: string, database?: string): Promise<Map<string, TableStructure>> {
    const adapter = await this.dbService.getAdapter(connectionId)
    const objs = await adapter.listObjects(database)
    const map = new Map<string, TableStructure>()
    const tables = objs.tables ?? []
    for (let i = 0; i < tables.length; i += 4) {
      const batch = tables.slice(i, i + 4)
      const structs = await Promise.all(
        batch.map(async (t) => {
          try {
            return await adapter.getTableStructure(database, t)
          } catch {
            return null
          }
        })
      )
      for (const st of structs) if (st) map.set(st.table, st)
    }
    return map
  }

  /** 比较两个连接 / 数据库的表结构差异 */
  async compareSchema(req: SchemaCompareRequest): Promise<SchemaDiffResult> {
    const [a, b] = await Promise.all([this.loadSchemaSide(req.a.connectionId, req.a.database), this.loadSchemaSide(req.b.connectionId, req.b.database)])
    const names = [...new Set([...a.keys(), ...b.keys()])].sort()
    const tables: SchemaDiffTable[] = []
    const summary = { same: 0, different: 0, onlyA: 0, onlyB: 0 }
    const colSig = (c: TableStructure['columns'][number]): string => `${c.dataType}|${c.nullable ? 'null' : 'notnull'}|${c.defaultValue ?? ''}|${c.primaryKey ? 'pk' : ''}`
    for (const name of names) {
      const ta = a.get(name)
      const tb = b.get(name)
      if (ta && !tb) {
        summary.onlyA++
        tables.push({
          name,
          status: 'onlyA',
          columns: ta.columns.map((c) => ({ name: c.name, status: 'onlyA', a: c.dataType })),
          indexesOnlyA: ta.indexes.map((i) => i.name),
          indexesOnlyB: []
        })
        continue
      }
      if (!ta && tb) {
        summary.onlyB++
        tables.push({
          name,
          status: 'onlyB',
          columns: tb.columns.map((c) => ({ name: c.name, status: 'onlyB', b: c.dataType })),
          indexesOnlyA: [],
          indexesOnlyB: tb.indexes.map((i) => i.name)
        })
        continue
      }
      if (!ta || !tb) continue
      const colNames = [...new Set([...ta.columns.map((c) => c.name), ...tb.columns.map((c) => c.name)])]
      const columns: SchemaDiffColumn[] = []
      for (const cn of colNames) {
        const ca = ta.columns.find((c) => c.name === cn)
        const cb = tb.columns.find((c) => c.name === cn)
        if (ca && !cb) columns.push({ name: cn, status: 'onlyA', a: ca.dataType })
        else if (!ca && cb) columns.push({ name: cn, status: 'onlyB', b: cb.dataType })
        else if (ca && cb) columns.push({ name: cn, status: colSig(ca) === colSig(cb) ? 'same' : 'different', a: ca.dataType, b: cb.dataType })
      }
      const idxA = new Set(ta.indexes.map((i) => i.name))
      const idxB = new Set(tb.indexes.map((i) => i.name))
      const indexesOnlyA = [...idxA].filter((i) => !idxB.has(i))
      const indexesOnlyB = [...idxB].filter((i) => !idxA.has(i))
      const changed = columns.some((c) => c.status !== 'same') || indexesOnlyA.length > 0 || indexesOnlyB.length > 0
      if (changed) summary.different++
      else summary.same++
      tables.push({ name, status: changed ? 'different' : 'same', columns, indexesOnlyA, indexesOnlyB })
    }
    return { tables, summary, generatedAt: Date.now() }
  }

  /** 跨连接 / 跨库复制表数据（可按目标方言自动建表） */
  async transferData(req: DataTransferRequest): Promise<DataTransferResult> {
    const start = performance.now()
    const src = req.source
    const dst = req.target
    if (src.connectionId === dst.connectionId && (src.database ?? '') === (dst.database ?? '') && src.table === dst.table) {
      return { ok: false, copiedRows: 0, created: false, targetTable: dst.table, error: '源表与目标表相同，无需传输', durationMs: 0 }
    }
    const srcAdapter = await this.dbService.getAdapter(src.connectionId)
    const dstAdapter = await this.dbService.getAdapter(dst.connectionId)
    const srcStruct = await srcAdapter.getTableStructure(src.database, src.table)
    let created = false
    let dstStruct: TableStructure | null = null
    try {
      dstStruct = await dstAdapter.getTableStructure(dst.database, dst.table)
    } catch {
      dstStruct = null
    }
    if (!dstStruct) {
      if (!req.createIfNotExists) {
        return { ok: false, copiedRows: 0, created: false, targetTable: dst.table, error: '目标表不存在（可勾选自动建表）', durationMs: Math.round(performance.now() - start) }
      }
      const refSql = quoteTableRef(dstAdapter.dialect, { database: dst.database, schema: dst.schema, table: dst.table })
      const cols = srcStruct.columns.map((c) => ({
        name: c.name,
        dataType: mapColumnType(srcAdapter.dialect, dstAdapter.dialect, c.dataType),
        nullable: c.nullable,
        defaultValue: null as string | null,
        primaryKey: c.primaryKey
      }))
      const pks = cols.filter((c) => c.primaryKey).map((c) => c.name)
      const ddl = generateCreateTableDdl(dstAdapter.dialect, refSql, cols, pks)
      await dstAdapter.queryStrict(ddl, [], { database: dst.database })
      created = true
      dstStruct = await dstAdapter.getTableStructure(dst.database, dst.table)
    }
    const targetCols = new Set(dstStruct.columns.map((c) => c.name))
    const common = srcStruct.columns.map((c) => c.name).filter((c) => targetCols.has(c))
    if (common.length === 0) {
      return { ok: false, copiedRows: 0, created, targetTable: dst.table, error: '源表与目标表没有同名可映射的列', durationMs: Math.round(performance.now() - start) }
    }
    const ref: Ref = { database: dst.database, schema: dst.schema, table: dst.table }
    if (req.truncateFirst) {
      await dstAdapter.queryStrict(`DELETE FROM ${quoteTableRef(dstAdapter.dialect, ref)}`, [], { database: dst.database })
    }
    const errors: string[] = []
    let copied = 0
    let page = 0
    let fetched = 0
    const pageSize = 500
    const maxRows = 200000
    for (;;) {
      const chunk = await srcAdapter.getTableData({
        database: src.database,
        schema: src.schema,
        table: src.table,
        page,
        pageSize
      })
      if (chunk.rows.length === 0) break
      fetched += chunk.rows.length
      const mapped = chunk.rows.map((r) => common.map((c) => serializeValue(r[c])))
      const res = await this.insertBatches(dstAdapter, ref, common, mapped.map((arr) => arr as unknown[]))
      copied += res.inserted
      errors.push(...res.errors)
      page++
      if (chunk.rows.length < pageSize || fetched >= maxRows) break
    }
    const c = this.conns.get(src.connectionId)
    this.opLog.log({
      module: 'database',
      connectionId: src.connectionId,
      connectionName: c?.name ?? null,
      action: '跨连接数据传输',
      target: `${src.table} → ${dst.table} · ${copied} 行`,
      result: errors.length ? 'failure' : 'success',
      detail: errors.slice(0, 3).join('; '),
      userConfirmed: true
    })
    return {
      ok: errors.length === 0,
      copiedRows: copied,
      created,
      targetTable: dst.table,
      error: errors.length ? errors.slice(0, 5).join('; ') : undefined,
      durationMs: Math.round(performance.now() - start)
    }
  }

  /** 导出 SQL Dump 文件（结构 + 数据） */
  async dumpToFile(req: DumpRequest, filePath: string): Promise<DumpResult> {
    const start = performance.now()
    const adapter = await this.dbService.getAdapter(req.connectionId)
    const dialect = adapter.dialect
    const objs = await adapter.listObjects(req.database)
    const tables = req.tables?.length ? req.tables : (objs.tables ?? [])
    const warnings: string[] = []
    let statements = 0
    const maxRows = req.maxRowsPerTable ?? 5000
    writeFileSync(filePath, `-- Developer Workbench SQL Dump\n-- Connection: ${this.conns.get(req.connectionId)?.name ?? ''}\n-- Dialect: ${dialect}\n-- Date: ${new Date().toISOString()}\n\n`, 'utf8')
    for (const table of tables) {
      const struct = await adapter.getTableStructure(req.database, table)
      appendFileSync(filePath, `-- ----------------------------\n-- Table: ${table}\n-- ----------------------------\n`, 'utf8')
      if (req.includeStructure) {
        let ddl = await adapter.getTableDdl(req.database, table).catch(() => null)
        if (!ddl) {
          const refSql = quoteTableRef(dialect, { database: req.database, schema: req.schema, table })
          ddl = generateCreateTableDdl(
            dialect,
            refSql,
            struct.columns.map((c) => ({ name: c.name, dataType: c.dataType, nullable: c.nullable, defaultValue: c.defaultValue, primaryKey: c.primaryKey })),
            struct.columns.filter((c) => c.primaryKey).map((c) => c.name)
          )
        }
        const ddlText = ddl.trim().endsWith(';') ? ddl.trim() : ddl.trim() + ';'
        appendFileSync(filePath, ddlText + '\n\n', 'utf8')
        statements++
      }
      if (req.includeData) {
        const cols = struct.columns.map((c) => c.name)
        const colSql = cols.map((c) => quoteIdent(dialect, c)).join(', ')
        const tableSql = quoteTableRef(dialect, { table })
        let page = 0
        let written = 0
        for (;;) {
          const data = await adapter.getTableData({ database: req.database, schema: req.schema, table, page, pageSize: 1000 })
          if (data.rows.length === 0) break
          for (const row of data.rows) {
            if (written >= maxRows) break
            const vals = cols.map((c) => literal(row[c])).join(', ')
            appendFileSync(filePath, `INSERT INTO ${tableSql} (${colSql}) VALUES (${vals});\n`, 'utf8')
            written++
            statements++
          }
          page++
          if (written >= maxRows || data.rows.length < 1000) break
        }
        if (dataTruncated(adapter, table, written, maxRows)) warnings.push(`表 ${table} 超过 ${maxRows} 行，仅导出前 ${maxRows} 行`)
      }
      appendFileSync(filePath, '\n', 'utf8')
    }
    const bytes = statSync(filePath).size
    const c = this.conns.get(req.connectionId)
    this.opLog.log({
      module: 'database',
      connectionId: req.connectionId,
      connectionName: c?.name ?? null,
      action: '导出 SQL Dump',
      target: `${basename(filePath)} · ${tables.length} 表`,
      result: 'success',
      userConfirmed: true
    })
    return { path: filePath, tables: tables.length, statements, bytes, durationMs: Math.round(performance.now() - start), warnings }
  }

  /** 执行 SQL 文件恢复（逐条执行，收集失败信息） */
  async restoreFromFile(req: RestoreFileRequest): Promise<RestoreFileResult> {
    const start = performance.now()
    const adapter = await this.dbService.getAdapter(req.connectionId)
    const text = readFileSync(req.filePath, 'utf8')
    const stmts = splitSqlStatements(text, adapter.dialect).filter((s) => s.trim().length > 0)
    let statements = 0
    let failed = 0
    const errors: string[] = []
    for (const stmt of stmts) {
      try {
        await adapter.queryStrict(stmt, [], { database: req.database })
        statements++
        if (errors.length === 0 && statements === 1 && /^\s*(?:--[^\n]*\n\s*)*$/i.test(stmt)) {
          /* 纯注释跳过 */
        }
      } catch (e) {
        failed++
        if (errors.length < 20) errors.push(`${(e as Error).message}`.slice(0, 300))
      }
    }
    const c = this.conns.get(req.connectionId)
    this.opLog.log({
      module: 'database',
      connectionId: req.connectionId,
      connectionName: c?.name ?? null,
      action: '执行 SQL 文件恢复',
      target: `${basename(req.filePath)} · ${statements} 条语句`,
      result: failed ? 'failure' : 'success',
      detail: errors.slice(0, 3).join('; '),
      userConfirmed: true
    })
    return { ok: failed === 0, statements, failed, errors, durationMs: Math.round(performance.now() - start) }
  }
}

function dataTruncated(_adapter: DbAdapter, _table: string, written: number, maxRows: number): boolean {
  return written >= maxRows
}
