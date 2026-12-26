import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { initialLibrary, mask, type Library, type Project } from '@shared/studio'
import type { Connection, WorkspaceTab } from '@shared/types'
import { api, errMsg } from '../lib/utils'
import { useApp } from '../store/appStore'
import { tr } from '../lib/dbText'
import { openDiagram } from '../diagram/open'
import { destinations, pages, rootLabel, rootOf } from './navigation'
export { pages } from './navigation'
export const groupTitle = (page: string) => tr(...rootLabel(page))
export const title = (key: string) => tr(...(pages[key] || pages.tools))
export const run = api.studio.run
export function error(e: unknown) {
  useApp.getState().toast('error', mask(errMsg(e)))
}
interface State {
  transfers: import('@shared/types').TransferProgress[]
  library: Library
  revision: number
  current: string
  env: string
  split: string
  vertical: boolean
  max: boolean
  drafts: Record<string, { page: string; text: string; right?: string }>
  ready: boolean
}
export const useStudio = create<State>(() => ({
  transfers: [],
  library: initialLibrary,
  revision: 0,
  current: sessionStorage.getItem('project') || '',
  env: sessionStorage.getItem('scope') || '',
  split: '',
  vertical: false,
  max: false,
  drafts: {},
  ready: false
}))
export const project = () => useStudio.getState().library.projects.find((p) => p.id === useStudio.getState().current)
let queue = Promise.resolve()
export async function load() {
  const data = await run<{ revision: number; library: Library }>({ type: 'load' })
  if (data.revision >= useStudio.getState().revision) useStudio.setState({ ...data, ready: true })
  setScopeDefaults()
}
export function save(change: (lib: Library) => Partial<Library>) {
  const result = queue.then(async () => {
    const { library, revision, ready } = useStudio.getState()
    if (!ready) throw Error('个人库尚未加载')
    const value = { ...library, ...change(library) }
    const rev = await run<number>({ type: 'save', library: value, revision })
    useStudio.setState({ library: value, revision: rev })
    setScopeDefaults()
  })
  queue = result.catch((e) => {
    error(e)
    void load().catch(error)
  })
  return result
}
export function changeView(tab: WorkspaceTab, page: string) {
  if (tab.params.path === page || rootOf(tab.params.path || 'tools') !== rootOf(page)) return
  useApp
    .getState()
    .updateTab(tab.id, {
      ...(tab.title === title(tab.params.path || 'tools') ? { title: title(page) } : {}),
      params: { ...tab.params, path: page }
    })
}

export function useDraft(tab: WorkspaceTab) {
  const draft = useStudio((s) => s.drafts[tab.id])
  return draft?.page === tab.params.path ? draft : undefined
}

// Rail entries resume the previous view. Explicit links select the requested mode.
// Do not reuse a seeded editor for an unrelated tool invocation.
export function studio(key = 'tools', text?: string, path?: string, options?: { resume?: boolean; right?: string; fresh?: boolean }) {
  const st = useApp.getState()
  if (key === 'diagram') return openDiagram()
  if (destinations[key]) {
    st.setSettingsPath(destinations[key])
    st.setActiveModule('settings')
    return
  }
  if (text === undefined && !options?.fresh) {
    const drafts = useStudio.getState().drafts
    const candidates = st.tabs.filter(
      (t) =>
        t.type === 'studio' &&
        !drafts[t.id] &&
        (path !== undefined
          ? t.params.path === key && t.params.title === path
          : rootOf(t.params.path || 'tools') === rootOf(key) && (!t.params.title || rootOf(key) === 'tools'))
    )
    const existing = candidates.find((t) => t.id === st.activeTabId) ?? candidates.find((t) => t.params.path === key) ?? candidates[0]
    if (existing) {
      if (!options?.resume) changeView(existing, key)
      st.setActiveTab(existing.id)
      return existing.id
    }
  }
  const id = st.openTab({
    type: 'studio',
    title: text !== undefined || path !== undefined ? title(key) : groupTitle(key),
    params: { path: key, title: path }
  })
  if (text !== undefined) useStudio.setState((s) => ({ drafts: { ...s.drafts, [id]: { page: key, text, right: options?.right } } }))
  return id
}
export function reopen() {
  const [t, ...rest] = useApp.getState().closed
  if (t) {
    useApp.setState({ closed: rest })
    useApp.getState().openTab(t)
  }
}
export function inspect(text?: string) {
  const el = document.activeElement
  const selected =
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'password')
      ? el.value.slice(el.selectionStart || 0, el.selectionEnd || 0)
      : ''
  studio('tools', text ?? (selected || window.getSelection()?.toString() || ''), 'JSON')
}
export function matches(c: Connection, p: Project | undefined, env: string) {
  return (!p || p.connections.includes(c.id)) && (!env || c.environmentId === env)
}
export function useScope() {
  const p = useStudio((s) => s.library.projects.find((p) => p.id === s.current))
  const env = useStudio((s) => s.env)
  const connections = useApp((s) => s.connections)
  return { p, env, connections: useMemo(() => connections.filter((c) => matches(c, p, env)), [connections, p, env]) }
}
const last = new Map<string, string>()
export async function switchScope(id: string, env: string) {
  const st = useApp.getState(),
    s = useStudio.getState()
  const p = s.library.projects.find((x) => x.id === id)
  if (st.activeTabId && st.activeModule !== 'studio') last.set(s.current + '|' + s.env, st.activeTabId)
  sessionStorage.setItem('project', id)
  sessionStorage.setItem('scope', env)
  useStudio.setState({ current: id, env, split: '' })
  if (p?.layout) st.updateLayout(p.layout)
  const tab = st.tabs.find((t) => t.id === last.get(id + '|' + env))
  if (tab) st.setActiveTab(tab.id)
  setScopeDefaults()
}
function setScopeDefaults() {
  const { current, env } = useStudio.getState()
  const p = project()
  useApp.setState({ scope: { current, env, api: p?.apiEnvs?.[env] || undefined } })
}
export function aiDraft(text: string) {
  const st = useApp.getState()
  st.updateLayout({ aiPanelOpen: true })
  const content = [project()?.context, text].filter(Boolean).join('\n')
  window.setTimeout(() => window.dispatchEvent(new CustomEvent('studio-ai', { detail: mask(content).slice(0, 24000) })), 100)
}
export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.download = name
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
export function pretty(data: unknown) {
  return typeof data === 'string' ? data : JSON.stringify(data, null, 2)
}
export function splitTab(t: WorkspaceTab, vertical: boolean) {
  useStudio.setState({ split: t.id, vertical, max: false })
}
// Editor drafts stay in memory until the tab closes. Never write tool input to session storage.
export const ViewContext = createContext({ tabId: '', page: '' })
const fields = new Map<string, Map<string, unknown>>()
export function useField<T>(name: string, initial: T | (() => T), remember = true) {
  const { tabId: id, page } = useContext(ViewContext)
  const key = page + ':' + name
  const pair = useState<T>(() =>
    remember && fields.get(id)?.has(key) ? (fields.get(id)!.get(key) as T) : initial instanceof Function ? initial() : initial
  )
  const value = pair[0]
  useEffect(() => {
    if (!remember || !id) return
    if (!fields.has(id)) fields.set(id, new Map())
    fields.get(id)!.set(key, value)
  }, [id, key, value, remember])
  return pair
}
useApp.subscribe((state, prev) => {
  if (prev.tabs === state.tabs) return
  for (const id of fields.keys()) if (!state.tabs.some((t) => t.id === id)) fields.delete(id)
})
export const known = new Map<string, { title: string; tab: Pick<WorkspaceTab, 'title' | 'type' | 'params'> }>()
export function indexResources(prefix: string, tab: Pick<WorkspaceTab, 'title' | 'type' | 'params'>, names: string[]) {
  for (const name of names.slice(0, 500)) {
    known.set(prefix + tab.params.connectionId + tab.title + name, { title: name, tab })
    if (known.size > 3000) known.delete(known.keys().next().value!)
  }
}
