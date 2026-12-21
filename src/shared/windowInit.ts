import type { WindowInitPayload } from './types'

/**
 * 多窗口初始载荷的编解码（主进程窗口创建 → 渲染进程启动恢复）。
 * 纯函数、无 Electron / DOM 依赖，便于主进程、渲染进程与单元测试共用。
 */

/** 编码为可放入 URL query 的字符串；空载荷返回 undefined */
export function encodeWindowInit(init?: WindowInitPayload | null): string | undefined {
  if (!init) return undefined
  const tabs = Array.isArray(init.tabs) ? init.tabs.filter((t) => t && t.type && t.title) : []
  if (tabs.length === 0) return undefined
  const payload: WindowInitPayload = { tabs, activeIndex: clampIndex(init.activeIndex, tabs.length) }
  try {
    return encodeURIComponent(JSON.stringify(payload))
  } catch {
    return undefined
  }
}

/** 从 query 字符串解码；非法内容一律返回 null（不阻断窗口启动） */
export function decodeWindowInit(raw: string | null | undefined): WindowInitPayload | null {
  if (!raw) return null
  // 最多尝试 3 层解码（URLSearchParams 已解一层时首轮 JSON.parse 即可成功；双重编码时逐层解开）
  let candidate: string | null = raw
  for (let i = 0; i < 4 && candidate; i++) {
    try {
      const obj = JSON.parse(candidate) as WindowInitPayload
      if (obj && Array.isArray(obj.tabs)) {
        const tabs = obj.tabs.filter(
          (t) => t && typeof t.type === 'string' && typeof t.title === 'string' && (t.params === undefined || (typeof t.params === 'object' && t.params !== null))
        )
        if (tabs.length > 0) return { tabs, activeIndex: clampIndex(obj.activeIndex, tabs.length) }
      }
    } catch {
      /* 继续尝试下一层解码 */
    }
    const next = safeDecode(candidate)
    if (next === candidate) break
    candidate = next
  }
  return null
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s)
  } catch {
    return null
  }
}

function clampIndex(v: unknown, len: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0
  return Math.max(0, Math.min(len - 1, n))
}