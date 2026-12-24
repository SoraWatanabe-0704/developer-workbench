export interface Project {
  id: string
  name: string
  connections: string[]
  collections: string[]
  variables: Record<string, string>
  context: string
  env?: string
  apiEnvs?: Record<string, string>
  layout?: Partial<import('./types').LayoutState>
}
export interface Clip {
  id: string
  project: string
  name: string
  kind: string
  body: string
  tags: string
  versions: string[]
  star?: boolean
}
export interface Library {
  projects: Project[]
  clips: Clip[]
  favorites: string[]
  recent: string[]
  limit: number
  routes: Record<string, string>
  mask: boolean
}
export const initialLibrary: Library = { projects: [], clips: [], favorites: [], recent: [], limit: 0, routes: {}, mask: true }
export interface Rule {
  method: string
  path: string
  status: number
  body: unknown
  delay?: number
  query?: Record<string, string>
  contains?: string
}
export interface LocalService {
  name: string
  cwd: string
  command: string
  args: string[]
  env: Record<string, string>
  deps: string[]
  port?: number
}
export interface Schedule {
  id: string
  cron: string
  kind: 'backup' | 'port' | 'update'
  port?: number
  paused?: boolean
  next?: number
  last?: string
}
export interface Job {
  id: string
  name: string
  time: number
  state: 'running' | 'done' | 'error' | 'stopped'
  detail: string
  stop?: boolean
}
export interface Snapshot {
  jobs: Job[]
  schedules: Schedule[]
  backups: string[]
  memory: number
  update: string
  feed: boolean
}
export type Action =
  | { type: 'load' | 'status' | 'backup' | 'update' | 'install' }
  | { type: 'save'; library: Library; revision: number }
  | { type: 'schedule'; schedule: Schedule }
  | { type: 'unschedule' | 'restore' | 'stop' | 'read'; id: string }
  | { type: 'mock' | 'proxy'; port: number; rules: Rule[]; url: string }
  | { type: 'service'; service: LocalService }
  | { type: 'dns' | 'git' | 'docker'; target: string; args?: string[]; ssh?: string }
  | { type: 'request'; url: string; method: 'GET' | 'POST' | 'PUT'; headers: Record<string, string>; body?: string }
export function mask(text: string) {
  return text
    .replace(/(Bearer|Basic)\s+[\w~+/=.-]+/gi, '$1 •••')
    .replace(
      /((?:pass(?:word|wd)?|token|authorization|secret|cookie|access[_-]?key|api[_-]?key)[\w-]*["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|[^\s,;&}]+)/gi,
      '$1"•••"'
    )
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1•••@')
}
export function expand(text: string, variables: Record<string, string> = {}) {
  return text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (s, k) =>
    k === 'uuid' ? crypto.randomUUID() : k === 'now' ? String(Date.now()) : Object.hasOwn(variables, k) ? String(variables[k]) : s
  )
}
export function httpUrl(url: string) {
  const base = new URL(url)
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw Error('需要 HTTP(S) 地址，请单独填写凭证')
  return base
}
