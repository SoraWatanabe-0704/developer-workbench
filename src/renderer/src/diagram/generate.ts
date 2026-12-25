import dagre from '@dagrejs/dagre'
import { parse } from 'yaml'
import { drawing, item, wire, type Binding, type Drawing, type Kind, type Item, type Wire } from '@shared/diagram'
import type { TableStructure } from '@shared/types'
export function arrange(raw: Drawing, vertical = false): Drawing {
  const scene = drawing(raw)
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: vertical ? 'TB' : 'LR', nodesep: 38, ranksep: 90, marginx: 40, marginy: 40 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of scene.nodes) g.setNode(n.id, { width: n.w, height: n.h })
  for (const e of scene.edges) g.setEdge(e.from, e.to)
  dagre.layout(g)
  for (const n of scene.nodes) {
    const p = g.node(n.id)
    n.x = p.x - n.w / 2
    n.y = p.y - n.h / 2
  }
  for (const e of scene.edges) {
    e.points = []
    e.sourcePort = vertical ? 'bottom' : 'right'
    e.targetPort = vertical ? 'top' : 'left'
  }
  return scene
}
export const hues: Partial<Record<Kind, string[]>> = {
  database: ['#e2f6f2', '#239d91', '#145c58'],
  table: ['#e2f6f2', '#239d91', '#145c58'],
  cache: ['#ffe9eb', '#dd6b7b', '#902f42'],
  decision: ['#fff1d5', '#e3a23b', '#784614'],
  queue: ['#f0eaff', '#936edf', '#523398'],
  note: ['#fff6c9', '#d9b948', '#73571b'],
  cloud: ['#e2f3ff', '#499dd7', '#22578b'],
  api: ['#e2f3ff', '#499dd7', '#22578b'],
  start: ['#deF7e8', '#32a373', '#21684d'],
  lane: ['#f1f4f9', '#9aabc2', '#344462']
}
export function shape(kind: Kind, id: string, title: string, detail = '') {
  const [fill, stroke, ink] = hues[kind] || []
  const card = ['table', 'class'].includes(kind)
  return item(id, title, kind, {
    fill,
    stroke,
    ink,
    detail,
    h: card ? Math.max(92, 48 + detail.split('\n').length * 17) : kind === 'lane' ? 190 : undefined,
    w: kind === 'lane' ? 680 : undefined,
    z: kind === 'lane' ? 0 : 2
  })
}
export function generate(input: {
  nodes: { id: string; title: string; kind?: Kind; detail?: string }[]
  edges?: { from: string; to: string; title?: string; dash?: boolean }[]
}) {
  if (!input?.nodes?.length) throw Error('No nodes')
  return arrange({
    nodes: input.nodes.map((n) => shape(n.kind || 'box', n.id, n.title, n.detail)),
    edges: (input.edges ?? []).map((e, i) => wire('rel_' + i, e.from, e.to, e.title, { dash: e.dash }))
  })
}
export function er(tables: TableStructure[], origin?: Binding): Drawing {
  if (!tables.length) throw Error('No tables')
  const byName = new Map(tables.map((t) => [t.table.toLowerCase(), 'tbl_' + hash(t.table)]))
  const nodes = tables.map((t) => {
    const fields = t.columns.map(
      (c) =>
        (c.primaryKey ? 'PK  ' : t.foreignKeys.some((f) => f.columns.includes(c.name)) ? 'FK  ' : '     ') +
        c.name +
        '   ' +
        c.dataType +
        (c.nullable ? '' : ' *')
    )
    fields.push(...t.indexes.filter((i) => !i.primary).map((i) => (i.unique ? 'UQ ' : 'IX ') + i.columns.join(', ')))
    const n = shape('table', byName.get(t.table.toLowerCase())!, t.table, fields.join('\n'))
    if (origin) n.link = { ...origin, table: t.table }
    return n
  })
  const edges: Wire[] = []
  for (const [i, t] of tables.entries()) {
    const add = (target: string, label: string, dash = false) => {
      const to = byName.get(target.split('.').pop()!.toLowerCase())
      if (to && (!dash || nodes[i].id !== to))
        edges.push(wire('fk_' + hash(t.table + '|' + label + '|' + to), nodes[i].id, to, label, { dash }))
    }
    for (const f of t.foreignKeys) add(f.refTable, f.columns.join(', ') + ' → ' + f.refColumns.join(', '))
    for (const c of t.columns) {
      const name = /^(.+)_id$/i.exec(c.name)?.[1].toLowerCase()
      if (name && !t.foreignKeys.some((f) => f.columns.includes(c.name))) add(byName.has(name) ? name : name + 's', c.name + ' ?', true)
    }
  }
  return arrange({ nodes, edges })
}
function hash(s: string) {
  let a = 2166136261
  for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 16777619)
  return (a >>> 0).toString(36)
}
export function refreshER(old: Drawing, fresh: Drawing): Drawing {
  const known = new Map(old.nodes.map((n) => [n.id, n]))
  const nodes = fresh.nodes.map((n) => {
    const prev = known.get(n.id)
    return prev ? { ...prev, detail: n.detail, link: n.link, h: Math.max(prev.h, n.h) } : n
  })
  nodes.push(...old.nodes.filter((n) => !n.id.startsWith('tbl_') && !nodes.some((x) => x.id === n.id)))
  const ids = new Set(nodes.map((n) => n.id))
  const edges = fresh.edges.map((e) => old.edges.find((x) => x.id === e.id) || e)
  edges.push(...old.edges.filter((e) => !e.id.startsWith('fk_') && ids.has(e.from) && ids.has(e.to)))
  return drawing({ nodes, edges })
}
export function ddl(text: string) {
  const tables: TableStructure[] = []
  const sql = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/["`\[\]]/g, '')
  for (const match of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w.$\u0080-\uffff]+)\s*\(/gi)) {
    const t: TableStructure = { table: match[1].split('.').pop()!, columns: [], indexes: [], foreignKeys: [], ddl: null }
    let start = match.index! + match[0].length,
      depth = 1,
      quoted = false
    const parts: string[] = []
    for (let i = start; i < sql.length && depth; i++) {
      const ch = sql[i]
      if (ch === "'") quoted = !quoted
      if (quoted) continue
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (depth === 0 || (ch === ',' && depth === 1)) {
        parts.push(
          sql
            .slice(start, i)
            .trim()
            .replace(/^constraint\s+\S+\s+/i, '')
        )
        start = i + 1
      }
    }
    if (depth) throw Error('Unbalanced CREATE TABLE')
    const pk = new Set(
      parts.flatMap(
        (p) =>
          /^primary\s+key\s*\(([^)]+)\)/i
            .exec(p)?.[1]
            .split(',')
            .map((c) => c.trim()) || []
      )
    )
    for (const p of parts) {
      const fk = /references\s+([\w.$]+)\s*\(([^)]+)\)/i.exec(p)
      const name = p.split(/\s+/)[0]
      if (fk)
        t.foreignKeys.push({
          name: 'fk',
          columns: (/foreign\s+key\s*\(([^)]+)\)/i.exec(p)?.[1] || name).split(',').map((x) => x.trim()),
          refTable: fk[1],
          refColumns: fk[2].split(',').map((x) => x.trim())
        })
      if (/^(foreign|primary|unique|check|key|index)\b/i.test(p)) continue
      const type = /^\S+\s+(\w+(?:\s*\([^)]*\))?)/i.exec(p)?.[1]
      const primaryKey = pk.has(name) || /primary\s+key/i.test(p)
      if (type)
        t.columns.push({
          name,
          dataType: type,
          primaryKey,
          nullable: !primaryKey && !/not\s+null/i.test(p),
          defaultValue: null,
          autoIncrement: false,
          ordinal: t.columns.length
        })
    }
    tables.push(t)
  }
  return er(tables)
}
export function compose(text: string) {
  const services = parse(text, { maxAliasCount: 20, schema: 'core' })?.services
  if (!services || typeof services !== 'object') throw Error('Missing services')
  const names = Object.keys(services)
  const edges: Wire[] = []
  const nodes = names.map((name, i) => {
    const service = services[name],
      deps = service?.depends_on
    for (const dep of Array.isArray(deps) ? deps : Object.keys(deps || {})) {
      const j = names.indexOf(dep)
      if (j >= 0) edges.push(wire('dep' + edges.length, 's' + i, 's' + j, 'depends_on'))
    }
    return shape('container', 's' + i, name, String(service?.image || ''))
  })
  return arrange({ nodes, edges })
}
export function java(text: string) {
  const nodes: Item[] = [],
    edges: Wire[] = []
  const src = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/@\w+(?:\([^)]*\))?/g, '')
  for (const m of src.matchAll(/\b(class|record|interface)\s+(\w+)([^{]*)\{([^}]*)\}/g)) {
    const body = m[1] === 'record' ? m[3].slice(m[3].indexOf('(') + 1, m[3].lastIndexOf(')')).replace(/,(?![^<>]*>)/g, ';') + ';' : m[4]
    const fields = Array.from(
      body.matchAll(/(?:^|;)\s*(?:(?:private|public|protected|final|static)\s+)*([\w.<>[\], ]+?)\s+(\w+)\s*(?=;|=)/g),
      (v) => v[2] + ': ' + v[1]
    )
    nodes.push(shape('class', 'j' + nodes.length, m[2], fields.join('\n')))
  }
  if (!nodes.length) throw Error('No Java classes')
  for (const n of nodes)
    for (const t of nodes)
      if (n !== t && new RegExp('\\b' + t.title + '\\b').test(n.detail)) edges.push(wire('ref' + edges.length, n.id, t.id))
  return arrange({ nodes, edges })
}
export const mermaidSample =
  'sequenceDiagram\n    participant Client\n    participant API\n    participant DB\n    Client->>API: GET /orders\n    API->>DB: SELECT\n    DB-->>API: rows\n    API-->>Client: 200 OK'
export function toMermaid(d: Drawing) {
  const ids = new Map(d.nodes.map((n, i) => [n.id, 'N' + i]))
  const label = (s: string) => s.replace(/[^\p{L}\p{N} ./_-]/gu, ' ')
  return [
    'flowchart LR',
    ...d.nodes.map((n) => '  ' + ids.get(n.id) + '["' + label(n.title) + '"]'),
    ...d.edges.map((e) => '  ' + ids.get(e.from) + ' -->' + (e.title ? '|' + label(e.title) + '|' : '') + ' ' + ids.get(e.to))
  ].join('\n')
}
export function fromMermaid(text: string) {
  const nodes = new Map<string, Item>(),
    edges: Wire[] = []
  const get = (s: string) => {
    const m = /^(\w+)(?:\s*(\[|\(|\{)"?([^"\]})]*)"?[\]})])?$/.exec(s.trim())
    if (!m) throw Error('Only simple flowchart nodes are editable')
    if (!nodes.has(m[1]) || m[3]) nodes.set(m[1], shape(m[2] === '{' ? 'decision' : m[2] === '(' ? 'start' : 'box', m[1], m[3] || m[1]))
    return m[1]
  }
  for (const s of text
    .split(/[\n;]/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (/^(flowchart|graph)\s+\w+$|^%%/.test(s)) continue
    const edge = /^(.+?)\s*-->\s*(?:\|([^|]*)\|\s*)?(.+)$/.exec(s)
    if (edge) edges.push(wire('w' + edges.length, get(edge[1]), get(edge[3]), edge[2]))
    else get(s)
  }
  if (!nodes.size) throw Error('No nodes')
  return arrange({ nodes: [...nodes.values()], edges })
}
