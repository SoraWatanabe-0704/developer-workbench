import { Graph, Selection, Transform, MiniMap, Export, History, Snapline, routerPresets, type Cell, type Node, type Edge } from '@antv/x6'
import { drawing, item, wire, type Drawing, type Item, type Wire } from '@shared/diagram'
import { uid } from '../lib/utils'
import type { Signal } from './resources'
const paths: Record<string, string> = {
  decision: 'M50 0L100 50 50 100 0 50Z',
  database: 'M0 15C0 -5 100 -5 100 15V85C100 105 0 105 0 85Z M0 15C0 35 100 35 100 15',
  cloud: 'M20 95C-5 95 -4 40 14 40C13 2 49 -7 58 21C74 9 89 25 88 49C106 50 105 95 85 95Z',
  document: 'M0 0H80L100 20V100H0Z M80 0V20H100',
  note: 'M0 0H100V76L78 100H0Z M78 100V76H100',
  gateway: 'M18 0H82L100 50 82 100H18L0 50Z'
}
// Compact single-color SVG marks also survive standalone SVG/PDF export.
const marks: Record<string, string> = {
  person: 'M12 12a5 5 0 1 0 0-10 5 5 0 1 0 0 10M3 22c0-10 18-10 18 0',
  server: 'M2 3H22V10H2ZM2 14H22V21H2ZM5 6.5H7M5 17.5H7',
  service: 'M2 7L12 2L22 7V17L12 22L2 17ZM2 7L12 12L22 7M12 12V22',
  queue: 'M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17',
  cache: 'M4 4H20V20H4ZM8 8H16V16H8ZM8 2V4M16 2V4M8 20V22M16 20V22M2 8H4M2 16H4M20 8H22M20 16H22',
  api: 'M12 22A10 10 0 1 0 12 2A10 10 0 1 0 12 22M2 12H22M12 2Q3 12 12 22Q21 12 12 2',
  container: 'M2 5H22V19H2ZM6 9V15M12 9V15M18 9V15'
}
export function face(n: Item) {
  const card = ['class', 'table'].includes(n.kind),
    lane = n.kind === 'lane',
    path = paths[n.kind]
  const body = { stroke: n.stroke, fill: n.fill, strokeWidth: n.border, strokeLinejoin: 'round', refWidth: '100%', refHeight: '100%' }
  const mark = marks[n.kind]
  const title = {
    text: n.title,
    fill: n.ink,
    fontSize: n.font,
    fontWeight: n.weight,
    textAnchor: 'middle',
    textVerticalAnchor: 'middle',
    refX: mark ? '57%' : '50%',
    refY: card || lane ? 18 : n.detail ? '40%' : '50%',
    textWrap: { width: mark ? -48 : -12, height: card ? 22 : -8, ellipsis: true }
  }
  return {
    body: path
      ? { ...body, refD: path }
      : n.kind === 'circle'
        ? { stroke: n.stroke, fill: n.fill, strokeWidth: n.border, refCx: '50%', refCy: '50%', refRx: '50%', refRy: '50%' }
        : {
            ...body,
            rx: n.kind === 'start' ? 32 : n.radius,
            ry: n.kind === 'start' ? 32 : n.radius,
            fillOpacity: n.kind === 'text' ? 0 : lane ? 0.6 : 1,
            strokeOpacity: n.kind === 'text' ? 0 : 1
          },
    mark: {
      d: mark || 'M0 0',
      stroke: n.stroke,
      strokeLinejoin: 'round',
      strokeLinecap: 'round',
      strokeWidth: 1.8,
      fill: 'none',
      refX: 12,
      refY: '50%',
      refY2: -12,
      pointerEvents: 'none'
    },
    line: { stroke: 'none', refWidth: '100%', height: 1, y: 35, fill: n.stroke, opacity: card || lane ? 0.55 : 0 },
    title,
    detail: {
      text: n.detail,
      fill: n.ink,
      opacity: 0.84,
      fontSize: card ? 12 : 11,
      textVerticalAnchor: card ? 'top' : 'middle',
      textAnchor: card ? 'start' : 'middle',
      fontFamily: card ? 'monospace' : 'inherit',
      refX: card ? 12 : '50%',
      refY: card ? 44 : '69%',
      lineHeight: 17,
      textWrap: { width: -20, height: card ? -47 : 27, ellipsis: true }
    },
    signal: { text: '', fontSize: 11, fontWeight: 600, refX: '50%', refY: -12, textAnchor: 'middle', textVerticalAnchor: 'middle' }
  }
}
function config(n: Item) {
  const ports = ['top', 'right', 'bottom', 'left']
  return {
    id: n.id,
    shape: 'rect',
    x: n.x,
    y: n.y,
    width: n.w,
    height: n.h,
    zIndex: n.z,
    angle: n.angle,
    data: n,
    markup: [
      { tagName: paths[n.kind] ? 'path' : n.kind === 'circle' ? 'ellipse' : 'rect', selector: 'body' },
      { tagName: 'rect', selector: 'line' },
      { tagName: 'path', selector: 'mark' },
      ...['title', 'detail', 'signal'].map((selector) => ({ tagName: 'text', selector }))
    ],
    attrs: face(n),
    ports: {
      groups: Object.fromEntries(
        ports.map((position) => [
          position,
          { position, attrs: { circle: { r: 4, stroke: '#5269d6', strokeWidth: 1.5, magnet: true, fill: '#fff' } } }
        ])
      ),
      items: ports.map((group) => ({ group, id: group }))
    }
  }
}
const line = (e: Wire) => ({
  stroke: e.color,
  strokeWidth: 1.7,
  strokeDasharray: e.dash ? '6 4' : 'none',
  targetMarker: e.arrow ? { name: 'block', width: 8, height: 6 } : null
})
const elbowRouter = 'workbench-elbow'
Graph.registerRouter(elbowRouter, function (vertices, _, view) {
  if (!vertices.length) {
    const { sourceAnchor: a, targetAnchor: b, cell } = view
    const from = cell.getSourcePortId()
    const to = cell.getTargetPortId()
    const faces = (start: string, end: string) => (!from || from === start) && (!to || to === end)
    const vertical = a.y < b.y ? faces('bottom', 'top') : faces('top', 'bottom')
    const horizontal = a.x < b.x ? faces('right', 'left') : faces('left', 'right')
    // X6's orth router adds 20px at both ends, making short gaps look like overlapping nodes.
    if ((vertical && a.x === b.x) || (horizontal && a.y === b.y)) return []
    if (from && to && (horizontal || vertical)) {
      return routerPresets.er.call(this, vertices, { direction: horizontal ? 'H' : 'V', offset: 'center', min: 0 }, view)
    }
  }
  return routerPresets.orth.call(this, vertices, {}, view)
}, true)
function connection(e: Wire) {
  return {
    shape: 'edge',
    id: e.id,
    data: e,
    source: { cell: e.from, port: e.sourcePort },
    target: { cell: e.to, port: e.targetPort },
    vertices: e.points,
    zIndex: 1,
    attrs: { line: line(e) },
    labels: e.title ? [e.title] : [],
    router: e.route === 'elbow' ? elbowRouter : 'normal',
    connector: e.route === 'curve' ? 'smooth' : 'rounded'
  }
}
function readNode(n: Node) {
  const data = n.getData<Item>(),
    size = n.size()
  return item(n.id, data.title, data.kind, { ...data, ...n.position(), w: size.width, h: size.height, angle: n.angle(), z: n.getZIndex() })
}
// X6 can emit mouseup for a discarded drag edge after removing it from the model.
function editable(cell: Cell): cell is Node | Edge {
  return cell.isNode() || (cell.isEdge() && !!cell.getSourceCell()?.isNode() && !!cell.getTargetCell()?.isNode())
}
function readWire(e: Edge) {
  const data = e.getData<Wire>()
  return wire(e.id, e.getSourceCellId(), e.getTargetCellId(), data?.title, {
    ...data,
    sourcePort: e.getSourcePortId(),
    targetPort: e.getTargetPortId(),
    points: e.getVertices()
  })
}
let copy: Drawing | undefined
export class Board {
  g: Graph
  constructor(
    host: HTMLDivElement,
    map: HTMLDivElement,
    d: Drawing,
    change: () => void,
    select: () => void,
    scale: (x: number) => void,
    edit: (id: string) => void
  ) {
    const g: Graph = (this.g = new Graph({
      container: host,
      autoResize: true,
      async: false,
      magnetThreshold: 'onleave',
      grid: { visible: true, size: 10, type: 'dot', args: { color: '#99a9c488', thickness: 1.3 } },
      panning: { enabled: true, eventTypes: ['leftMouseDown', 'mouseWheel'] },
      mousewheel: { enabled: true, modifiers: ['ctrl', 'meta'], minScale: 0.1, maxScale: 3 },
      connecting: {
        allowBlank: false,
        allowLoop: false,
        allowNode: true,
        allowEdge: false,
        snap: { radius: 18 },
        highlight: true,
        createEdge: () =>
          g.createEdge({ shape: 'edge', attrs: { line: line(wire('new', 'a', 'b')) }, router: elbowRouter, connector: 'rounded', zIndex: 1 })
      }
    }))
    g.use(new Transform({ resizing: { enabled: true, minWidth: 22, minHeight: 20 }, rotating: { enabled: true, grid: 15 } }))
    g.use(
      new Selection({
        enabled: true,
        filter: editable,
        multiple: true,
        rubberband: true,
        modifiers: 'shift',
        showNodeSelectionBox: true,
        showEdgeSelectionBox: true,
        pointerEvents: 'none'
      })
    )
    g.use(new Snapline({ enabled: true })).use(new Export())
    g.use(new MiniMap({ container: map, width: 156, height: 100, padding: 8, scalable: true }))
    g.resetCells([...d.nodes.map((n) => g.createNode(config(n))), ...d.edges.map((e) => g.createEdge(connection(e)))])
    g.use(
      new History({
        enabled: true,
        stackSize: 100,
        beforeAddCommand: (_event, args) => !(args as { options?: { status?: boolean } }).options?.status
      })
    )
    g.on('history:change', change)
    g.on('selection:changed', select)
    g.on('scale', ({ sx }) => scale(sx))
    g.on('cell:dblclick', ({ cell }) => {
      g.resetSelection(cell)
      edit(cell.id)
    })
    g.on('cell:contextmenu', ({ cell, e }) => {
      e.preventDefault()
      g.resetSelection(cell)
      edit(cell.id)
    })
    g.on('node:click', ({ node }) => {
      const group = node.getData<Item>().group
      if (group) g.resetSelection(g.getNodes().filter((n) => n.getData<Item>().group === group))
    })
    g.on('edge:mouseenter', ({ edge }) => edge.addTools(['vertices', 'segments']))
    g.on('edge:mouseleave', ({ edge }) => edge.removeTools())
    g.on('edge:connected', change)
    this.fit()
  }
  fit() {
    if (this.g.getNodes().length) {
      this.g.zoomToFit({ padding: 55, maxScale: 1.05, minScale: 0.1 })
      this.g.centerContent()
    }
  }
  snapshot(): Drawing {
    return {
      nodes: this.g.getNodes().map(readNode),
      edges: this.g.getEdges().filter(editable).map(readWire)
    }
  }
  selected() {
    return this.g.getSelectedCells().filter(editable).map((c) => (c.isNode() ? readNode(c) : readWire(c)))
  }
  status(id: string, s?: Signal) {
    const cell = this.g.getCellById(id)
    if (cell?.isNode())
      cell.attr(
        'signal',
        { text: s?.text || '', fill: s ? { ok: '#13a477', warn: '#ec931e', bad: '#ed536e', idle: '#8292aa' }[s.level] : '#8392aa' },
        { status: true }
      )
  }
  replace(d: Drawing) {
    const doc = drawing(d)
    this.g.batchUpdate(() => {
      this.g.cleanSelection()
      this.g.clearCells()
      this.g.addNodes(doc.nodes.map(config))
      this.g.addEdges(doc.edges.map(connection))
    })
    this.fit()
  }
  add(n: Item, point?: { x: number; y: number }) {
    const el = this.g.container.getBoundingClientRect()
    const p = point || this.g.clientToLocal(el.x + el.width * 0.5, el.y + el.height * 0.45)
    let x = p.x - n.w / 2,
      y = p.y - n.h / 2
    if (!point) {
      const boxes = this.g.getNodes().map((c) => c.getBBox())
      const free = (xx: number, yy: number) =>
        boxes.every((r) => xx + n.w + 12 < r.x || xx > r.x + r.width + 12 || yy + n.h + 12 < r.y || yy > r.y + r.height + 12)
      for (let i = 0; i < 24 && !free(x, y); i++) {
        const sign = i % 2 ? 1 : -1,
          step = Math.floor(i / 2) + 1
        y = p.y - n.h / 2 + sign * step * (n.h + 20)
      }
    }
    const node = this.g.addNode(config({ ...n, x, y }))
    this.g.resetSelection(node)
    if (!point && Math.abs(y - p.y) > el.height / (2 * this.g.zoom()) - n.h) this.g.centerCell(node)
  }
  patch(part: Partial<Item & Wire>) {
    const g = this.g
    g.batchUpdate(() => {
      for (const cell of g.getSelectedCells().filter(editable)) {
        if (cell.isNode()) {
          const old = readNode(cell),
            n = item(cell.id, part.title ?? old.title, old.kind, { ...old, ...part })
          cell.setData(n, { overwrite: true })
          cell.setAttrs(face(n))
          cell.position(n.x, n.y)
          cell.resize(n.w, n.h)
          cell.rotate(n.angle, { absolute: true })
          cell.setZIndex(n.z)
        } else if (cell.isEdge()) {
          const old = readWire(cell),
            e = wire(cell.id, old.from, old.to, part.title ?? old.title, { ...old, ...part })
          cell.setData(e, { overwrite: true })
          cell.attr('line', line(e))
          cell.setLabels(e.title ? [e.title] : [])
          cell.setRouter(e.route === 'elbow' ? elbowRouter : 'normal')
          cell.setConnector(e.route === 'curve' ? 'smooth' : 'rounded')
        }
      }
    })
  }
  remove() {
    this.g.removeCells(this.g.getSelectedCells())
  }
  copy() {
    const ids = new Set(this.g.getSelectedCells().map((c) => c.id)),
      d = this.snapshot()
    copy = { nodes: d.nodes.filter((n) => ids.has(n.id)), edges: d.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) }
  }
  paste() {
    if (!copy?.nodes.length) return
    const ids = new Map(copy.nodes.map((n) => [n.id, uid('n_')]))
    const groups = new Map(copy.nodes.map((n) => [n.group, uid('g_')]))
    const nodes = copy.nodes.map((n) => ({
      ...n,
      id: ids.get(n.id)!,
      group: n.group ? groups.get(n.group) : undefined,
      x: n.x + 28,
      y: n.y + 28
    }))
    const edges = copy.edges.map((e) => ({
      ...e,
      id: uid('e_'),
      from: ids.get(e.from)!,
      to: ids.get(e.to)!,
      points: e.points.map((p) => ({ x: p.x + 28, y: p.y + 28 }))
    }))
    this.g.batchUpdate(() => {
      this.g.addNodes(nodes.map(config))
      this.g.addEdges(edges.map(connection))
      this.g.resetSelection(nodes.map((n) => n.id))
    })
    copy = { nodes, edges }
  }
  align(axis: 'x' | 'y', space: boolean) {
    const list = this.g
      .getSelectedCells()
      .filter((c) => c.isNode())
      .sort((a, b) => a.position()[axis] - b.position()[axis])
    if (list.length < 2) return
    const first = list[0].position()[axis],
      step = (list[list.length - 1].position()[axis] - first) / (list.length - 1)
    this.g.batchUpdate(() =>
      list.forEach((n, i) => {
        const p = n.position()
        p[axis] = first + (space ? step * i : 0)
        n.position(p.x, p.y)
      })
    )
  }
}
