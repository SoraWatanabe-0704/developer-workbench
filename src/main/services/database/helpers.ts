import type { DbDialect, TableDataFilter } from '../../../shared/types'
import type { AdapterError } from './types'

/** 将驱动返回值转换为可经 IPC 传输的 JSON 安全值 */
export function serializeValue(v: unknown): unknown {
  if (v === null || v === undefined) return null
  const t = typeof v
  if (t === 'string' || t === 'number' || t === 'boolean') return v
  if (t === 'bigint') return (v as bigint).toString()
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString()
  if (Buffer.isBuffer(v)) {
    if (v.length <= 64) return '0x' + v.toString('hex')
    return `<BLOB ${v.length} bytes>`
  }
  if (Array.isArray(v)) return v.map(serializeValue)
  if (t === 'object') {
    // Decimal / Long / 其他对象
    const anyV = v as { toString?: () => string; toJSON?: () => unknown }
    try {
      const str = Object.prototype.toString.call(v)
      if (str === '[object Object]') {
        const out: Record<string, unknown> = {}
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = serializeValue(val)
        return out
      }
      return String(anyV)
    } catch {
      return String(v)
    }
  }
  return String(v)
}

export function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) out[k] = serializeValue(v)
  return out
}

/** 标识符引用 */
export function quoteIdent(dialect: DbDialect, name: string): string {
  if (name === '*') return name
  switch (dialect) {
    case 'mysql':
      return '`' + name.replace(/`/g, '``') + '`'
    case 'sqlserver':
      return '[' + name.replace(/\]/g, ']]') + ']'
    default:
      return '"' + name.replace(/"/g, '""') + '"'
  }
}

export interface TableRef {
  database?: string
  schema?: string
  table: string
}

export function quoteTableRef(dialect: DbDialect, ref: TableRef): string {
  const parts: string[] = []
  if (dialect === 'mysql') {
    if (ref.database) parts.push(quoteIdent(dialect, ref.database))
    parts.push(quoteIdent(dialect, ref.table))
  } else if (dialect === 'sqlite') {
    if (ref.database) parts.push(quoteIdent(dialect, ref.database))
    parts.push(quoteIdent(dialect, ref.table))
  } else if (dialect === 'postgres') {
    if (ref.schema) parts.push(quoteIdent(dialect, ref.schema))
    parts.push(quoteIdent(dialect, ref.table))
  } else if (dialect === 'oracle') {
    if (ref.schema) parts.push(quoteIdent(dialect, ref.schema))
    parts.push(quoteIdent(dialect, ref.table))
  } else if (dialect === 'sqlserver') {
    if (ref.database) parts.push(quoteIdent(dialect, ref.database))
    parts.push(quoteIdent(dialect, ref.schema || 'dbo'))
    parts.push(quoteIdent(dialect, ref.table))
  }
  return parts.join('.')
}

/** 参数占位符构造器 */
export class ParamBuilder {
  readonly params: unknown[] = []

  constructor(private dialect: DbDialect) {}

  add(value: unknown): string {
    this.params.push(value === undefined ? null : value)
    const idx = this.params.length
    switch (this.dialect) {
      case 'postgres':
        return `$${idx}`
      case 'oracle':
        return `:p${idx}`
      case 'sqlserver':
        return `@p${idx}`
      default:
        return '?'
    }
  }
}

const NUMERIC_OPS = new Set(['=', '!=', '>', '>=', '<', '<='])

export function buildWhereClause(dialect: DbDialect, filters: TableDataFilter[] | undefined, pb: ParamBuilder): string {
  if (!filters || filters.length === 0) return ''
  const parts: string[] = []
  for (const f of filters) {
    const col = quoteIdent(dialect, f.column)
    if (f.op === 'IS NULL') {
      parts.push(`${col} IS NULL`)
    } else if (f.op === 'IS NOT NULL') {
      parts.push(`${col} IS NOT NULL`)
    } else if (f.op === 'IN') {
      const vals = f.value
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      if (vals.length === 0) continue
      const ph = vals.map((v) => pb.add(v)).join(', ')
      parts.push(`${col} IN (${ph})`)
    } else if (NUMERIC_OPS.has(f.op)) {
      const num = Number(f.value)
      const val = f.value.trim() !== '' && !Number.isNaN(num) ? num : f.value
      parts.push(`${col} ${f.op} ${pb.add(val)}`)
    } else {
      parts.push(`${col} ${f.op} ${pb.add(f.value)}`)
    }
  }
  return parts.length ? ' WHERE ' + parts.join(' AND ') : ''
}

export function buildOrderBy(dialect: DbDialect, orderBy: { column: string; direction: 'ASC' | 'DESC' }[] | undefined): string {
  if (!orderBy || orderBy.length === 0) return ''
  return ' ORDER BY ' + orderBy.map((o) => `${quoteIdent(dialect, o.column)} ${o.direction === 'DESC' ? 'DESC' : 'ASC'}`).join(', ')
}

export function buildPagination(dialect: DbDialect, offset: number, limit: number): { prefix?: string; suffix: string } {
  switch (dialect) {
    case 'mysql':
    case 'postgres':
    case 'sqlite':
      return { suffix: ` LIMIT ${limit} OFFSET ${offset}` }
    case 'sqlserver':
      return { suffix: ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY` }
    case 'oracle':
      return { suffix: ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY` }
  }
}

/** 根据列定义生成建表 DDL（PostgreSQL / SQL Server 等无 SHOW CREATE TABLE 的数据库回退使用） */
export function generateCreateTableDdl(
  dialect: DbDialect,
  tableSql: string,
  columns: { name: string; dataType: string; nullable: boolean; defaultValue: string | null; primaryKey: boolean }[],
  primaryKeys: string[]
): string {
  const lines = columns.map((c) => {
    let line = `  ${quoteIdent(dialect, c.name)} ${c.dataType}`
    if (!c.nullable) line += ' NOT NULL'
    if (c.defaultValue !== null && c.defaultValue !== '') line += ` DEFAULT ${c.defaultValue}`
    return line
  })
  if (primaryKeys.length) {
    lines.push(`  PRIMARY KEY (${primaryKeys.map((k) => quoteIdent(dialect, k)).join(', ')})`)
  }
  return `CREATE TABLE ${tableSql} (\n${lines.join(',\n')}\n);`
}

/** 解析筛选值：将字符串转为合适类型（可选） */
export function normalizeCellValue(v: unknown): unknown {
  if (v === null || v === undefined) return null
  return v
}

export function errorToFields(err: unknown): AdapterError {
  const e = err as { message?: string; code?: string; errno?: number; sqlMessage?: string; lineNumber?:number; position?:number|string; offset?:number; errorNum?: number; number?: number }
  const message = e?.sqlMessage || e?.message || String(err)
  const out = { name: 'AdapterError', message } as AdapterError
  if (e?.code) out.code = String(e.code)
  if (e?.errno) out.code = String(e.errno)
  if (e?.errorNum) out.code = `ORA-${String(e.errorNum).padStart(5, '0')}`
  if (e?.number) out.code = String(e.number)
  const lineMatch = message.match(/at line (\d+)/i) || message.match(/line (\d+)/i)
  if (lineMatch) out.line = Number(lineMatch[1])
  const colMatch = message.match(/column (\d+)/i)
  if (colMatch) out.column = Number(colMatch[1])
  const posMatch = message.match(/at character (\d+)/i) || message.match(/position (\d+)/i)
  if (posMatch) out.position = Number(posMatch[1])
  if (e?.lineNumber && e.lineNumber>0)out.line=e.lineNumber
  if (Number(e?.position)>0)out.position=Number(e.position)
  if (e?.errorNum&&e.offset!=null&&e.offset>=0)out.position=e.offset+1
  return out
}
