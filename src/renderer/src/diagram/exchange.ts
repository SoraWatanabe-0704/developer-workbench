import { Inflate, strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { drawing, item, wire, page, portable, type Page, type Drawing, type Item, type Wire, type Kind } from '@shared/diagram'
const xml = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const doc = (s: string) => {
  if (/<!DOCTYPE|<!ENTITY/i.test(s) || s.length > 10000000) throw Error('Unsafe XML')
  const el = new DOMParser().parseFromString(s, 'application/xml')
  if (el.querySelector('parsererror')) throw Error('Invalid XML')
  return el
}
const ids = (n: Item, i: number) => [n.id, String(i + 2)] as const
const label = (n: Item) => [n.title, n.detail].filter(Boolean).join('\n')
export function drawio(d: Drawing) {
  const map = new Map(d.nodes.map(ids))
  const body = d.nodes
    .map((n) => {
      const tag =
        ({ decision: 'rhombus', circle: 'ellipse', database: 'cylinder', cloud: 'cloud', start: 'ellipse' } as Record<string, string>)[
          n.kind
        ] || 'rounded=1'
      return `<mxCell id="${map.get(n.id)}" value="${xml(label(n)).replaceAll('\n', '&#10;')}" vertex="1" parent="1" style="${tag};html=0;whiteSpace=wrap;fillColor=${n.fillEnabled === false ? 'none' : n.fill};fontColor=${n.ink};strokeColor=${n.stroke};strokeWidth=${n.border};dashed=${n.borderStyle && n.borderStyle !== 'solid' ? 1 : 0};dashPattern=${n.borderStyle === 'dotted' ? '1 4' : n.borderStyle === 'dashed' ? '6 4' : '1 1'};rotation=${n.angle};"><mxGeometry x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" as="geometry"/></mxCell>`
    })
    .join('')
  const edges = d.edges
    .map((e, i) => {
      const source = e.from ? ` source="${map.get(e.from)}"` : ''
      const target = e.to ? ` target="${map.get(e.to)}"` : ''
      const points =
        (e.from === '' ? `<mxPoint x="${e.fromPoint?.x ?? 0}" y="${e.fromPoint?.y ?? 0}" as="sourcePoint"/>` : '') +
        (e.to === '' ? `<mxPoint x="${e.toPoint?.x ?? 0}" y="${e.toPoint?.y ?? 0}" as="targetPoint"/>` : '')
      return `<mxCell id="e${i}" edge="1" parent="1"${source}${target} value="${xml(e.title)}" style="edgeStyle=orthogonalEdgeStyle;endArrow=${e.arrow ? 'classic' : 'none'};startArrow=${e.arrowStart ? 'classic' : 'none'};dashed=${Number(e.dash)};dashPattern=${e.lineStyle === 'dotted' ? '1 4' : e.lineStyle === 'dashed' ? '6 4' : '1 1'};strokeWidth=${e.width};strokeColor=${e.color};"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`
    })
    .join('')
  return (
    '<mxfile><diagram name="Page 1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
    body +
    edges +
    '</root></mxGraphModel></diagram></mxfile>'
  )
}
function decompress(s: string) {
  let text = ''
  const decoder = new Inflate((data) => {
    text += strFromU8(data)
    if (text.length > 8000000) throw Error('Diagram too large')
  })
  const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  for (let i = 0; i < bytes.length; i += 1024) decoder.push(bytes.subarray(i, i + 1024), i + 1024 >= bytes.length)
  return decodeURIComponent(text)
}
function checked(nodes: Item[], edges: Wire[]) {
  if (!nodes.length) throw Error('No supported shapes on first page')
  return drawing({ nodes, edges })
}
export function readDrawio(text: string) {
  const source = doc(text),
    sheet = source.querySelector('diagram') || source
  const graph = sheet.querySelector('mxGraphModel') || source.querySelector('mxGraphModel') || doc(decompress(sheet.textContent!.trim()))
  const nodes: Item[] = [],
    edges: Wire[] = [],
    map = new Map<string, string>()
  const title = (v: Element) =>
    (v.getAttribute('value') || v.parentElement?.getAttribute('label') || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  for (const v of graph.querySelectorAll('mxCell[vertex="1"]')) {
    const geo = v.querySelector('mxGeometry'),
      style = v.getAttribute('style') || ''
    const ref = v.id || v.parentElement!.id
    const id = 'n' + nodes.length
    map.set(ref, id)
    const props = Object.fromEntries(style.split(';').map((x) => x.split('=')))
    const kind: Kind = style.includes('rhombus')
      ? 'decision'
      : style.includes('cylinder')
        ? 'database'
        : style.includes('ellipse')
          ? 'circle'
          : style.includes('cloud')
            ? 'cloud'
            : 'box'
    const [name, ...detail] = title(v).split('\n')
    const borderDashed = style.includes('dashed=1')
    const borderDotted = borderDashed && /dashPattern=(?:1|0?\.\d+)\s+\d/.test(style)
    const borderWidth = /strokeWidth=([\d.]+)/.exec(style)?.[1]
    nodes.push(
      item(id, name, kind, {
        detail: detail.join('\n'),
        x: Number(geo?.getAttribute('x')),
        y: Number(geo?.getAttribute('y')),
        w: Number(geo?.getAttribute('width')) || 150,
        h: Number(geo?.getAttribute('height')) || 70,
        angle: +props.rotation,
        fill: props.fillColor,
        fillEnabled: props.fillColor !== 'none',
        stroke: props.strokeColor,
        ink: props.fontColor,
        border: borderWidth ? Number(borderWidth) : undefined,
        borderStyle: borderDotted ? 'dotted' : borderDashed ? 'dashed' : 'solid'
      })
    )
  }
  for (const v of graph.querySelectorAll('mxCell[edge="1"]')) {
    const style = v.getAttribute('style') || ''
    const geo = v.querySelector('mxGeometry')
    const from = map.get(v.getAttribute('source') || '') || ''
    const to = map.get(v.getAttribute('target') || '') || ''
    const srcPoint = geo?.querySelector('mxPoint[as="sourcePoint"]')
    const tgtPoint = geo?.querySelector('mxPoint[as="targetPoint"]')
    const fromPoint = !from && srcPoint ? { x: Number(srcPoint.getAttribute('x')) || 0, y: Number(srcPoint.getAttribute('y')) || 0 } : undefined
    const toPoint = !to && tgtPoint ? { x: Number(tgtPoint.getAttribute('x')) || 0, y: Number(tgtPoint.getAttribute('y')) || 0 } : undefined
    if ((from || fromPoint) && (to || toPoint)) {
      const dashed = style.includes('dashed=1')
      const dotted = dashed && /dashPattern=(?:1|0?\.\d+)\s+\d/.test(style)
      const width = /strokeWidth=([\d.]+)/.exec(style)?.[1]
      const startArrow = /startArrow=(?!none)/.test(style)
      edges.push(
        wire('e' + edges.length, from, to, title(v), {
          lineStyle: dotted ? 'dotted' : dashed ? 'dashed' : 'solid',
          dash: dashed,
          width: width ? Number(width) : undefined,
          arrowStart: startArrow,
          arrow: !style.includes('endArrow=none'),
          fromPoint,
          toPoint,
          route: from && to ? 'elbow' : 'straight'
        })
      )
    }
  }
  return checked(nodes, edges)
}
const ns = 'http://schemas.microsoft.com/office/visio/2012/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function relationships(type: string, target: string) {
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/${type}" Target="${target}"/></Relationships>`
}
function cells(data: Record<string, string | number>) {
  return Object.entries(data)
    .map(([k, v]) => `<Cell N="${k}" V="${xml(String(v))}"/>`)
    .join('')
}
function geo(points: number[][]) {
  return (
    '<Section N="Geometry" IX="0">' +
    points.map(([X, Y], i) => `<Row T="${i ? 'LineTo' : 'MoveTo'}" IX="${i + 1}">${cells({ X, Y })}</Row>`).join('') +
    '</Section>'
  )
}
// Basic, master-independent shapes in a single OPC page. Visio uses inches, origin bottom-left.
export function vsdx(d: Drawing) {
  const left = Math.min(...d.nodes.map((n) => n.x), 0) - 50,
    top = Math.min(...d.nodes.map((n) => n.y), 0) - 50
  const width = (Math.max(...d.nodes.map((n) => n.x + n.w), 900) + 50 - left) / 96,
    height = (Math.max(...d.nodes.map((n) => n.y + n.h), 600) + 50 - top) / 96
  type Pin = { x: number; y: number; id: number; w: number; h: number; diamond: boolean }
  const pins = new Map<string, Pin>()
  // Stop at the outline instead of drawing the connector across node labels.
  const boundary = (a: Pin, b: Pin) => {
    const dx = b.x - a.x,
      dy = b.y - a.y
    const px = (Math.abs(dx) * 2) / a.w,
      py = (Math.abs(dy) * 2) / a.h
    const scale = 1 / Math.max(2.01, a.diamond ? px + py : Math.max(px, py))
    return { ...a, x: a.x + dx * scale, y: a.y + dy * scale }
  }
  const shapes = d.nodes
    .map((n, i) => {
      const w = n.w / 96,
        h = n.h / 96,
        x = (n.x - left) / 96 + w / 2,
        y = height - (n.y - top) / 96 - h / 2
      pins.set(n.id, { x, y, w, h, diamond: n.kind === 'decision', id: i + 1 })
      return `<Shape ID="${i + 1}" NameU="${n.kind}.${i + 1}" Type="Shape">${cells({ PinX: x, PinY: y, Width: w, Height: h, LocPinX: w / 2, LocPinY: h / 2, Angle: (-n.angle * Math.PI) / 180, FillForegnd: n.fill, FillPattern: 1, LineColor: n.stroke, LinePattern: 1, LineWeight: 0.016 })}${geo(
        n.kind === 'decision'
          ? [
              [0, h / 2],
              [w / 2, h],
              [w, h / 2],
              [w / 2, 0],
              [0, h / 2]
            ]
          : [
              [0, 0],
              [w, 0],
              [w, h],
              [0, h],
              [0, 0]
            ]
      )}<Text>${xml(label(n))}</Text></Shape>`
    })
    .join('')
  let links = ''
  const edges = d.edges
    .filter((e) => pins.has(e.from) && pins.has(e.to))
    .map((e, i) => {
      const from = pins.get(e.from)!,
        to = pins.get(e.to)!,
        a = boundary(from, to),
        b = boundary(to, from),
        id = d.nodes.length + i + 1
      const w = Math.hypot(b.y - a.y, b.x - a.x)
      links += `<Connect FromSheet="${id}" FromCell="BeginX" FromPart="9" ToSheet="${a.id}" ToCell="PinX" ToPart="3"/><Connect FromSheet="${id}" FromCell="EndX" FromPart="12" ToSheet="${b.id}" ToCell="PinX" ToPart="3"/>`
      return `<Shape ID="${id}" Type="Shape">${cells({ PinX: (a.x + b.x) / 2, PinY: (a.y + b.y) / 2, Width: w, Height: 0, LocPinX: w / 2, LocPinY: 0, Angle: Math.atan2(b.y - a.y, b.x - a.x), BeginX: a.x, BeginY: a.y, EndX: b.x, EndY: b.y, LineColor: e.color, LineWeight: (e.width ?? 1.7) / 100, LinePattern: e.lineStyle === 'dotted' ? 3 : e.lineStyle === 'dashed' ? 2 : 1, EndArrow: e.arrow ? 4 : 0 })}${geo(
        [
          [0, 0],
          [w, 0]
        ]
      )}<Text>${xml(e.title)}</Text></Shape>`
    })
    .join('')
  const parts = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/><Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/><Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/></Types>',
    '_rels/.rels': relationships('document', 'visio/document.xml'),
    'visio/document.xml': `<VisioDocument xmlns="${ns}" xmlns:r="${rel}"><DocumentSettings/><StyleSheets/><DocumentSheet/></VisioDocument>`,
    'visio/_rels/document.xml.rels': relationships('pages', 'pages/pages.xml'),
    'visio/pages/pages.xml': `<Pages xmlns="${ns}" xmlns:r="${rel}"><Page ID="0" Name="Page-1" NameU="Page-1"><PageSheet>${cells({ PageWidth: width, PageHeight: height, PageScale: 1, DrawingScale: 1 })}</PageSheet><Rel r:id="rId1"/></Page></Pages>`,
    'visio/pages/_rels/pages.xml.rels': relationships('page', 'page1.xml'),
    'visio/pages/page1.xml': `<PageContents xmlns="${ns}" xmlns:r="${rel}"><Shapes>${shapes}${edges}</Shapes><Connects>${links}</Connects></PageContents>`
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])))
}
export function readVsdx(data: Uint8Array) {
  let size = 0
  const files = unzipSync(data, {
    filter: (f) => {
      if (!/^visio\/pages\/page(?:s|\d+)\.xml$/.test(f.name)) return false
      size += f.originalSize
      if (size > 12000000) throw Error('VSDX too large')
      return true
    }
  })
  const path = Object.keys(files)
    .filter((k) => /page\d+/.test(k))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))[0]
  if (!path) throw Error('No Visio pages')
  const sheet = doc(strFromU8(files[path]))
  const height =
    Number(
      files['visio/pages/pages.xml'] &&
        doc(strFromU8(files['visio/pages/pages.xml'])).querySelector('Cell[N="PageHeight"]')?.getAttribute('V')
    ) || 11
  const nodes: Item[] = [],
    edges: Wire[] = [],
    map = new Map<string, string>()
  const lines = new Map<string, { from?: string; to?: string }>()
  for (const c of sheet.querySelectorAll('Connect')) {
    const id = c.getAttribute('FromSheet')!
    const pair = lines.get(id) || {}
    if (c.getAttribute('FromCell') === 'BeginX') pair.from = c.getAttribute('ToSheet')!
    if (c.getAttribute('FromCell') === 'EndX') pair.to = c.getAttribute('ToSheet')!
    lines.set(id, pair)
  }
  const all = [...sheet.querySelectorAll('PageContents > Shapes > Shape')]
  for (const s of all) {
    const ref = s.getAttribute('ID')!
    if (lines.has(ref)) continue
    const value = (key: string) => s.querySelector('Cell[N="' + key + '"]')?.getAttribute('V') || ''
    const hint = (s.getAttribute('NameU') || '').split('.')[0].toLowerCase()
    const kind = hint === 'decision' || hint === 'diamond' ? 'decision' : hint === 'ellipse' || hint === 'circle' ? 'circle' : 'box'
    const id = 'v' + nodes.length,
      w = Number(value('Width')) * 96 || 148,
      h = Number(value('Height')) * 96 || 72
    map.set(ref, id)
    const [name, ...detail] = (s.querySelector('Text')?.textContent || s.getAttribute('Name') || 'Shape').trim().split('\n')
    nodes.push(
      item(id, name, kind, {
        detail: detail.join('\n'),
        x: Number(value('PinX')) * 96 - w / 2,
        y: (height - Number(value('PinY'))) * 96 - h / 2,
        w,
        h,
        fill: value('FillForegnd'),
        stroke: value('LineColor'),
        angle: (-Number(value('Angle')) * 180) / Math.PI
      })
    )
  }
  for (const [id, v] of lines) {
    const a = map.get(v.from || ''),
      b = map.get(v.to || '')
    if (a && b) {
      const connector = all.find((e) => e.getAttribute('ID') === id)
      const value = (name: string) => connector?.querySelector('Cell[N="' + name + '"]')?.getAttribute('V')
      const pattern = value('LinePattern')
      edges.push(
        wire('vline' + edges.length, a, b, connector?.querySelector('Text')?.textContent || '', {
          color: value('LineColor') || undefined,
          lineStyle: pattern === '3' ? 'dotted' : pattern === '2' ? 'dashed' : 'solid',
          dash: pattern === '2' || pattern === '3',
          width: value('LineWeight') ? Number(value('LineWeight')) * 100 : undefined,
          arrow: value('EndArrow') !== '0'
        })
      )
    }
  }
  return checked(nodes, edges)
}
export async function importFile(file: File): Promise<Partial<Page>> {
  if (file.size > 8 * 1024 * 1024) throw Error('Maximum 8 MiB')
  const name = file.name,
    title = name.replace(/\.[^.]+$/, '')
  if (/\.vsdx$/i.test(name)) return { ...readVsdx(new Uint8Array(await file.arrayBuffer())), title }
  const s = await file.text()
  if (/\.(drawio|xml)$/i.test(name)) return { ...readDrawio(s), title }
  if (/\.(mmd|mermaid)$/i.test(name)) return { mode: 'mermaid', source: s, title }
  const data = JSON.parse(s)
  return page({ ...portable(page({ ...data, id: 'import', ...drawing(data) })), id: 'import', title: data.title || title })
}
