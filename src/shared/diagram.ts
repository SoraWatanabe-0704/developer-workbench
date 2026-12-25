export const symbols = [
  'box',
  'start',
  'decision',
  'database',
  'text',
  'note',
  'person',
  'cloud',
  'lane',
  'service',
  'table',
  'class',
  'server',
  'queue',
  'cache',
  'api',
  'container',
  'gateway',
  'circle',
  'document'
] as const
export type Kind = (typeof symbols)[number]
export type Binding = { connectionId: string; database?: string; schema?: string; table?: string }
export type Item = {
  id: string
  kind: Kind
  x: number
  y: number
  w: number
  h: number
  angle: number
  title: string
  detail: string
  fill: string
  stroke: string
  ink: string
  font: number
  weight: number
  border: number
  radius: number
  z: number
  group?: string
  requestId?: string
  link?: Binding
  bindings?: Record<string, Binding>
}
export type Wire = {
  id: string
  from: string
  to: string
  sourcePort?: string
  targetPort?: string
  title: string
  color: string
  dash: boolean
  arrow: boolean
  route: 'straight' | 'elbow' | 'curve'
  points: { x: number; y: number }[]
}
export type Drawing = { nodes: Item[]; edges: Wire[] }
export type Page = Drawing & {
  id: string
  title: string
  project: string
  mode: 'canvas' | 'mermaid'
  source: string
  revision: number
  updated: number
  origin?: Binding
  shelf?: boolean
}
export type Entry = Pick<Page, 'id' | 'title' | 'project' | 'mode' | 'revision' | 'updated' | 'shelf'>
export type Version = { revision: number; updated: number }
const small = (x: unknown, n = 256) => (typeof x === 'string' ? x.slice(0, n) : '')
const color = (x: unknown, d: string) => (typeof x === 'string' && /^#[abcdef\d]{6}$/i.test(x) ? x : d)
const num = (x: unknown, d: number, min = -50000, max = 50000) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : d
export function key(s: unknown): string {
  if (typeof s !== 'string' || !/^[-a-zA-Z0-9_.:]{1,150}$/.test(s) || s in Object.prototype) throw Error('Invalid diagram ID')
  return s
}
function binding(x?: Binding) {
  if (!x?.connectionId) return
  return {
    connectionId: key(x.connectionId),
    database: small(x.database) || undefined,
    schema: small(x.schema) || undefined,
    table: small(x.table) || undefined
  }
}
export function item(id: string, title: string, kind: Kind = 'box', opts: Partial<Item> = {}): Item {
  const card = ['class', 'table'].includes(kind)
  return {
    id: key(id),
    title: small(title, 300),
    detail: small(opts.detail, 12000),
    kind: symbols.includes(kind) ? kind : 'box',
    x: num(opts.x, 60),
    y: num(opts.y, 60),
    w: num(opts.w, card ? 242 : kind === 'circle' ? 80 : 158, 22, 2200),
    h: num(opts.h, card ? 150 : kind === 'decision' ? 106 : kind === 'circle' ? 80 : 72, 20, 5000),
    angle: num(opts.angle, 0, -360, 360),
    fill: color(opts.fill, '#eef2ff'),
    ink: color(opts.ink, '#263568'),
    stroke: color(opts.stroke, '#7084df'),
    font: num(opts.font, 14, 8, 60),
    weight: opts.weight === 400 ? 400 : 600,
    border: num(opts.border, 1.5, 0, 10),
    radius: num(opts.radius, 10, 0, 100),
    z: num(opts.z, 2),
    group: opts.group ? key(opts.group) : undefined,
    requestId: opts.requestId ? key(opts.requestId) : undefined,
    link: binding(opts.link),
    bindings: opts.bindings
      ? Object.fromEntries(
          Object.entries(opts.bindings)
            .slice(0, 80)
            .flatMap(([k, v]) => {
              const b = binding(v)
              return b ? [[key(k), b]] : []
            })
        )
      : undefined
  }
}
export function wire(id: string, from: string, to: string, title = '', opts: Partial<Wire> = {}): Wire {
  const port = (v?: string) => (v && ['left', 'right', 'top', 'bottom'].includes(v) ? v : undefined)
  return {
    id: key(id),
    from: key(from),
    to: key(to),
    sourcePort: port(opts.sourcePort),
    targetPort: port(opts.targetPort),
    title: small(title),
    color: color(opts.color, '#8492ad'),
    arrow: opts.arrow !== false,
    dash: !!opts.dash,
    route: opts.route === 'curve' || opts.route === 'straight' ? opts.route : 'elbow',
    points: Array.isArray(opts.points) ? opts.points.slice(0, 100).map((p) => ({ x: num(p.x, 0), y: num(p.y, 0) })) : []
  }
}
export function drawing(raw: Drawing): Drawing {
  if (!Array.isArray(raw?.nodes) || !Array.isArray(raw?.edges) || raw.nodes.length > 600 || raw.edges.length > 1600)
    throw Error('Expected nodes (≤600) and edges (≤1600)')
  const nodes = raw.nodes.map((n) => item(n.id, n.title, n.kind, n)),
    edges = raw.edges.map((e) => wire(e.id, e.from, e.to, e.title, e))
  const ids = new Set(nodes.map((n) => n.id))
  if (
    edges.some((e) => !ids.has(e.to) || !ids.has(e.from)) ||
    new Set([...ids, ...edges.map((e) => e.id)]).size !== nodes.length + edges.length
  )
    throw Error('Duplicate ID or missing edge endpoint')
  return { nodes, edges }
}
export function page(p: Partial<Page> & { id: string }): Page {
  if ((p.source?.length || 0) > 200000) throw Error('Source too large')
  return {
    ...drawing({ nodes: p.nodes ?? [], edges: p.edges ?? [] }),
    id: key(p.id),
    title: small(p.title, 120).trim() || 'Diagram',
    project: small(p.project),
    mode: p.mode === 'mermaid' ? 'mermaid' : 'canvas',
    source: small(p.source, 200000),
    revision: num(p.revision, 0, 0, 1e9),
    updated: num(p.updated, 0, 0, 1e14),
    origin: binding(p.origin),
    shelf: !!p.shelf
  }
}
export function portable(p: Page) {
  return {
    format: 'workbench-diagram/1',
    title: p.title,
    mode: p.mode,
    source: p.source,
    nodes: p.nodes.map(({ link, bindings, requestId, ...n }) => n),
    edges: p.edges
  }
}
export function describeChanges(a: Page, b: Page) {
  const map = (d: Drawing) => new Map([...d.nodes, ...d.edges].map((x) => [x.id, x]))
  const before = map(a),
    after = map(b),
    lines: string[] = []
  for (const [id, x] of before) if (!after.has(id)) lines.push('− ' + (x.title || id))
  for (const [id, x] of after) {
    const old = before.get(id)
    if (!old) lines.push('+ ' + (x.title || id))
    else if (JSON.stringify(x) !== JSON.stringify(old)) {
      lines.push('~ ' + (x.title || id))
      if ('detail' in old && 'detail' in x && x.detail !== old.detail) {
        const left = old.detail.split('\n'),
          right = x.detail.split('\n')
        for (const s of left) if (!right.includes(s)) lines.push('  − ' + s)
        for (const s of right) if (!left.includes(s)) lines.push('  + ' + s)
      }
    }
  }
  if (a.title !== b.title) lines.push(a.title + ' → ' + b.title)
  if (a.source !== b.source || a.mode !== b.mode) lines.push('~ Mermaid')
  if (a.project !== b.project) lines.push('~ Project')
  return lines
}
