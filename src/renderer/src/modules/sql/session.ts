import { saveDraft } from './drafts'
import type { editor as MonacoEditor } from 'monaco-editor'
import type { QueryResult, SqlStatementAnalysis, WorkspaceTab } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api } from '../../lib/utils'

export interface SqlTabState {
  transactionId?:string
  view?:MonacoEditor.ICodeEditorViewState|null
  errorOffset?:number
  previous?:QueryResult
  sql: string
  database?: string
  aiGenerated: boolean
  running: boolean
  queryId?: string
  results: QueryResult[]
  analysis: SqlStatementAnalysis[]
  activeIdx: number
  pinnedResultIdxs: number[]
  message: { kind: 'ok' | 'error' | 'warn'; text: string } | null
  durationMs?: number
  showHistory: boolean
  showFavorites: boolean
}

// The editor unmounts on tab switches. Notify the current subscriber, even for an older execution.
export class SqlTabSession {
  private listeners = new Set<() => void>()
  private revision = 0
  constructor(readonly state: SqlTabState) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.revision
  patch = (changes: Partial<SqlTabState>): void => {
    Object.assign(this.state, changes)
    this.revision++
    for (const listener of this.listeners) listener()
  }
}

const tabCache = new Map<string, SqlTabSession>()
const unsubscribe = useApp.subscribe(({ tabs }, previous) => {
  if (tabs === previous.tabs || tabs.length > previous.tabs.length) return
  const open = new Set(tabs.map((t) => t.id))
  for (const id of tabCache.keys())
    if (!open.has(id)) {
      const state = tabCache.get(id)?.state
      if (state?.transactionId) void api.db.finish(state.transactionId, false).catch(() => {})
      const tab = previous.tabs.find((t) => t.id === id)
      if (tab && state?.sql) saveDraft(tab, state.sql, state.aiGenerated, true)
      tabCache.delete(id)
    }
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

export function getSession(tab: WorkspaceTab): SqlTabSession {
  let session = tabCache.get(tab.id)
  if (!session) {
    session = new SqlTabSession({
      sql: tab.params.sql ?? '',
      database: tab.params.database,
      aiGenerated: !!tab.params.aiGenerated,
      running: false,
      results: [],
      analysis: [],
      activeIdx: 0,
      pinnedResultIdxs: [],
      message: null,
      showHistory: false,
      showFavorites: false
    })
    tabCache.set(tab.id, session)
  }
  return session
}

export function isSessionOpen(id: string, session: SqlTabSession): boolean {
  return tabCache.get(id) === session
}
