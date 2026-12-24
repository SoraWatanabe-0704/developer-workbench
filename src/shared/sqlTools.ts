import { splitSqlStatements } from './statements'
import type { DbDialect } from './types'

export function statements(sql: string, dialect: DbDialect) {
  let cursor = 0
  return splitSqlStatements(sql, dialect).map((text, index) => {
    const start = sql.indexOf(text, cursor)
    cursor = start + text.length
    return { start, end: cursor, text, index }
  })
}
export function current(sql: string, at: number, dialect: DbDialect) {
  const parts = statements(sql, dialect)
  return parts.findLast((p) => p.start <= at) ?? parts[0]
}

export interface Token {
  value: string
  raw: string
  at: number
  depth: number
  kind: string
}
export function tokens(sql: string, dialect: DbDialect): Token[] {
  const result: Token[] = []
  let depth = 0
  for (let i = 0; i < sql.length;) {
    const at = i
    const c = sql[i++]
    let kind = 'symbol',
      value = ''
    if (/\s/.test(c)) continue
    if (sql.startsWith('--', at) || (dialect === 'mysql' && c === '#')) {
      const end = sql.indexOf('\n', i)
      i = end < 0 ? sql.length : end
      kind = 'comment'
    } else if (sql.startsWith('/*', at)) {
      const end = sql.indexOf('*/', i + 1)
      i = end < 0 ? sql.length : end + 2
      kind = 'comment'
    } else if (c === '$' && dialect === 'postgres' && /^\$\w*\$/.test(sql.slice(at))) {
      const tag = /^\$\w*\$/.exec(sql.slice(at))![0]
      const end = sql.indexOf(tag, at + tag.length)
      i = end < 0 ? sql.length : end + tag.length
      kind = 'string'
    } else if ('\'"`'.includes(c) || (c === '[' && ['sqlite', 'sqlserver'].includes(dialect))) {
      const close = c === '[' ? ']' : c
      kind = c === "'" ? 'string' : 'identifier'
      while (i < sql.length) {
        const ch = sql[i++]
        if (ch === close) {
          if (sql[i] !== close) break
          i++
        } else if (ch === '\\' && dialect === 'mysql' && sql[i]) {
          value += sql[i++]
          continue
        }
        value += ch
      }
    } else if (/[\w$\p{L}]/u.test(c)) {
      while (i < sql.length && /[\w$\p{L}]/u.test(sql[i])) i++
      kind = 'word'
    } else if (c === ')') depth = Math.max(0, depth - 1)
    const raw = sql.slice(at, i)
    result.push({ value: value || raw, raw, at, depth, kind })
    if (c === '(') depth++
  }
  return result
}

export function parameters(sql: string, dialect: DbDialect, values?: Record<string, unknown>) {
  const ts = tokens(sql, dialect)
  const names = new Set<string>()
  const params: unknown[] = []
  let text = '',
    start = 0
  ts.forEach((t, i) => {
    const name = ts[i + 1]
    if (t.raw !== ':' || ts[i - 1]?.raw === ':' || !name || name.at !== t.at + 1 || name.kind !== 'word' || !/^[a-z_]\w*$/i.test(name.raw))
      return
    names.add(name.raw)
    if (!values) return
    if (!Object.hasOwn(values, name.raw)) throw new Error('缺少参数 ' + name.raw)
    const val = values[name.raw]
    if (val !== null && typeof val !== 'string' && !(typeof val === 'number' && Number.isFinite(val))) throw new Error('无效参数 ' + name.raw)
    const n = params.push(val)
    text +=
      sql.slice(start, t.at) + (dialect === 'postgres' ? '$' + n : dialect === 'sqlserver' ? '@p' + n : dialect === 'oracle' ? ':p' + n : '?')
    start = name.at + name.raw.length
  })
  return { names: [...names], text: text + sql.slice(start), params }
}

export function ident(name: string, dialect: DbDialect) {
  const [left, right] = dialect === 'mysql' ? '``' : dialect === 'sqlserver' ? '[]' : '""'
  return left + name.replaceAll(right, right + right) + right
}
export function literal(value: unknown, dialect: DbDialect) {
  if (value == null) return 'NULL'
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return dialect === 'postgres' ? String(value) : value ? '1' : '0'
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value)
  if (dialect === 'mysql') s = s.replaceAll('\\', '\\\\')
  return (dialect === 'sqlserver' ? 'N' : '') + "'" + s.replaceAll("'", "''") + "'"
}
export interface Source {
  table: string
  database?: string
  schema?: string
  alias: string
  from: number
  end: number
  aliasAt?: number
}
export function reference(src: Pick<Source, 'database' | 'schema' | 'table'>, dialect: DbDialect) {
  return [dialect === 'postgres' ? undefined : src.database, src.schema, src.table]
    .filter((s): s is string => !!s)
    .map((s) => ident(s, dialect))
    .join('.')
}
const stop =
  /^(where|on|join|inner|left|right|full|cross|group|order|having|limit|union|set|values|using|outer|offset|returning|for|with|natural|fetch|except|intersect)$/i
export function sqlScope(sql: string, at: number, dialect: DbDialect) {
  const s = current(sql, at, dialect)
  const all = tokens(s?.text || '', dialect).map((t) => ({ ...t, at: t.at + (s?.start ?? 0) }))
  const ts = all.filter((t) => t.kind !== 'comment')
  const hit = all.find((t) => t.at <= at && t.at + t.raw.length > at)
  const depth = ts.filter((t) => t.at < at).reduce((d, t) => d + (t.raw === '(' ? 1 : t.raw === ')' ? -1 : 0), 0)
  let level = Math.max(0, depth)
  let scoped: Token[] = []
  for (; level >= 0; level--) {
    const edge = (t: Token) => t.depth < level || (t.depth === level && /^(union|except|intersect)$/i.test(t.raw))
    const lo = ts.findLastIndex((t) => t.at < at && edge(t))
    const hi = ts.findIndex((t) => t.at >= at && edge(t))
    scoped = ts.slice(lo + 1, hi < 0 ? undefined : hi).filter((t) => t.depth === level)
    if (scoped.some((t) => /^(from|join|update|into|select|table)$/i.test(t.raw))) break
  }
  const ctes = ts.filter((t, i) => /^(with|recursive|,)$/i.test(ts[i - 1]?.raw) && /^as$/i.test(ts[i + 1]?.raw) && ts[i + 2]?.raw === '(')
  const refs: Source[] = []
  const isName = (t?: Token) => t && (t.kind === 'word' || t.kind === 'identifier')
  for (let i = 0; i < scoped.length; i++) {
    if (!/^(from|join|update|into|table|references)$/i.test(scoped[i].raw) || !isName(scoped[i + 1])) continue
    let j = i + 1
    const normalize = (t: Token) =>
      t.kind !== 'word' ? t.value : dialect === 'postgres' ? t.value.toLowerCase() : dialect === 'oracle' ? t.value.toUpperCase() : t.value
    const parts = [normalize(scoped[j])]
    while (scoped[j + 1]?.raw === '.' && isName(scoped[j + 2])) parts.push(normalize(scoped[(j += 2)]))
    const table = parts.pop()!
    if (!parts.length && ctes.some((t) => t.value.toLowerCase() === table.toLowerCase())) continue
    const a = scoped[j + (/^as$/i.test(scoped[j + 1]?.raw) ? 2 : 1)]
    const alias = isName(a) && !stop.test(a.raw) ? a : undefined
    const schema = ['postgres', 'sqlserver'].includes(dialect) ? parts.pop() : undefined
    refs.push({
      table,
      schema,
      database: parts.pop(),
      alias: alias?.value || table,
      from: scoped[i + 1].at,
      end: scoped[j].at + scoped[j].raw.length,
      aliasAt: alias?.at
    })
  }
  const index = ts.indexOf(hit!)
  const qualifier = ts[index - 1]?.raw === '.' ? ts[index - 2]?.value : undefined
  const direct = hit && isName(hit) ? refs.find((x) => (hit.at >= x.from && hit.at < x.end) || hit.at === x.aliasAt) : undefined
  const matching = refs.filter((x) => x.alias.toLowerCase() === (qualifier ?? hit?.value)?.toLowerCase())
  const ref = direct || (matching.length === 1 ? matching[0] : !qualifier && refs.length === 1 ? refs[0] : undefined)
  const column = direct || (!qualifier && matching.length) ? undefined : hit?.value
  return { refs, hit, ref: isName(hit) ? ref : undefined, column, ctes, ts }
}

// Only allow updatable projections for which the original table and every column are known.
export function editableSource(sql: string, dialect: DbDialect) {
  const { refs, ts } = sqlScope(sql, 0, dialect)
  if (
    refs.length !== 1 ||
    !/^select$/i.test(ts[0]?.raw) ||
    ts.some((t) => /^(distinct|join|group|having|union|into|intersect|except|with)$/i.test(t.raw))
  )
    return
  const from = ts.findIndex((t) => /^from$/i.test(t.raw))
  const cols = ts.slice(1, from).filter((t, i, all) => {
    const alias = (n: number) => all[n]?.value.toLowerCase() === refs[0].alias.toLowerCase()
    return !((t.raw === '.' && alias(i - 1)) || (alias(i) && all[i + 1]?.raw === '.'))
  })
  if (
    !cols.length ||
    cols.some((t) => /^(null|true|false|current_timestamp|current_user|current_date|current_time|rownum)$/i.test(t.raw)) ||
    (!(cols.length === 1 && cols[0].raw === '*') && cols.some((t, i) => (i % 2 ? t.raw !== ',' : !['identifier', 'word'].includes(t.kind))))
  )
    return
  if (
    ts.slice(from).some((t) => t.depth === 0 && t.raw === ',' && t.at < (ts.find((v) => /^(where|order|limit)$/i.test(v.raw))?.at ?? Infinity))
  )
    return
  if (ts.filter((t) => /^select$/i.test(t.raw)).length !== 1) return
  return refs[0]
}

// Simple predicates only. Never evaluate SET expressions, routines, or nested queries for a preview.
export function impactQuery(statement: string, d: DbDialect) {
  const parts = tokens(statement, d)
  if (
    parts.some(
      (t) =>
        t.kind === 'comment' ||
        t.raw === ';' ||
        t.raw === '(' ||
        /^(select|returning|output|order|limit|join|using|with|union|exec|call|into)$/i.test(t.raw)
    )
  )
    return
  const del = /^delete$/i.test(parts[0]?.raw)
  if (del ? !/^from$/i.test(parts[1]?.raw) : !/^update$/i.test(parts[0]?.raw)) return
  let i = del ? 2 : 1
  if (!['word', 'identifier'].includes(parts[i]?.kind)) return
  const first = i
  while (parts[i + 1]?.raw === '.' && ['word', 'identifier'].includes(parts[i + 2]?.kind)) i += 2
  const name = parts
    .slice(first, i + 1)
    .map((t) => t.raw)
    .join('')
  if (!del && !/^set$/i.test(parts[i + 1]?.raw)) return
  const where = parts.findIndex((t) => /^where$/i.test(t.raw))
  if (del && parts.length !== i + 1 && where !== i + 1) return
  const predicate = where < 0 ? '' : statement.slice(parts[where].at)
  if (
    predicate &&
    !/^where\s+(?:[\w.]+|\x60\w+\x60|"\w+"|\[\w+\])\s*(?:[<>=!]{1,2}\s*(?:-?\d+(?:\.\d+)?|:\w+|'(?:[^'\\]|'')*')|is\s+(?:not\s+)?null)$/i.test(
      predicate
    )
  )
    return
  const select = d === 'sqlserver' ? 'SELECT TOP 10001 1 AS n' : 'SELECT 1 AS n'
  const limit = d === 'sqlserver' ? '' : d === 'oracle' ? ' FETCH FIRST 10001 ROWS ONLY' : ' LIMIT 10001'
  return 'SELECT COUNT(*) AS n FROM (' + select + ' FROM ' + name + ' ' + predicate + limit + ') wb_count'
}
