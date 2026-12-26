import { uiText } from '../../lib/i18n'
import type { QueryResult, ResultError } from '@shared/types'

const resultKeys = new WeakMap<QueryResult, string>()
export function resultKey(result: QueryResult) {
  if (!resultKeys.has(result)) resultKeys.set(result, crypto.randomUUID())
  return resultKeys.get(result)!
}
export function rowsToCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const esc = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [columns.map(esc).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n')
}

/** 计算光标所在语句序号（按未加引号的分号粗略统计，与主进程 SQL 拆分配合使用） */
export function isExplainResult(r: QueryResult | undefined): boolean {
  if (!r) return false
  return r.kind === 'EXPLAIN' || /^\s*EXPLAIN\b/i.test(r.statement)
}

export function explainPlanText(r: QueryResult): string {
  const lines: string[] = []
  for (const row of r.rows) {
    if (row['execution plan'] !== undefined) lines.push(String(row['execution plan']))
    else if (row['PLAN_TABLE_OUTPUT'] !== undefined) lines.push(String(row['PLAN_TABLE_OUTPUT']))
    else if (row['QUERY PLAN'] !== undefined) lines.push(String(row['QUERY PLAN']))
    else lines.push(r.columns.map((c) => `${c}=${row[c] === null || row[c] === undefined ? 'NULL' : typeof row[c] === 'object' ? JSON.stringify(row[c]) : String(row[c])}`).join(' | '))
  }
  return lines.join('\n').slice(0, 20000)
}

export function formatErrorForPrompt(err: ResultError): string {
  const parts = [err.message || uiText('RedisCommand.ExecutionFailed')]
  if (err.code) parts.push(uiText('SqlEditor.ErrorCode2', err.code))
  if (err.line !== undefined) parts.push(uiText('SqlEditor.Line2', err.line))
  if (err.column !== undefined) parts.push(uiText('SqlEditor.Column2', err.column))
  if (err.position !== undefined) parts.push(uiText('SqlEditor.Offset', err.position))
  return parts.join('\n')
}
