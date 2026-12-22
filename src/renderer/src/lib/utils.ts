import { uiText } from './i18n'
import type { AiProvider, ApiAuth, Connection, ConnectionKind, LayoutState } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'

/** preload 暴露的桥接对象（window.api） */
export const api = window.api

export function cn(...args: (string | false | null | undefined)[]): string {
  return args.filter(Boolean).join(' ')
}

export function errMsg(e: unknown): string {
  if (!e) return uiText('Common.UnknownError')
  if (typeof e === 'string') return e
  if (e instanceof Error) return e.message || String(e)
  return String(e)
}

export function uid(prefix = ''): string {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || isNaN(n)) return '-'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '-'
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(2)} s`
  return `${(ms / 60000).toFixed(1)} min`
}

export function fmtTime(ts: number | null | undefined): string {
  if (!ts) return '-'
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function fmtTimeShort(ts: number): string {
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 15000) return uiText('Common.JustNow')
  if (diff < 60000) return uiText('Time.Seconds', Math.floor(diff / 1000))
  if (diff < 3600000) return uiText('Time.Minutes', Math.floor(diff / 60000))
  if (diff < 86400000) return uiText('Time.Hours', Math.floor(diff / 3600000))
  return uiText('Time.Days', Math.floor(diff / 86400000))
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (e) {
    return { ok: false, error: errMsg(e) }
  }
}

export function prettyJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}

export function downloadText(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      return true
    } catch {
      return false
    }
  }
}

export const KIND_COLORS: Record<ConnectionKind, string> = {
  mysql: '#0e7490',
  postgres: '#336791',
  oracle: '#c74634',
  sqlserver: '#a91d22',
  sqlite: '#0f766e',
  ssh: '#4f46e5',
  redis: '#dc2626',
  kafka: '#6366f1',
  elasticsearch: '#d97706'
}

export const KIND_SHORT: Record<ConnectionKind, string> = {
  mysql: 'My',
  postgres: 'PG',
  oracle: 'Or',
  sqlserver: 'MS',
  sqlite: 'SL',
  ssh: 'SSH',
  redis: 'R',
  kafka: 'K',
  elasticsearch: 'ES'
}

export function connectionSubtitle(c: Connection): string {
  const cfg = c.config
  switch (c.kind) {
    case 'sqlite':
      return cfg.filePath || uiText('Common.NoFile')
    case 'ssh':
      return `${cfg.username || 'root'}@${cfg.host || '?'}:${cfg.port || 22}`
    case 'kafka':
      return cfg.kafkaBrokers || ''
    case 'elasticsearch':
      return `${cfg.esScheme || 'http'}://${cfg.host || 'localhost'}:${cfg.port || 9200}`
    case 'redis':
      return `${cfg.host || 'localhost'}:${cfg.port || 6379}${cfg.db ? '/' + cfg.db : ''}`
    default:
      return `${cfg.username ? cfg.username + '@' : ''}${cfg.host || 'localhost'}:${cfg.port || ''}${cfg.database ? '/' + cfg.database : ''}`
  }
}

export function emptyAuth(): ApiAuth {
  return { type: 'inherit' }
}

export function defaultLayout(): LayoutState {
  return { ...DEFAULT_SETTINGS.layout }
}

export function providerSubtitle(p: AiProvider): string {
  return `${p.model} · ${p.type === 'ollama' ? 'Ollama' : p.type === 'openai' ? uiText('Common.Compatible') : uiText('Common.Custom')}`
}

/** 系统提示音级别的轻提示（不依赖第三方库） */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export function matchShortcut(e: KeyboardEvent | React.KeyboardEvent, combo: string): boolean {
  const parts = combo.toLowerCase().split('+')
  const key = parts[parts.length - 1]
  const needMod = parts.includes('mod')
  const needShift = parts.includes('shift')
  const needAlt = parts.includes('alt')
  const mod = e.metaKey || e.ctrlKey
  const k = e.key.toLowerCase()
  if (needMod !== mod) return false
  if (needAlt !== (e.altKey || false)) return false
  const mainKey = parts.slice(0, -1).filter((p) => p !== 'mod' && p !== 'shift' && p !== 'alt')
  if (mainKey.length > 0) return false
  if (needShift) {
    if (['enter', 'tab'].includes(key)) return e.shiftKey === needShift && k === key
    // 符号类按键（如 ','）shift 后可能变成 '<'，只要求 key 匹配
    if (key.length === 1 && !/[a-z0-9]/.test(key)) return k === key
    return e.shiftKey === needShift && k === key
  }
  if (['enter', 'escape', 'tab', 'backspace', 'delete'].includes(key)) return k === key && !e.shiftKey
  return k === key && !e.shiftKey
}

export function shortcutLabel(combo: string): string {
  const isMac = navigator.platform.toLowerCase().includes('mac')
  return combo
    .split('+')
    .map((p) => {
      const l = p.toLowerCase()
      if (l === 'mod') return isMac ? '⌘' : 'Ctrl'
      if (l === 'shift') return isMac ? '⇧' : 'Shift'
      if (l === 'alt') return isMac ? '⌥' : 'Alt'
      if (l === 'enter') return '↵'
      return p.length === 1 ? p.toUpperCase() : p
    })
    .join(isMac ? '' : '+')
}