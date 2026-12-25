import type { Terminal, IMarker } from '@xterm/xterm'
import { palette, type TerminalProfile } from '@shared/terminal'
import { mapCells, compileRules, highlights } from './highlights'
export function decorate(term: Terminal, p: TerminalProfile, dark: boolean, prompt: () => { row: number; col: number } | undefined) {
  const cache = new Map<number, { key: string; markers: IMarker[] }>()
  const colors = palette(p, dark),
    rules = compileRules(p)
  let frame = 0
  function remove(n: number) {
    for (const m of cache.get(n)?.markers || []) m.dispose()
    cache.delete(n)
  }
  function paint() {
    frame = 0
    const b = term.buffer.active
    if (b.type !== 'normal') {
      for (const n of cache.keys()) remove(n)
      return
    }
    const from = b.viewportY,
      to = from + term.rows
    for (const n of cache.keys()) if (n < from || n >= to) remove(n)
    const editing = prompt()
    for (let n = from; n < to; n++) {
      const line = b.getLine(n)
      if (!line) continue
      const str = line.translateToString(true),
        pos = editing?.row === n ? editing.col : undefined
      const key = String(pos) + ':' + str
      const prev = cache.get(n)
      if (prev?.key === key && prev.markers.every((m) => m.line === n)) continue
      remove(n)
      const markers: IMarker[] = []
      cache.set(n, { key, markers })
      if (!str || str.length > 2048) continue
      const spans = highlights(str, p, colors, rules, pos === undefined ? undefined : line.translateToString(false, 0, pos).length)
      if (!spans.length) continue
      const { cells } = mapCells(line)
      for (const span of spans) {
        const x = cells[span.start],
          end = cells[span.end]
        if (x == null || !end || end <= x || !/^#[a-f0-9]{6}$/i.test(span.color)) continue
        let styled = false
        for (let i = x; i < end; i++)
          if (!line.getCell(i)?.isFgDefault()) {
            styled = true
            break
          }
        if (styled && !span.force) continue
        const marker = term.registerMarker(n - b.baseY - b.cursorY)
        if (marker) {
          markers.push(marker)
          term.registerDecoration({ marker, x, width: end - x, foregroundColor: span.color })
        }
      }
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint)
  }
  const listeners = [term.onWriteParsed(schedule), term.onScroll(schedule), term.onResize(schedule), term.buffer.onBufferChange(schedule)]
  schedule()
  return () => {
    cancelAnimationFrame(frame)
    listeners.forEach((x) => x.dispose())
    for (const n of cache.keys()) remove(n)
  }
}
