import { ident, literal, reference, type Source } from './sqlTools'
import type { DbDialect, QueryResult, TableStructure } from './types'

type Row = Record<string, unknown>
export function copyGrid(mode: string, rows: Row[], cols: string[], dialect: DbDialect, table: string) {
  const text = (v: unknown) => (v == null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v))
  const header = cols.map((c) => ident(c, dialect)).join(', ')
  if (mode === 'JSON')
    return JSON.stringify(
      rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))),
      null,
      2
    )
  if (mode === 'INSERT')
    return rows
      .map((r) => 'INSERT INTO ' + table + ' (' + header + ') VALUES (' + cols.map((c) => literal(r[c], dialect)).join(', ') + ');')
      .join('\n')
  if (mode === 'IN') {
    const key = ident(cols[0], dialect)
    const values = rows.map((r) => r[cols[0]])
    const list = [...new Set(values.filter((v) => v != null).map((v) => literal(v, dialect)))]
    const cond = key + ' IN (' + list.join(', ') + ')'
    return values.some((v) => v == null) ? (list.length ? '(' + cond + ' OR ' + key + ' IS NULL)' : key + ' IS NULL') : cond
  }
  const data = rows.map((r) => cols.map((c) => text(r[c])))
  if (mode === 'Markdown')
    return [cols, cols.map(() => '---'), ...data]
      .map((row) => '| ' + row.map((v) => v.replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')).join(' | ') + ' |')
      .join('\n')
  if (mode === 'CSV') return [cols, ...data].map((row) => row.map((v) => '"' + v.replaceAll('"', '""') + '"').join(',')).join('\r\n')
  return data.map((row) => row.join('\t')).join('\n')
}

export type Edit = { index: number; column: string; value: string | null }
export function buildUpdates(source: Source, st: TableStructure, result: QueryResult, edits: Edit[], dialect: DbDialect) {
  const keys = st.columns.filter((c) => c.primaryKey).map((c) => c.name)
  const columns = result.columns
  if (
    !keys.length ||
    keys.some((k) => !columns.includes(k)) ||
    new Set(columns).size !== columns.length ||
    columns.some((k) => !st.columns.some((c) => c.name === k))
  )
    throw Error('需要包含完整主键和原始列名的单表查询')
  const bindings: Record<string, string | number | null> = {}
  let next = 0
  function bind(value: unknown) {
    if (typeof value === 'boolean' && dialect === 'sqlite') value = Number(value)
    if (
      (value !== null && typeof value !== 'string' && typeof value !== 'number') ||
      (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value))
    )
      throw Error('不支持编辑复杂类型或精度不足的记录')
    const name = 'v' + next++
    bindings[name] = value
    return ':' + name
  }
  const sql = [...new Set(edits.map((e) => e.index))]
    .map((index) => {
      const row = result.rows[index]
      if (keys.some((k) => row[k] == null)) throw Error('主键为空')
      const changes = edits.filter((e) => e.index === index)
      const set = changes.map((e) => {
        if (keys.includes(e.column) || !columns.includes(e.column)) throw Error('无法修改主键或未知列')
        return ident(e.column, dialect) + ' = ' + bind(e.value)
      })
      const where = [...keys, ...changes.map((e) => e.column)].map(
        (k) => ident(k, dialect) + (row[k] === null ? ' IS NULL' : ' = ' + bind(row[k]))
      )
      return 'UPDATE ' + reference(source, dialect) + ' SET ' + set.join(', ') + ' WHERE ' + where.join(' AND ') + ';'
    })
    .join('\n')
  return { sql, bindings }
}

export function compareRows(before: Row[], after: Row[], key: string) {
  const map = (rows: Row[]) => {
    const m = new Map<string, Row>()
    for (const r of rows) {
      const id = JSON.stringify(r[key])
      if (r[key] == null || m.has(id)) throw Error('请选择非空且唯一的对比列')
      m.set(id, r)
    }
    return m
  }
  const left = map(before),
    right = map(after)
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((id) => {
    const a = left.get(id),
      b = right.get(id)
    if (a && b && [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))) return []
    return [{ key: id, change: a ? (b ? 'Δ' : '−') : '+', before: a ?? null, after: b ?? null }]
  })
}
export function planNodes(result: QueryResult) {
  const text = result.rows.map((r) => Object.values(r)[0]).join('\n')
  const nodes: { level: number; label: string }[] = []
  if (text.trim().startsWith('[')) {
    try {
      type Plan = { 'Node Type': string; Plans?: Plan[]; [key: string]: unknown }
      const visit = (p: Plan, level = 0) => {
        nodes.push({
          level,
          label: ['Node Type', 'Relation Name', 'Index Name', 'Plan Rows', 'Total Cost', 'Actual Rows', 'Actual Total Time']
            .filter((k) => p[k] != null)
            .map((k) => k + ' ' + p[k])
            .join(' · ')
        })
        for (const child of p.Plans ?? []) visit(child, level + 1)
      }
      visit(JSON.parse(text)[0].Plan)
      return nodes
    } catch {
      nodes.length = 0
    }
  }
  const levels = new Map<unknown, number>()
  for (const row of result.rows) {
    const level = levels.get(row.parent) ?? (row.select_type ? Math.max(0, Number(row.id || 1) - 1) : 0)
    if (row.id != null) levels.set(row.id, level + 1)
    const label =
      row.detail ??
      Object.entries(row)
        .filter(([, v]) => v != null)
        .map(([k, v]) => (result.columns.length === 1 ? String(v) : k + ' ' + v))
        .join(' · ')
    nodes.push({ level, label: String(label) })
  }
  return nodes
}
