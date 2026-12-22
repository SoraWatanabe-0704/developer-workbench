export function gridWindow(length: number, scrollTop: number, height: number, rowHeight: number) {
  if (length <= 100) return { start: 0, end: length }
  const size = Math.ceil(height / rowHeight) + 20
  const start = Math.max(0, Math.min(length - size, Math.floor(scrollTop / rowHeight) - 10))
  return { start, end: Math.min(start + size, length) }
}
