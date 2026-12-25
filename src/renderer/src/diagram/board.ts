import { Graph, Selection, Transform, MiniMap, Export, History, Snapline, routerPresets, type Cell, type Node, type Edge } from '@antv/x6'
import { drawing, item, wire, type Drawing, type Item, type Point, type Wire } from '@shared/diagram'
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
  const borderStyle = n.borderStyle ?? 'solid'
  const strokeDasharray = borderStyle === 'dotted' ? '1.5 4' : borderStyle === 'dashed' ? '7 4' : 'none'
  const fillOpacity = n.fillEnabled === false ? 0 : n.kind === 'text' ? 0 : lane ? 0.6 : 1
  const base = {
    stroke: n.stroke,
    fill: n.fill,
    fillOpacity,
    strokeWidth: n.border,
    strokeDasharray,
    strokeLinecap: borderStyle === 'dotted' ? 'round' : 'butt',
    strokeLinejoin: 'round'
  }
  const body = { ...base, refWidth: '100%', refHeight: '100%' }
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
        ? { ...base, refCx: '50%', refCy: '50%', refRx: '50%', refRy: '50%' }
        : {
            ...body,
            rx: n.kind === 'start' ? 32 : n.radius,
            ry: n.kind === 'start' ? 32 : n.radius,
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
// X6 的 marker attr 不接受 null（会被忽略而保留旧箭头），关闭箭头时使用一个不可见的空 marker 覆盖
const emptyMarker = { name: 'path', d: 'M 0 0', fill: 'none', stroke: 'none' }
const arrowMarker = (color: string) => ({ name: 'block', width: 8, height: 6, fill: color, stroke: color })
const line = (e: Wire) => {
  const style = e.lineStyle ?? (e.dash ? 'dashed' : 'solid')
  const dash = style === 'dotted' ? '1.5 4' : style === 'dashed' ? '7 4' : 'none'
  return {
    stroke: e.color,
    strokeWidth: e.width ?? 1.7,
    strokeDasharray: dash,
    strokeLinecap: style === 'dotted' ? 'round' : 'butt',
    sourceMarker: e.arrowStart ? arrowMarker(e.color) : emptyMarker,
    targetMarker: e.arrow ? arrowMarker(e.color) : emptyMarker
  }
}
const edgeLabels = (e: Wire) => (e.title ? [e.title] : [])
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
  const terminal = (id: string, port: string | undefined, point: Point | undefined) =>
    id ? { cell: id, port } : { x: point?.x ?? 0, y: point?.y ?? 0 }
  const free = e.from === '' || e.to === ''
  return {
    shape: 'edge',
    id: e.id,
    data: e,
    source: terminal(e.from, e.sourcePort, e.fromPoint),
    target: terminal(e.to, e.targetPort, e.toPoint),
    vertices: e.points,
    zIndex: 1,
    attrs: { line: line(e) },
    labels: edgeLabels(e),
    router: e.route === 'elbow' && !free ? elbowRouter : 'normal',
    connector: e.route === 'curve' ? 'smooth' : 'rounded'
  }
}
function readNode(n: Node) {
  const data = n.getData<Item>(),
    size = n.size()
  return item(n.id, data.title, data.kind, { ...data, ...n.position(), w: size.width, h: size.height, angle: n.angle(), z: n.getZIndex() })
}
function freeEnds(e: Edge): { source: boolean; target: boolean } {
  return { source: !e.getSourceCell()?.isNode(), target: !e.getTargetCell()?.isNode() }
}
function isFreeEdge(e: Edge): boolean {
  const ends = freeEnds(e)
  return ends.source || ends.target
}
// X6 can emit mouseup for a discarded drag edge after removing it from the model.
// A wire is valid when at least one endpoint is attached to a node, or when both
// endpoints are deliberately free (the standalone connector tool).
function editable(cell: Cell): cell is Node | Edge {
  if (cell.isNode()) return true
  if (!cell.isEdge()) return false
  if (cell.getSourceCell()?.isNode() || cell.getTargetCell()?.isNode()) return true
  const d = cell.getData<Wire>()
  return !!d && d.from === '' && d.to === ''
}
function readWire(e: Edge) {
  const data = e.getData<Wire>()
  const src = e.getSourceCell(),
    tgt = e.getTargetCell()
  const from = src?.isNode() ? src.id : '',
    to = tgt?.isNode() ? tgt.id : ''
  const sp = e.getSourcePoint(),
    tp = e.getTargetPoint()
  const w = wire(e.id, from, to, data?.title, {
    ...data,
    sourcePort: from ? e.getSourcePortId() : undefined,
    targetPort: to ? e.getTargetPortId() : undefined,
    fromPoint: from ? undefined : { x: sp.x, y: sp.y },
    toPoint: to ? undefined : { x: tp.x, y: tp.y },
    points: e.getVertices()
  })
  // 只要有一端悬空就使用直线/曲线路由，折线路由只用于两端都连接的连线
  if ((w.from === '' || w.to === '') && w.route === 'elbow') w.route = 'straight'
  return w
}
let copy: Drawing | undefined
export class Board {
  g: Graph
  private notifyChange: () => void
  private notifySelect: () => void
  private container: HTMLDivElement
  private disposers: (() => void)[] = []
  private spaceDown = false
  private lineMode = false
  private inlineEditor: { input: HTMLInputElement; cell: Cell; cleanup: () => void } | null = null
  private endpointEdge: Edge | null = null
  private handles: { source: HTMLDivElement; target: HTMLDivElement } | null = null
  constructor(
    host: HTMLDivElement,
    map: HTMLDivElement,
    d: Drawing,
    change: () => void,
    select: () => void,
    scale: (x: number) => void,
    edit: (id: string) => void
  ) {
    this.container = host
    this.notifyChange = change
    this.notifySelect = select
    const g: Graph = (this.g = new Graph({
      container: host,
      autoResize: true,
      async: false,
      magnetThreshold: 'onleave',
      grid: { visible: true, size: 10, type: 'dot', args: { color: '#99a9c488', thickness: 1.3 } },
      // 画布平移/框选由 Board 自己协调：空白左键拖动框选，空格/中键拖动平移，滚轮平移、Ctrl/⌘+滚轮缩放
      panning: { enabled: false },
      mousewheel: { enabled: true, modifiers: ['ctrl', 'meta'], minScale: 0.1, maxScale: 3 },
      connecting: {
        // 允许从图形端口拖出后停在空白处，末端保持悬空仍保留连线
        allowBlank: true,
        allowLoop: false,
        allowNode: true,
        allowEdge: false,
        snap: { radius: 18 },
        highlight: true,
        // 拖回起点图形/端口附近时取消本次连线，避免产生零长度悬空线
        validateEdge: ({ edge }) => {
          const src = edge.getSourceCell(),
            tgt = edge.getTargetCell()
          const inside = (cell: Cell | null | undefined, p: Point) => {
            if (!cell || !cell.isNode()) return false
            const b = cell.getBBox()
            const pad = 10
            return p.x >= b.x - pad && p.x <= b.x + b.width + pad && p.y >= b.y - pad && p.y <= b.y + b.height + pad
          }
          if (!tgt && inside(src, edge.getTargetPoint())) return false
          if (!src && inside(tgt, edge.getSourcePoint())) return false
          return true
        },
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
    // 连线控制点工具（vertices / segments）只在连线被选中后显示：
    // 否则悬停时叠加的透明路径会拦截点击，导致点击连线无法选中、也就无法修改线型。
    const toolEdges = new Set<string>()
    const syncEdgeTools = (cells: Cell[]): void => {
      const selectedEdges = new Set(cells.filter((c) => c.isEdge()).map((c) => c.id))
      for (const id of [...toolEdges]) {
        if (selectedEdges.has(id)) continue
        const cell = g.getCellById(id)
        if (cell?.isEdge()) cell.removeTools()
        toolEdges.delete(id)
      }
      for (const id of selectedEdges) {
        if (toolEdges.has(id)) continue
        const cell = g.getCellById(id)
        if (cell?.isEdge()) {
          cell.addTools(['vertices', 'segments'])
          toolEdges.add(id)
        }
      }
    }
    // X6 的 Transform 插件只在 node:click 时创建缩放手柄；这里统一按选中状态同步，
    // 让拖入/粘贴/图层点击等方式选中的单个节点也能立刻显示缩放控件，同时避免多选或选中连线时残留手柄。
    g.on('selection:changed', () => {
      const cells = g.getSelectedCells().filter(editable)
      if (cells.length === 1 && cells[0].isNode()) g.createTransformWidget(cells[0] as Node)
      else g.clearTransformWidgets()
      syncEdgeTools(cells)
      this.syncEndpointHandles(cells)
      this.notifySelect()
    })
    g.on('scale', ({ sx }) => {
      scale(sx)
      this.positionEndpointHandles()
      this.placeInlineEditor()
    })
    g.on('translate', () => {
      this.positionEndpointHandles()
      this.placeInlineEditor()
    })
    g.on('cell:dblclick', ({ cell, e }) => {
      e.preventDefault()
      g.resetSelection(cell)
      this.beginInlineEdit(cell)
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
    g.on('edge:connected', ({ edge }) => {
      // 悬空端点的连线使用普通路由；否则会保留创建时的折线路由，重载前后表现不一致
      if (edge && isFreeEdge(edge)) {
        const w = readWire(edge)
        edge.setRouter('normal')
        edge.setConnector(w.route === 'curve' ? 'smooth' : 'rounded')
      }
      change()
    })
    this.setupInteractions(host)
    this.fit()
  }

  private setupInteractions(host: HTMLDivElement): void {
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
      this.g.translateBy(-e.deltaX * k, -e.deltaY * k)
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    this.disposers.push(() => host.removeEventListener('wheel', onWheel))

    const interactive = (e: KeyboardEvent): boolean => {
      const el = e.target
      return el instanceof Element && !!el.closest('input,textarea,select,[contenteditable=true]')
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (interactive(e)) return
      if (e.code === 'Space') {
        if (this.lineMode) {
          e.preventDefault()
          e.stopPropagation()
          this.cancelFreeLine()
          return
        }
        this.spaceDown = true
        host.classList.add('dg-pan-ready')
        if (!e.repeat) e.preventDefault()
      } else if (e.key === 'Escape' && this.lineMode) {
        e.preventDefault()
        e.stopPropagation()
        this.cancelFreeLine()
      }
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        this.spaceDown = false
        host.classList.remove('dg-pan-ready')
      }
    }
    const onBlur = (): void => {
      this.spaceDown = false
      host.classList.remove('dg-pan-ready')
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    this.disposers.push(() => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    })

    const onMouseDown = (e: MouseEvent): void => {
      const target = e.target as Element | null
      // 点击画布（非内联编辑框）时让侧栏输入框失焦，避免之后按空格平移被输入框接管
      if (!target?.closest('.dg-inline-editor')) {
        const active = document.activeElement as HTMLElement | null
        if (active && active !== document.body && typeof active.blur === 'function') active.blur()
      }
      if (e.button === 0 && this.lineMode) {
        const target = e.target as Element | null
        if (target?.closest('.x6-node,.x6-edge,.x6-cell-tool,.dg-endpoint-handle,.dg-inline-editor')) {
          this.cancelFreeLine()
          return
        }
        e.preventDefault()
        e.stopPropagation()
        this.beginFreeLineDraw(e)
        return
      }
      if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
        e.preventDefault()
        e.stopPropagation()
        this.startPanning(e)
      }
    }
    host.addEventListener('mousedown', onMouseDown, true)
    this.disposers.push(() => host.removeEventListener('mousedown', onMouseDown, true))

    const makeHandle = (end: 'source' | 'target'): HTMLDivElement => {
      const el = document.createElement('div')
      el.className = 'dg-endpoint-handle'
      el.dataset.end = end
      el.title = end === 'source' ? '拖动起点' : '拖动终点'
      el.style.display = 'none'
      el.addEventListener('mousedown', (e) => this.startEndpointDrag(e, end))
      host.appendChild(el)
      return el
    }
    this.handles = { source: makeHandle('source'), target: makeHandle('target') }
  }

  private startPanning(e: MouseEvent): void {
    let lastX = e.clientX,
      lastY = e.clientY
    this.container.classList.add('dg-panning')
    const move = (ev: MouseEvent): void => {
      this.g.translateBy(ev.clientX - lastX, ev.clientY - lastY)
      lastX = ev.clientX
      lastY = ev.clientY
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('mouseup', up, true)
      this.container.classList.remove('dg-panning')
    }
    window.addEventListener('mousemove', move, true)
    window.addEventListener('mouseup', up, true)
  }

  private snapPoint(p: Point): Point {
    const grid = Math.max(1, this.g.getGridSize() || 1)
    return { x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid }
  }

  /** 进入/退出自由连线绘制模式：激活后在画布空白处按住拖动即可画一条不连接图形的线 */
  startFreeLine(): void {
    if (this.lineMode) {
      this.cancelFreeLine()
      return
    }
    this.finishInlineEdit(false)
    this.lineMode = true
    this.container.classList.add('dg-line-mode')
  }

  cancelFreeLine(): void {
    this.lineMode = false
    this.container.classList.remove('dg-line-mode')
  }

  private beginFreeLineDraw(e: MouseEvent): void {
    const rect = this.container.getBoundingClientRect()
    const startLocal = this.snapPoint(this.g.clientToLocal(e.clientX, e.clientY))
    const sx = e.clientX,
      sy = e.clientY
    const preview = document.createElement('div')
    preview.className = 'dg-line-preview'
    this.container.appendChild(preview)
    const update = (ev: MouseEvent): void => {
      const x1 = sx - rect.left,
        y1 = sy - rect.top,
        x2 = ev.clientX - rect.left,
        y2 = ev.clientY - rect.top
      const len = Math.hypot(x2 - x1, y2 - y1),
        angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI)
      preview.style.left = `${x1}px`
      preview.style.top = `${y1}px`
      preview.style.width = `${len}px`
      preview.style.transform = `rotate(${angle}deg)`
    }
    const up = (ev: MouseEvent): void => {
      window.removeEventListener('mousemove', update, true)
      window.removeEventListener('mouseup', up, true)
      preview.remove()
      this.cancelFreeLine()
      const endLocal = this.snapPoint(this.g.clientToLocal(ev.clientX, ev.clientY))
      if (Math.hypot(endLocal.x - startLocal.x, endLocal.y - startLocal.y) >= 6) this.addFreeLine(startLocal, endLocal)
    }
    window.addEventListener('mousemove', update, true)
    window.addEventListener('mouseup', up, true)
  }

  addFreeLine(a: Point, b: Point): Edge {
    const e = wire(uid('e_'), '', '', '', { fromPoint: a, toPoint: b, route: 'straight' })
    const edge = this.g.addEdge(connection(e))
    this.g.resetSelection(edge)
    this.notifyChange()
    return edge
  }

  private syncEndpointHandles(cells: Cell[]): void {
    const edge = cells.length === 1 && cells[0].isEdge() && isFreeEdge(cells[0]) ? cells[0] : null
    this.endpointEdge = edge
    if (!this.handles) return
    const ends = edge ? freeEnds(edge) : { source: false, target: false }
    this.handles.source.style.display = ends.source ? '' : 'none'
    this.handles.target.style.display = ends.target ? '' : 'none'
    if (edge) this.positionEndpointHandles()
  }

  private positionEndpointHandles(): void {
    if (!this.handles || !this.endpointEdge) return
    if (!this.g.getCellById(this.endpointEdge.id)) {
      this.endpointEdge = null
      this.handles.source.style.display = 'none'
      this.handles.target.style.display = 'none'
      return
    }
    const rect = this.container.getBoundingClientRect()
    const place = (el: HTMLDivElement, p: Point): void => {
      const c = this.g.localToClient(p.x, p.y)
      el.style.left = `${c.x - rect.left}px`
      el.style.top = `${c.y - rect.top}px`
    }
    place(this.handles.source, this.endpointEdge.getSourcePoint())
    place(this.handles.target, this.endpointEdge.getTargetPoint())
  }

  private startEndpointDrag(ev: MouseEvent, end: 'source' | 'target'): void {
    ev.preventDefault()
    ev.stopPropagation()
    const edge = this.endpointEdge
    if (!edge || !this.g.getCellById(edge.id)) return
    this.finishInlineEdit(false)
    this.g.model.startBatch('move-anchor')
    const move = (e: MouseEvent): void => {
      const p = this.snapPoint(this.g.clientToLocal(e.clientX, e.clientY))
      if (end === 'source') edge.setSource(p)
      else edge.setTarget(p)
      this.positionEndpointHandles()
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('mouseup', up, true)
      this.g.model.stopBatch('move-anchor')
      this.positionEndpointHandles()
      this.notifyChange()
    }
    window.addEventListener('mousemove', move, true)
    window.addEventListener('mouseup', up, true)
  }

  private finishInlineEdit(commit: boolean): void {
    const ed = this.inlineEditor
    if (!ed) return
    this.inlineEditor = null
    const value = ed.input.value.trim()
    ed.cleanup()
    ed.input.remove()
    if (commit) this.setCellTitle(ed.cell, value)
  }

  private placeInlineEditor(): void {
    const ed = this.inlineEditor
    if (!ed) return
    const view = this.g.findViewByCell(ed.cell)
    // view.getBBox() 已经是应用了画布平移/缩放后的视口坐标（相对 graph 容器），不要再乘 matrix
    const bbox = view ? view.getBBox({ useCellGeometry: true }) : this.g.coord.localToGraphRect(ed.cell.getBBox())
    ed.input.style.left = `${bbox.x + bbox.width / 2}px`
    ed.input.style.top = `${bbox.y + bbox.height / 2}px`
    ed.input.style.width = `${Math.max(90, Math.min(280, bbox.width - 12))}px`
    ed.input.style.fontSize = `${Math.max(11, Math.min(18, 13 * this.g.zoom()))}px`
  }

  private beginInlineEdit(cell: Cell): void {
    if (!editable(cell)) return
    this.finishInlineEdit(false)
    const current = cell.isNode() ? readNode(cell).title : readWire(cell).title
    const input = document.createElement('input')
    input.className = 'dg-inline-editor'
    input.setAttribute('data-dg-inline-edit', '')
    input.setAttribute('aria-label', 'Edit text')
    input.spellcheck = false
    input.value = current
    const stop = (e: Event): void => e.stopPropagation()
    input.addEventListener('mousedown', stop)
    input.addEventListener('dblclick', stop)
    const finish = (commit: boolean): void => {
      if (this.inlineEditor?.input === input) this.finishInlineEdit(commit)
    }
    const onKey = (e: KeyboardEvent): void => {
      e.stopPropagation()
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        finish(true)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        finish(false)
      }
    }
    const onBlur = (): void => finish(true)
    input.addEventListener('keydown', onKey)
    input.addEventListener('blur', onBlur)
    this.inlineEditor = {
      input,
      cell,
      cleanup: () => {
        input.removeEventListener('mousedown', stop)
        input.removeEventListener('dblclick', stop)
        input.removeEventListener('keydown', onKey)
        input.removeEventListener('blur', onBlur)
      }
    }
    this.container.appendChild(input)
    this.placeInlineEditor()
    requestAnimationFrame(() => {
      if (this.inlineEditor?.input !== input) return
      input.focus()
      input.select()
    })
  }

  private setCellTitle(cell: Cell, title: string): void {
    this.g.batchUpdate(() => {
      if (cell.isNode()) {
        const old = readNode(cell)
        const n = item(cell.id, title, old.kind, { ...old })
        cell.setData(n, { overwrite: true })
        cell.setAttrs(face(n))
      } else if (cell.isEdge()) {
        const old = readWire(cell)
        const e = wire(cell.id, old.from, old.to, title, { ...old, fromPoint: old.fromPoint, toPoint: old.toPoint })
        cell.setData(e, { overwrite: true })
        cell.setLabels(edgeLabels(e))
      }
    })
    this.notifyChange()
  }

  dispose(): void {
    this.finishInlineEdit(false)
    this.cancelFreeLine()
    for (const fn of this.disposers) {
      try {
        fn()
      } catch {
        /* ignore */
      }
    }
    this.disposers = []
    this.handles?.source.remove()
    this.handles?.target.remove()
    this.handles = null
    this.endpointEdge = null
    this.container.classList.remove('dg-pan-ready', 'dg-panning', 'dg-line-mode')
    this.g.dispose()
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
    this.finishInlineEdit(false)
    const doc = drawing(d)
    this.g.batchUpdate(() => {
      this.g.cleanSelection()
      this.g.clearCells()
      this.g.addNodes(doc.nodes.map(config))
      this.g.addEdges(doc.edges.map(connection))
    })
    this.syncEndpointHandles([])
    this.fit()
  }
  add(n: Item, point?: { x: number; y: number }) {
    this.cancelFreeLine()
    this.finishInlineEdit(false)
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
          cell.setLabels(edgeLabels(e))
          cell.setRouter(e.route === 'elbow' && e.from !== '' && e.to !== '' ? elbowRouter : 'normal')
          cell.setConnector(e.route === 'curve' ? 'smooth' : 'rounded')
        }
      }
    })
    // 立即同步属性面板与文档状态（颜色/线型/线宽切换后 UI 无需等待其它事件即可更新）
    this.notifyChange()
    this.positionEndpointHandles()
  }
  remove() {
    this.finishInlineEdit(false)
    this.g.removeCells(this.g.getSelectedCells())
    this.syncEndpointHandles([])
  }
  copy() {
    const selected = this.g.getSelectedCells(),
      ids = new Set(selected.map((c) => c.id)),
      d = this.snapshot()
    copy = {
      nodes: d.nodes.filter((n) => ids.has(n.id)),
      edges: d.edges.filter((e) => ids.has(e.id) || (ids.has(e.from) && ids.has(e.to)))
    }
  }
  paste() {
    if (!copy || (!copy.nodes.length && !copy.edges.length)) return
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
      from: e.from ? (ids.get(e.from) ?? '') : '',
      to: e.to ? (ids.get(e.to) ?? '') : '',
      ...(e.from === '' && e.fromPoint ? { fromPoint: { x: e.fromPoint.x + 28, y: e.fromPoint.y + 28 } } : {}),
      ...(e.to === '' && e.toPoint ? { toPoint: { x: e.toPoint.x + 28, y: e.toPoint.y + 28 } } : {}),
      points: e.points.map((p) => ({ x: p.x + 28, y: p.y + 28 }))
    }))
    this.g.batchUpdate(() => {
      this.g.addNodes(nodes.map(config))
      this.g.addEdges(edges.map(connection))
      this.g.resetSelection([...nodes.map((n) => n.id), ...edges.map((e) => e.id)])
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
