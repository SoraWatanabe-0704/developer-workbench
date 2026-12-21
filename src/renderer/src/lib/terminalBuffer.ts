/** 终端最近输出缓冲（仅内存）：用于「授权当前上下文」把终端输出发给 AI */
const buffers = new Map<string, string>()
const MAX_CHARS = 16000

function stripAnsi(input: string): string {
  return input
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '')
}

export function appendTerminalOutput(termId: string, data: string): void {
  const clean = stripAnsi(data)
  if (!clean) return
  const next = (buffers.get(termId) ?? '') + clean
  buffers.set(termId, next.length > MAX_CHARS ? next.slice(-MAX_CHARS) : next)
}

export function getTerminalOutput(termId: string): string {
  return buffers.get(termId) ?? ''
}

export function clearTerminalOutput(termId: string): void {
  buffers.delete(termId)
}
