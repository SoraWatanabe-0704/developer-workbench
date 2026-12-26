import type { SemanticModel, SemanticRelation } from '../types'
import { relationsFrom } from './review'

// Restrict snippets to equality joins between known columns. Do not reinterpret custom ON expressions.
export function suggestJoins(
  model: SemanticModel,
  table: string,
  alias: string,
  available: Set<string>,
  occupied: Set<string>,
  quote: (s: string) => string
) {
  const fields = new Map(model.tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name))]))
  const valid = (r: SemanticRelation) =>
    available.has(r.rightTable) &&
    !occupied.has(r.rightTable) &&
    r.leftColumns.every((c, i) => fields.get(r.leftTable)?.has(c) && fields.get(r.rightTable)?.has(r.rightColumns[i]))
  const snippet = (r: SemanticRelation, source: string) =>
    quote(r.rightTable) +
    ' ON ' +
    r.leftColumns
      .map((col, i) => quote(source) + '.' + quote(col) + ' = ' + quote(r.rightTable) + '.' + quote(r.rightColumns[i]))
      .join(' AND ')
  const direct = relationsFrom(model, table).filter(valid)
  const targets = new Set(direct.map((r) => r.rightTable))
  const suggestions = direct.map((r) => ({
    target: r.rightTable,
    sql: snippet(r, alias),
    path: [table, r.rightTable],
    detail: r.cardinality ?? ''
  }))
  for (const first of direct.slice(0, 20)) {
    for (const second of relationsFrom(model, first.rightTable)) {
      if (!valid(second) || targets.has(second.rightTable) || second.rightTable === table) continue
      suggestions.push({
        target: second.rightTable,
        sql: snippet(first, alias) + ' JOIN ' + snippet(second, first.rightTable),
        path: [table, first.rightTable, second.rightTable],
        detail: [first.cardinality, second.cardinality].filter(Boolean).join(' · ')
      })
      if (suggestions.length >= 60) return suggestions
    }
  }
  return suggestions
}
