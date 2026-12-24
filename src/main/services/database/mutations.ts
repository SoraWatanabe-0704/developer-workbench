import type { RowMutationRequest, RowMutationResponse } from '../../../shared/types'
import { ParamBuilder, normalizeCellValue, quoteIdent, quoteTableRef } from './helpers'
import type { DbAdapter } from './types'

function refOf(req: RowMutationRequest): { database?: string; schema?: string; table: string } {
  return { database: req.database, schema: req.schema, table: req.table }
}

export async function runInsert(adapter: DbAdapter, req: RowMutationRequest): Promise<RowMutationResponse> {
  const dialect = adapter.dialect
  const tableSql = quoteTableRef(dialect, refOf(req))
  const entries = Object.entries(req.values ?? {})
  if (entries.length === 0) return { ok: false, affectedRows: 0, sql: '', error: '没有要写入的列' }
  const pb = new ParamBuilder(dialect)
  const cols = entries.map(([k]) => quoteIdent(dialect, k)).join(', ')
  const vals = entries.map(([, v]) => pb.add(normalizeCellValue(v))).join(', ')
  const sql = `INSERT INTO ${tableSql} (${cols}) VALUES (${vals})`
  try {
    const r = await adapter.queryStrict(sql, pb.params, { database: req.database })
    return { ok: true, affectedRows: r.affectedRows ?? 0, sql }
  } catch (e) {
    return { ok: false, affectedRows: 0, sql, error: (e as Error).message }
  }
}

export async function runUpdate(adapter: DbAdapter, req: RowMutationRequest): Promise<RowMutationResponse> {
  const dialect = adapter.dialect
  const tableSql = quoteTableRef(dialect, refOf(req))
  const setEntries = Object.entries(req.values ?? {})
  const pkEntries = Object.entries(req.pk ?? {}).filter(([k]) => k.length > 0)
  if (setEntries.length === 0) return { ok: false, affectedRows: 0, sql: '', error: '没有要更新的列' }
  if (pkEntries.length === 0) return { ok: false, affectedRows: 0, sql: '', error: '缺少主键，无法定位要更新的行' }
  const pb = new ParamBuilder(dialect)
  const setSql = setEntries.map(([k, v]) => `${quoteIdent(dialect, k)} = ${pb.add(normalizeCellValue(v))}`).join(', ')
  const whereSql = pkEntries
    .map(([k, v]) => (v === null || v === undefined ? `${quoteIdent(dialect, k)} IS NULL` : `${quoteIdent(dialect, k)} = ${pb.add(normalizeCellValue(v))}`))
    .join(' AND ')
  const sql = `UPDATE ${tableSql} SET ${setSql} WHERE ${whereSql}`
  try {
    const r = await adapter.queryStrict(sql, pb.params, { database: req.database })
    return { ok: true, affectedRows: r.affectedRows ?? 0, sql }
  } catch (e) {
    return { ok: false, affectedRows: 0, sql, error: (e as Error).message }
  }
}

export async function runDelete(adapter: DbAdapter, req: RowMutationRequest): Promise<RowMutationResponse> {
  const dialect = adapter.dialect
  const tableSql = quoteTableRef(dialect, refOf(req))
  const pkEntries = Object.entries(req.pk ?? {}).filter(([k]) => k.length > 0)
  if (pkEntries.length === 0) return { ok: false, affectedRows: 0, sql: '', error: '缺少主键，无法定位要删除的行' }
  const pb = new ParamBuilder(dialect)
  const whereSql = pkEntries
    .map(([k, v]) => (v === null || v === undefined ? `${quoteIdent(dialect, k)} IS NULL` : `${quoteIdent(dialect, k)} = ${pb.add(normalizeCellValue(v))}`))
    .join(' AND ')
  const sql = `DELETE FROM ${tableSql} WHERE ${whereSql}`
  try {
    const r = await adapter.queryStrict(sql, pb.params, { database: req.database })
    return { ok: true, affectedRows: r.affectedRows ?? 0, sql }
  } catch (e) {
    return { ok: false, affectedRows: 0, sql, error: (e as Error).message }
  }
}