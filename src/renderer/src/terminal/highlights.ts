import { RE2JS } from 're2js'
import { fileKind, palette, type TerminalProfile } from '@shared/terminal'

type Span = { start: number; end: number; color: string; force?: boolean }
export const commandTokens = (text: string) =>
  Array.from(text.matchAll(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+/g), (m) => ({
    text: m[0],
    index: m.index!,
    kind: m.index === 0 ? 'command' : /^['"]/.test(m[0]) ? 'literal' : m[0].startsWith('-') ? 'flag' : m[0].includes('$') ? 'variable' : 'arg'
  }))
const logPattern =
  /\b(?:FATAL|ERROR|WARN(?:ING)?|INFO|DEBUG|TRACE|Exception|Caused by|[A-Za-z]+Exception|trace[._-]?id[=: ]+[\w-]+|(?:\d{1,3}\.){3}\d{1,3}|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?|(?:HTTP\/[\d.]+\s+|status[=: ]+)[245]\d{2})\b/gi
function logColor(token: string, c: ReturnType<typeof palette>) {
  if (/fatal|error|exception|caused|5\d\d$/i.test(token)) return c.theme.red
  if (/warn|4\d\d$/i.test(token)) return c.theme.yellow
  if (/info|2\d\d$/i.test(token)) return c.theme.green
  if (/debug/i.test(token)) return c.theme.magenta
  if (/trace[._-]?id/i.test(token)) return c.theme.cyan
  return token.includes('.') && !token.includes(':') ? c.theme.blue : c.muted
}
export function compileRules(p: TerminalProfile) {
  return p.rules.slice(0, 12).flatMap((r) => {
    if (!r.pattern || !/^#[\da-f]{6}$/i.test(r.color)) return []
    try {
      return [{ re: RE2JS.compile(r.pattern, RE2JS.CASE_INSENSITIVE), color: r.color }]
    } catch {
      return []
    }
  })
}
export function highlights(
  text: string,
  p: TerminalProfile,
  colors: ReturnType<typeof palette>,
  rules: ReturnType<typeof compileRules>,
  start?: number
) {
  const spans: Span[] = []
  if (start !== undefined) {
    for (const t of commandTokens(text.slice(start))) {
      const { green, blue, yellow, magenta } = colors.theme
      const color = { command: green, flag: blue, literal: yellow, variable: magenta, arg: '' }[t.kind]
      if (color) spans.push({ start: start + t.index, end: start + t.index + t.text.length, color })
    }
    return spans
  }
  const listing = p.paths && parseListing(text)
  if (listing) {
    const { start, end, kind } = listing
    if (kind !== 'file' || p.colors.file) spans.push({ start, end, color: colors.files[kind], force: !!p.colors[kind] || kind === 'restricted' })
  } else if (p.logs) {
    for (const m of text.matchAll(logPattern)) spans.push({ start: m.index!, end: m.index! + m[0].length, color: logColor(m[0], colors) })
  }
  if (p.logs)
    for (const { re, color } of rules) {
      const match = re.matcher(text)
      while (spans.length < 48 && match.find()) {
        if (match.end() === match.start()) break
        spans.push({ start: match.start(), end: match.end(), color })
      }
    }
  return spans.slice(0, 48)
}
// xterm positions use cells, while regex offsets use UTF-16 code units.
export function mapCells(line: { length: number; getCell(i: number): { getWidth(): number; getChars(): string } | undefined }) {
  const cells: number[] = []
  let text = ''
  for (let i = 0; i < line.length; i++) {
    const cell = line.getCell(i)
    if (!cell || !cell.getWidth()) continue
    const s = cell.getChars() || ' '
    for (let k = 0; k < s.length; k++) cells.push(i)
    text += s
  }
  cells.push(line.length)
  return { cells, text: text.trimEnd() }
}
export function parseListing(text: string) {
  const perm = text.match(
    /^([dlcbps-][rwxstST-]{9})[+@.]?\s+\d+\s+\S+\s+\S+\s+[\d.,A-Za-z]+\s+.+?\s+(?:\d{1,2}:\d{2}(?::\d{2})?|\d{4})\s+(.+?)(?: -> .*)?$/
  )
  if (!perm) return
  const name = perm[2]
  const start = text.lastIndexOf(name, text.indexOf(' -> ') >= 0 ? text.indexOf(' -> ') : text.length)
  if (start >= 0) return { start, end: start + name.length, name, kind: fileKind(name, perm[1]) }
}
