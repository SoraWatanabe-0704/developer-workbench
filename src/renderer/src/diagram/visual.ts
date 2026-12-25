import purify from 'dompurify'
import type { Board } from './board'
import { portable, type Page } from '@shared/diagram'
import { drawio, vsdx } from './exchange'

// Untrusted Mermaid runs offline with an opaque origin, without access to preload APIs.
export async function renderSource(source: string, dark: boolean, signal: AbortSignal) {
  if (!source.trim() || source.length > 50000) throw Error('Mermaid: 1–50,000 characters')
  if (/^\s*---|%%\s*\{|javascript:|<\s*(?:img|script|iframe)|\bclick\s+/im.test(source))
    throw Error('Directives and interactive content are disabled')
  const code = (await import('mermaid/dist/mermaid.min.js?raw')).default
  if (signal.aborted) return ''
  return new Promise<string>((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.sandbox.add('allow-scripts')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;left:-10000px;width:1400px;height:900px;visibility:hidden'
    const timer = setTimeout(() => finish('Mermaid timeout'), 15000)
    function abort() {
      finish('cancelled')
    }
    function finish(error?: string, svg?: string) {
      clearTimeout(timer)
      frame.remove()
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', abort)
      if (error || !svg) reject(Error(String(error || 'No SVG')))
      else resolve(svg)
    }
    function receive(e: MessageEvent) {
      if (e.source !== frame.contentWindow) return
      if (e.data?.error) return finish(e.data.error)
      if (typeof e.data?.svg !== 'string') return
      const svg = purify.sanitize(e.data.svg, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject', 'image', 'a', 'animate', 'set', 'script'],
        FORBID_ATTR: ['href', 'xlink:href']
      })
      finish(undefined, svg)
    }
    window.addEventListener('message', receive)
    signal.addEventListener('abort', abort, { once: true })
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:"><body><script>${code.replace(/<\/script/gi, '<\\/script')}\n</script><script>
 window.onmessage=async e=>{try{
 mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,flowchart:{htmlLabels:false},theme:'${dark ? 'dark' : 'default'}',maxEdges:800});
 const {svg}=await mermaid.render('wbdiagram',e.data);
 parent.postMessage({svg},'*')
 }catch(ex){parent.postMessage({error:String(ex)},'*')}}
 </script>`
    frame.onload = () => frame.contentWindow?.postMessage(source, '*')
    document.body.appendChild(frame)
  })
}
function save(title: string, data: BlobPart, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }))
  const a = document.createElement('a')
  a.download = title.replace(/[\\/:*?"<>|]/g, '-')
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export async function exportDrawing(p: Page, b: Board | undefined, sourceSvg: string, format: string) {
  const name = p.title + '.' + format
  if (format === 'json') return save(name, JSON.stringify(portable(p), null, 2), 'application/json')
  if (format === 'mmd') return save(name, p.source, 'text/plain')
  if (!p.nodes.length && p.mode === 'canvas') throw Error('Empty canvas')
  if (format === 'drawio') return save(name, drawio(p), 'application/xml')
  if (format === 'vsdx') return save(name, vsdx(p).slice().buffer, 'application/vnd.ms-visio.drawing')
  const svg =
    p.mode === 'mermaid'
      ? sourceSvg
      : await b?.g.toSVGAsync({
          preserveDimensions: true,
          copyStyles: false,
          serializeImages: false,
          viewBox: b.g.getCellsBBox(b.g.getCells())?.inflate(40),
          beforeSerialize(root) {
            root.querySelectorAll('.x6-port,.x6-graph-svg-decorator,.x6-graph-svg-overlay,.x6-cell-tools').forEach((e) => e.remove())
            return root
          }
        })
  if (!svg) throw Error('Preview unavailable')
  if (format === 'svg') return save(name, svg, 'image/svg+xml')
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  const [, , w, h] = (root.getAttribute('viewBox') || '0 0 1200 800').split(/[\s,]+/).map(Number)
  if (!(w > 0 && h > 0)) throw Error('Empty image')
  const ratio = Math.min(2, 5000 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * ratio)
  canvas.height = Math.ceil(h * ratio)
  root.setAttribute('width', String(canvas.width))
  root.setAttribute('height', String(canvas.height))
  root.removeAttribute('style')
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root))
  await img.decode()
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  if (format === 'png') {
    const png = await new Promise<Blob | null>((r) => canvas.toBlob(r))
    if (!png) throw Error('PNG failed')
    return save(name, png, 'image/png')
  }
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'pt', orientation: w >= h ? 'landscape' : 'portrait', format: [canvas.width, canvas.height] })
  pdf.addImage(canvas, 'PNG', 0, 0, canvas.width, canvas.height)
  save(name, pdf.output('arraybuffer'), 'application/pdf')
}
