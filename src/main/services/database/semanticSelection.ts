import type { SemanticColumn, SemanticModel, SemanticTable } from '../../../shared/types'

function tokens(text: string): string[] {
  const words = new Set<string>()
  for (const match of text.toLowerCase().matchAll(/[a-z0-9_]+|[\u4e00-\u9fff]+|[\p{L}\p{N}]+/gu)) {
    const part = match[0]
    if (part.length < 2) continue
    words.add(part)
    if (/[\u4e00-\u9fff]/.test(part)) {
      for (let i = 1; i < part.length; i++) words.add(part.slice(i - 1, i + 1))
    }
  }
  return [...words]
}

function searchable(item: SemanticTable | SemanticColumn): string {
  return [item.name, item.businessName, item.description, ...(item.synonyms ?? [])].filter(Boolean).join(' ').toLowerCase()
}

// Binary character n-gram vectors complement exact aliases without sending metadata to an embedding service.
function vector(text: string) {
  const grams = new Set<string>()
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const n = /[一-鿿]/.test(word) ? 2 : 3
    for (let i = n; i <= word.length; i++) grams.add(word.slice(i - n, i))
  }
  return grams
}
function cosine(a: Set<string>, b: Set<string>) {
  let hits = 0
  for (const g of a) if (b.has(g)) hits++
  return hits < 2 ? 0 : hits / Math.sqrt(a.size * b.size)
}

export function selectSchemaTables(names: string[], model: SemanticModel, maxTables: number, question = '') {
  const definitions = new Map(model.tables.map((t) => [t.name, t]))
  const live = new Set(names)
  const enabled = model.tables.filter((t) => live.has(t.name) && t.enabled !== false)
  const available = new Set([...enabled.map((t) => t.name), ...names.filter((name) => definitions.get(name)?.enabled !== false)])
  const query = question.trim().toLowerCase()
  const terms = tokens(query)
  const queryVector = vector(query)
  const evidence = new Map<string, string[]>()
  const glossary = model.glossary
    .filter(
      (g) =>
        g.enabled !== false &&
        g.term.trim() &&
        (!g.table ||
          (available.has(g.table) &&
            (!g.column || definitions.get(g.table)?.columns.some((c) => c.name === g.column && c.enabled !== false))))
    )
    .map((g) => {
      const hay = (g.term + ' ' + g.definition).toLowerCase()
      const match = [g.term, ...(g.synonyms ?? [])].some((alias) => alias.trim() && query.includes(alias.trim().toLowerCase()))
        ? 2
        : terms.some((t) => hay.includes(t))
          ? 1
          : 0
      return { ...g, match }
    })
    .sort((a, b) => b.match - a.match)
    .slice(0, 30)
  const related = new Set(glossary.filter((g) => g.match).flatMap((g) => tokens(g.term + ' ' + g.definition)))

  // Compute the expensive column/term matches once per candidate, outside the comparator.
  const ranked = [...available].map((name) => {
    if (!query) return { name, score: 0, direct: false }
    const table = definitions.get(name)
    const hay = table ? searchable(table) : name.toLowerCase()
    const exact = [name, table?.businessName, ...(table?.synonyms ?? [])].some(
      (n) => n && (terms.includes(n.toLowerCase()) || (n.length > 1 && query.includes(n.toLowerCase())))
    )
    const bindings = glossary.filter((g) => g.match === 2 && g.table === name)
    const matches = bindings.map((g) => g.term + ' → ' + name + (g.column ? '.' + g.column : ''))
    if (exact) matches.push(table?.businessName || name)
    let score = bindings.length * 30
    for (const term of terms) if (hay.includes(term)) score += 6
    const columns = (table?.columns ?? [])
      .filter((c) => c.enabled !== false)
      .map((c) => {
        const text =
          searchable(c) +
          ' ' +
          (c.enums ?? [])
            .map((e) => e.label)
            .join(' ')
            .toLowerCase()
        if (terms.some((t) => text.includes(t))) {
          score += 2
          if (matches.length < 6) matches.push(c.name + (c.businessName ? ' · ' + c.businessName : ''))
        }
        return text
      })
    if (!score && !exact && queryVector.size) {
      const similarity = cosine(queryVector, vector(hay))
      if (similarity >= 0.32) {
        score += similarity * 5
        matches.push('≈ ' + (table?.businessName || name))
      }
    }
    if (related.size) {
      const text = [hay, ...columns].join(' ')
      let hits = 0
      for (const word of related) if (text.includes(word) && ++hits === 8) break
      score += hits * 3
    }
    if (score && !matches.length) matches.push(...terms.filter((t) => hay.includes(t)).slice(0, 3))
    if (matches.length) evidence.set(name, matches)
    return { name, score, direct: exact || bindings.length > 0 }
  })
  if (query) ranked.sort((a, b) => Number(b.direct) - Number(a.direct) || b.score - a.score)

  const neighbors = new Map<string, string[]>()
  const link = (from: string, to: string) => {
    const list = neighbors.get(from) ?? []
    list.push(to)
    neighbors.set(from, list)
  }
  const relations = model.relations.filter((r) => {
    if (r.enabled === false || !available.has(r.leftTable) || !available.has(r.rightTable)) return false
    link(r.leftTable, r.rightTable)
    link(r.rightTable, r.leftTable)
    return true
  })
  // Reserve slots for direct matches before expanding one hop. Cycles cannot exhaust the budget.
  const selected = new Set<string>()
  const add = (name: string) => {
    if (selected.size < maxTables) selected.add(name)
  }
  if (query) {
    for (const row of ranked) {
      if (selected.size >= maxTables || (!row.direct && !row.score)) break
      add(row.name)
    }
    for (const name of [...selected]) {
      if (selected.size >= maxTables) break
      for (const neighbor of neighbors.get(name) ?? []) {
        if (!selected.has(neighbor)) evidence.set(neighbor, [name + ' → ' + neighbor])
        add(neighbor)
      }
    }
  }
  for (const row of ranked) {
    if (selected.size >= maxTables) break
    add(row.name)
  }
  return { tables: [...selected], definitions, relations, glossary, evidence }
}
