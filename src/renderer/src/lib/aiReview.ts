// Keep explanations and other examples while hiding code already shown in the diff.
export function notesForDraft(text: string, draft?: string) {
  if (!draft) return text
  const code = draft.trim()
  if (text.trim() === code) return ''
  return text.replace(/```[^\n`]*\r?\n([\s\S]*?)```/g, (block, body: string) => (body.trim() === code ? '' : block)).trim()
}

// An error may refer to a statement from a previous run. Only replace a known range.
export function sqlDraft(sql: string, source: string, replacement: string, selection?: { start: number; end: number }) {
  const target = source.trim()
  if (!target || !replacement.trim()) return null
  let start = sql.indexOf(target)
  let end = start + target.length
  if (selection && sql.slice(selection.start, selection.end).trim() === target) {
    start = selection.start
    end = selection.end
  } else if (start < 0 || sql.indexOf(target, end) !== -1) {
    return null
  }
  const original = sql.slice(start, end)
  const leading = original.length - original.trimStart().length
  const trailing = original.length - original.trimEnd().length
  return sql.slice(0, start + leading) + replacement + sql.slice(end - trailing)
}
