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
export type LineStyle = 'solid' | 'dashed' | 'dotted'
export type Point = { x: number; y: number }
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
  /** 是否启用填充；false 表示无填充（保留 fill 颜色便于恢复） */
  fillEnabled: boolean
  stroke: string
  ink: string
  font: number
  weight: number
  border: number
  /** 边框线型：实线 / 虚线 / 点线 */
  borderStyle: LineStyle
  radius: number
  z: number
  group?: string
  requestId?: string
  link?: Binding
  bindings?: Record<string, Binding>
}
export type WireLineStyle = LineStyle
export type Wire = {
  id: string
  /** 端点节点 id；空字符串表示自由端点（使用 fromPoint / toPoint） */
  from: string
  to: string
  /** 自由端点坐标（不连接任何图形时使用） */
  fromPoint?: Point
  toPoint?: Point
  sourcePort?: string
  targetPort?: string
  title: string
  color: string
  dash: boolean
  /** 线型：实线 / 虚线 / 点线（dash 保持与旧文档 / 导入导出兼容，lineStyle !== 'solid' 时为 true） */
  lineStyle: WireLineStyle
  /** 线宽（px） */
  width: number
  arrow: boolean
  /** 起点箭头（双向箭头） */
  arrowStart: boolean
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
    fillEnabled: opts.fillEnabled !== false,
    ink: color(opts.ink, '#263568'),
    stroke: color(opts.stroke, '#7084df'),
    font: num(opts.font, 14, 8, 60),
    weight: opts.weight === 400 ? 400 : 600,
    border: num(opts.border, 1.5, 0, 10),
    borderStyle: opts.borderStyle === 'dashed' || opts.borderStyle === 'dotted' ? opts.borderStyle : 'solid',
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
  const endpoint = (v: string) => (v === '' ? '' : key(v))
  const point = (p?: Point) =>
    p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? { x: num(p.x, 0), y: num(p.y, 0) }
      : undefined
  const lineStyle: WireLineStyle =
    opts.lineStyle === 'solid' || opts.lineStyle === 'dashed' || opts.lineStyle === 'dotted'
      ? opts.lineStyle
      : opts.dash
        ? 'dashed'
        : 'solid'
  const fromId = endpoint(from)
  const toId = endpoint(to)
  return {
    id: key(id),
    from: fromId,
    to: toId,
    ...(fromId === '' ? { fromPoint: point(opts.fromPoint) ?? { x: 0, y: 0 } } : {}),
    ...(toId === '' ? { toPoint: point(opts.toPoint) ?? { x: 0, y: 0 } } : {}),
    sourcePort: fromId ? port(opts.sourcePort) : undefined,
    targetPort: toId ? port(opts.targetPort) : undefined,
    title: small(title),
    color: color(opts.color, '#8492ad'),
    arrow: opts.arrow !== false,
    arrowStart: !!opts.arrowStart,
    dash: lineStyle !== 'solid',
    lineStyle,
    width: Math.round(num(opts.width, 1.7, 0.5, 8) * 10) / 10,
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
  const validEnd = (id: string, point?: Point) => (id === '' ? !!point : ids.has(id))
  if (
    edges.some((e) => !validEnd(e.to, e.toPoint) || !validEnd(e.from, e.fromPoint)) ||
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
