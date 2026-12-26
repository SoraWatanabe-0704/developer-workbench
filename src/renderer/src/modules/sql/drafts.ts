import { type WorkspaceTab } from '@shared/types'

export type Draft = {
  id: string
  connectionId?: string
  database?: string
  title: string
  sql: string
  time: number
  closed?: boolean
  aiGenerated?: boolean
}
export const read = <T,>(key: string, initial: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
  } catch {
    return initial
  }
}
export const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export const draftKey = 'db.drafts'
export function saveDraft(tab: WorkspaceTab, sql: string, aiGenerated: boolean, closed = false) {
  if (sql.length > 500000) return
  const list = read<Draft[]>(draftKey, []).filter((t) => t.id !== tab.id)
  if (sql.trim())
    list.unshift({
      id: tab.id,
      connectionId: tab.params.connectionId,
      database: tab.params.database,
      title: tab.title,
      sql,
      time: Date.now(),
      closed,
      aiGenerated
    })
  store(draftKey, list.slice(0, 25))
}
