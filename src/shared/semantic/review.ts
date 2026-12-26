import type { DbDialect, SemanticModel, SemanticRule, SemanticRelation } from '../types'
import { sqlScope, statements, type Source, type Token } from '../sqlTools'

export function ruleText(rule: SemanticRule) {
  const suffix =
    rule.kind === 'parameter'
      ? '= :' + (rule.value || rule.column)
      : rule.kind === 'equals'
        ? '= ' + JSON.stringify(rule.value)
        : rule.kind === 'null'
          ? 'IS NULL'
          : 'IS NOT NULL'
  return rule.table + '.' + rule.column + ' ' + suffix
}

export function relationsFrom(model: SemanticModel, table: string) {
  return model.relations.flatMap((r) => {
    if (
      r.enabled === false ||
      r.condition?.trim() ||
      !r.leftColumns.length ||
      r.leftColumns.length !== r.rightColumns.length ||
      [...r.leftColumns, ...r.rightColumns].some((x) => !x)
    )
      return []
    if (r.leftTable === table) return [r]
    if (r.rightTable !== table) return []
    const cardinality: SemanticRelation['cardinality'] = r.cardinality === '1:N' ? 'N:1' : r.cardinality === 'N:1' ? '1:N' : r.cardinality
    return [
      { ...r, cardinality, leftTable: r.rightTable, rightTable: r.leftTable, leftColumns: r.rightColumns, rightColumns: r.leftColumns }
    ]
  })
}

type Field = { ref: Source; column: string }
type Predicate = { left: Field; right?: Field; kind?: SemanticRule['kind']; value?: string; at: number; clause: string }
export type Finding = { kind: 'missing' | 'join' | 'enum' | 'fanout' | 'unsupported' | 'unknown'; detail: string }
export type Review = { issues: Finding[]; rules: string[]; candidates: SemanticRule[]; joins: SemanticRelation[]; tables: string[] }

function field(ts: Token[], i: number, refs: Source[]): Field | undefined {
  const token = ts[i]
  if (!token || !['word', 'identifier'].includes(token.kind)) return
  const qualifier = ts[i - 1]?.raw === '.' ? ts[i - 2]?.value : undefined
  const ref = qualifier ? refs.find((r) => r.alias.toLowerCase() === qualifier.toLowerCase()) : refs.length === 1 ? refs[0] : undefined
  if (ref) return { ref, column: token.value }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
function predicates(ts: Token[], refs: Source[]) {
  const out: Predicate[] = []
  let clause = ''
  let start = 0
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]
    if (t.depth === 0 && /^(on|where|group|order|having|limit|join|returning|set)$/i.test(t.raw)) {
      clause = t.raw.toLowerCase()
      start = i
      continue
    }
    if (!['where', 'on'].includes(clause) || !/^(=|is)$/i.test(t.raw)) continue
    const left = field(ts, i - 1, refs)
    const r = ts[i + 1]
    if (!left || !r) continue
    const p: Predicate = { left, at: t.at, clause }
    const lhs = i - (ts[i - 2]?.raw === '.' ? 3 : 1)
    if (lhs <= start || !/^(where|on|and|\()$/i.test(ts[lhs - 1]?.raw)) continue
    let last = i + 1
    if (t.raw === '=') {
      if (r.kind === 'string' || /^\d+$/.test(r.raw) || /^(true|false)$/i.test(r.raw)) {
        p.kind = 'equals'
        p.value = r.raw === "''" ? '' : r.value
      } else if (r.raw === ':' && ts[i + 2]?.kind === 'word') {
        p.kind = 'parameter'
        p.value = ts[++last].value
      } else if (ts[i + 2]?.raw === '.') {
        last += 2
        p.right = field(ts, last, refs)
      }
    } else if (/^null$/i.test(r.raw)) p.kind = 'null'
    else if (/^not$/i.test(r.raw) && /^null$/i.test(ts[i + 2]?.raw)) {
      last++
      p.kind = 'notNull'
    }
    if (!p.kind && !p.right) continue
    if (
      ts[last + 1] &&
      !/^(and|\)|;|left|right|inner|outer|join|group|order|having|limit|offset|returning|for|fetch)$/i.test(ts[last + 1].raw)
    )
      continue
    out.push(p)
  }
  return out
}

// Conservative checks for flat SELECT/UPDATE/DELETE. Unsupported syntax never receives a clean review.
export function reviewSql(sql: string, dialect: DbDialect, model: SemanticModel): Review {
  const report: Review = { issues: [], rules: [], candidates: [], joins: [], tables: [] }
  const { issues, rules, candidates, joins } = report
  const parts = statements(sql, dialect)
  if (parts.length !== 1) {
    issues.push({ kind: 'unsupported', detail: 'SQL × ' + parts.length })
    return report
  }
  const { ts, refs } = sqlScope(parts[0].text, 0, dialect)
  report.tables = refs.map((r) => r.table)
  const unsupported = ts.find(
    (t, i) =>
      (/^(or|union|intersect|except|with|case|using|exists|natural|cross|full|right|not)$/i.test(t.raw) &&
        !(same(t.raw, 'not') && /^is$/i.test(ts[i - 1]?.raw))) ||
      (i > 0 && /^select$/i.test(t.raw))
  )
  let from = false
  const comma = ts.some((t) => {
    if (t.depth) return false
    if (/^from$/i.test(t.raw)) from = true
    if (/^(where|order|group|limit)$/i.test(t.raw)) from = false
    return from && t.raw === ','
  })
  if (!refs.length || !/^(select|update|delete)$/i.test(ts[0]?.raw) || unsupported || comma || refs.some((r) => r.schema || r.database)) {
    issues.push({ kind: 'unsupported', detail: unsupported?.raw || parts[0].text.slice(0, 48) })
    return report
  }
  const checks = predicates(ts, refs)
  for (const [index, ref] of refs.entries()) {
    const table = model.tables.find((t) => same(t.name, ref.table))
    if (!table) issues.push({ kind: 'unknown', detail: ref.table })
    const filters = checks.filter((p) => p.left.ref === ref && p.clause === 'where')
    for (const rule of model.rules ?? []) {
      if (rule.enabled === false || !same(rule.table, ref.table)) continue
      const expected = ruleText(rule)
      rules.push(expected)
      if (!table?.columns.some((c) => same(c.name, rule.column))) issues.push({ kind: 'unknown', detail: rule.table + '.' + rule.column })
      if (
        !filters.some(
          (p) =>
            same(p.left.column, rule.column) &&
            p.kind === rule.kind &&
            (p.kind === 'null' || p.kind === 'notNull' || p.value === (rule.kind === 'parameter' ? rule.value || rule.column : rule.value))
        )
      )
        issues.push({ kind: 'missing', detail: ref.alias + ' · ' + rule.label + ' · ' + expected })
    }
    for (const p of filters) {
      const col = table?.columns.find((c) => same(c.name, p.left.column))
      if (!col || !p.kind) continue
      if (p.kind === 'equals' && col.enums?.length && !col.enums.some((e) => e.value === p.value))
        issues.push({ kind: 'enum', detail: table!.name + '.' + col.name + ' ∈ ' + col.enums.map((e) => e.value).join(', ') })
      if (!model.rules?.some((r) => same(r.table, ref.table) && same(r.column, col.name)))
        candidates.push({
          id: 'rule_' + p.at,
          table: table!.name,
          column: col.name,
          kind: p.kind,
          value: p.value ?? '',
          label: col.businessName || col.name
        })
    }
    if (!index) continue
    const prior = refs.slice(0, index)
    const on = checks.filter((p) => p.clause === 'on' && p.at > ref.end && p.at < (refs[index + 1]?.from ?? Infinity) && p.right)
    const pairs = on.flatMap((p) =>
      p.left.ref === ref ? [{ a: p.right!, b: p.left }] : p.right!.ref === ref ? [{ a: p.left, b: p.right! }] : []
    )
    const paths = prior.flatMap((a) =>
      relationsFrom(model, a.table)
        .filter((r) => same(r.rightTable, ref.table))
        .map((r) => ({ a, r }))
    )
    const matched = paths.find(({ a, r }) =>
      r.leftColumns.every((c, i) =>
        pairs.some(({ a: left, b }) => left.ref === a && same(left.column, c) && same(b.column, r.rightColumns[i]))
      )
    )
    if (!matched) {
      issues.push({
        kind: paths.length ? 'join' : 'unknown',
        detail:
          paths
            .map(({ r }) => r.leftTable + '.' + r.leftColumns.join(',') + ' → ' + r.rightTable + '.' + r.rightColumns.join(','))
            .join(' / ') || ref.table + ' JOIN'
      })
      for (const a of prior) {
        const edges = pairs.filter((p) => p.a.ref === a)
        if (
          edges.length &&
          edges.every((p) =>
            [p.a, p.b].every((f) => model.tables.find((t) => t.name === f.ref.table)?.columns.some((c) => c.name === f.column))
          )
        )
          joins.push({
            id: 'join_' + ref.from + '_' + a.from,
            leftTable: a.table,
            rightTable: ref.table,
            leftColumns: edges.map((p) => p.a.column),
            rightColumns: edges.map((p) => p.b.column)
          })
      }
    } else if (['1:N', 'N:M'].includes(matched.r.cardinality ?? '') && ts.some((t) => /^(sum|count|avg)$/i.test(t.raw))) {
      issues.push({ kind: 'fanout', detail: matched.r.leftTable + ' → ' + ref.table + ' ' + matched.r.cardinality })
    }
  }
  return report
}
