import type { SemanticModel, SemanticTable, SemanticColumn, TableStructure, SemanticRule } from '../types'
import { ruleText } from './review'

export function mergeStructure(st: TableStructure, previous?: SemanticTable): SemanticTable {
  const old = new Map(previous?.columns.map((c) => [c.name, c]))
  const idx = new Map(previous?.indexes.map((i) => [i.name, i]))
  return {
    ...previous,
    name: st.table,
    comment: st.comment ?? previous?.comment,
    columns: st.columns.map((c) => ({
      ...old.get(c.name),
      name: c.name,
      dataType: c.dataType,
      comment: c.comment
    })),
    indexes: st.indexes.map((i) => ({ ...idx.get(i.name), name: i.name, columns: i.columns, unique: i.unique }))
  }
}

export function impact(before: SemanticModel, after: SemanticModel) {
  const changes: string[] = []
  const changed = new Set<string>()
  const newer = new Map(after.tables.map((t) => [t.name, t]))
  for (const t of before.tables) {
    const next = newer.get(t.name)
    if (!next) {
      changes.push('− ' + t.name)
      changed.add(t.name)
      continue
    }
    const fields = new Map(next.columns.map((c) => [c.name, c]))
    for (const col of t.columns) {
      const n = fields.get(col.name)
      const key = t.name + '.' + col.name
      if (!n || (col.dataType && n.dataType && col.dataType !== n.dataType)) {
        changes.push(!n ? '− ' + key : key + ' · ' + col.dataType + ' → ' + n.dataType)
        changed.add(key)
      }
    }
    const old = new Set(t.columns.map((c) => c.name))
    for (const col of next.columns) if (!old.has(col.name)) changes.push('+ ' + t.name + '.' + col.name)
  }
  const old = new Set(before.tables.map((t) => t.name))
  for (const t of after.tables) if (!old.has(t.name)) changes.push('+ ' + t.name)
  const hit = (t: string, c?: string) => changed.has(t) || changed.has(t + '.' + c)
  const affected = [
    ...(before.rules ?? []).filter((r) => hit(r.table, r.column)).map(ruleText),
    ...before.relations
      .filter((r) => r.leftColumns.some((c) => hit(r.leftTable, c)) || r.rightColumns.some((c) => hit(r.rightTable, c)))
      .map((r) => r.leftTable + ' → ' + r.rightTable),
    ...before.glossary.filter((g) => g.table && hit(g.table, g.column)).map((g) => g.term),
    ...(before.apiLinks ?? []).filter((l) => hit(l.table, l.column)).map((l) => l.path)
  ]
  return { changes, affected }
}

export function diffDefinitions(before: SemanticModel, after: SemanticModel) {
  const entries = (m: SemanticModel) => {
    const result = new Map<string, string>()
    for (const { columns, indexes, ...t } of m.tables) {
      result.set(t.name, JSON.stringify(t))
      for (const col of columns) result.set(t.name + '.' + col.name, JSON.stringify(col))
      for (const i of indexes) result.set(t.name + ' #' + i.name, JSON.stringify(i))
    }
    for (const rule of m.rules ?? []) result.set('WHERE ' + rule.table + '.' + rule.column + ' ' + rule.id, JSON.stringify(rule))
    for (const r of m.relations) result.set('JOIN ' + r.leftTable + ' → ' + r.rightTable + ' ' + r.id, JSON.stringify(r))
    for (const g of m.glossary) result.set('≡ ' + g.term, JSON.stringify(g))
    for (const link of m.apiLinks ?? []) result.set('API ' + link.requestId + ' ' + link.path, JSON.stringify(link))
    return result
  }
  const a = entries(before),
    b = entries(after)
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((key) => ({ key, before: a.get(key), after: b.get(key) }))
}

// Import only definitions whose physical targets exist locally. Never copy API request IDs, arbitrary SQL or connection settings.
export function reuseDefinitions(target: SemanticModel, source: SemanticModel) {
  const sourceTables = new Map(source.tables.map((t) => [t.name, t]))
  const compatible = new Set<string>()
  const tables = target.tables.map((t) => {
    const from = sourceTables.get(t.name)
    if (!from) return t
    const cols = new Map(from.columns.map((c) => [c.name, c]))
    return {
      ...t,
      businessName: from.businessName || t.businessName,
      description: from.description || t.description,
      synonyms: from.synonyms?.length ? from.synonyms : t.synonyms,
      grain: from.grain || t.grain,
      enabled: t.enabled === false ? false : (from.enabled ?? t.enabled),
      columns: t.columns.map((c) => {
        const other = cols.get(c.name)
        if (!other || (other.dataType && c.dataType && other.dataType !== c.dataType)) return c
        compatible.add(t.name + '.' + c.name)
        return {
          ...c,
          businessName: other.businessName || c.businessName,
          description: other.description || c.description,
          synonyms: other.synonyms?.length ? other.synonyms : c.synonyms,
          enums: other.enums?.length ? other.enums : c.enums,
          unit: other.unit || c.unit,
          enabled: c.enabled === false ? false : (other.enabled ?? c.enabled)
        }
      })
    }
  })
  const can = (t: string, c: string) => compatible.has(t + '.' + c)
  const rules = [...(target.rules ?? [])]
  for (const r of source.rules ?? [])
    if (can(r.table, r.column) && !rules.some((x) => x.id === r.id || (x.table === r.table && x.column === r.column))) rules.push(r)
  const relations = [...target.relations]
  for (const r of source.relations)
    if (
      !r.condition?.trim() &&
      r.leftColumns.length &&
      r.leftColumns.length === r.rightColumns.length &&
      r.leftColumns.every((c, i) => can(r.leftTable, c) && can(r.rightTable, r.rightColumns[i])) &&
      !relations.some((x) => x.id === r.id)
    )
      relations.push(r)
  const glossary = [...target.glossary]
  for (const g of source.glossary)
    if (
      !glossary.some((x) => x.term === g.term) &&
      (!g.table || (g.column ? can(g.table, g.column) : tables.some((t) => t.name === g.table)))
    )
      glossary.push(g)
  return { ...target, tables, rules, relations, glossary }
}

export function inferRules(table: SemanticTable): SemanticRule[] {
  return table.columns.flatMap((c) => {
    const name = c.name.toLowerCase()
    const base = { id: 'auto_' + table.name + '_' + name, table: table.name, column: c.name, label: c.businessName || c.name, value: '' }
    if (/^(tenant_id|tenantid|org_id)$/.test(name)) return [{ ...base, kind: 'parameter', value: c.name } as SemanticRule]
    if (/^(deleted_at|removed_at)$/.test(name)) return [{ ...base, kind: 'null' } as SemanticRule]
    if (/^(is_deleted|deleted|del_flag)$/.test(name))
      return [{ ...base, kind: 'equals', value: /bool/i.test(c.dataType ?? '') ? 'false' : '0' } as SemanticRule]
    return []
  })
}

export function dictionaryInput(table: SemanticTable) {
  if (table.enabled === false) throw Error('Table excluded')
  const columns = table.columns.filter((c) => c.enabled !== false).map((c) => ({ name: c.name, dataType: c.dataType }))
  if (!columns.length) throw Error('No shared fields')
  return { name: table.name, columns: columns.slice(0, 120) }
}
export function applyDictionary(table: SemanticTable, text: string) {
  const draft = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
  ) as Partial<SemanticTable>
  const clean = (s: unknown) => (typeof s === 'string' ? s.trim().slice(0, 240) : '')
  const labels = (v: Partial<SemanticColumn>) => ({
    businessName: clean(v.businessName),
    description: clean(v.description),
    synonyms: Array.isArray(v.synonyms) ? v.synonyms.map(clean).filter(Boolean).slice(0, 8) : []
  })
  const fill = (item: SemanticTable | SemanticColumn, update: Partial<SemanticColumn>) => {
    const l = labels(update)
    return {
      businessName: item.businessName || l.businessName,
      description: item.description || l.description,
      synonyms: item.synonyms?.length ? item.synonyms : l.synonyms
    }
  }
  if (!Array.isArray(draft.columns)) throw Error('Invalid dictionary')
  const shared = new Set(dictionaryInput(table).columns.map((c) => c.name))
  const suggestions = new Map(draft.columns.filter((c) => c && shared.has(c.name)).map((c) => [c.name, c]))
  return {
    ...table,
    ...fill(table, draft),
    columns: table.columns.map((c) => {
      const suggestion = suggestions.get(c.name)
      return !suggestion || c.enabled === false ? c : { ...c, ...fill(c, suggestion) }
    })
  }
}

export function apiPaths(body: string) {
  if (body.length > 2_000_000) return []
  const paths = new Set<string>()
  const visit = (value: unknown, path: string, depth: number) => {
    if (depth > 10 || paths.size >= 300) return
    if (Array.isArray(value)) return visit(value[0], path + '[]', depth + 1)
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (paths.size >= 300) break
        if (/^[\p{L}_][\p{L}\p{N}_-]{0,99}$/u.test(k)) visit(v, path + '.' + k, depth + 1)
      }
    } else if (path !== '$' && value !== undefined) paths.add(path)
  }
  try {
    visit(JSON.parse(body), '$', 0)
  } catch {
    return []
  }
  return [...paths]
}
