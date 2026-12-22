import { api } from './utils'
import { useApp } from '../store/appStore'

interface TableGroup {
  connectionId: string
  version: number
  database?: string
  tables: string[]
  expires: number
}

// Only index metadata already requested by the user or explicitly selected in the palette.
const cache = new Map<string, TableGroup>()
const pending = new Map<string, ReturnType<typeof api.db.listObjects>>()

export function indexedTables() {
  const versions = new Map(useApp.getState().connections.map(c => [c.id, c.updatedAt]))
  for (const [key, group] of cache) {
    if (group.expires <= Date.now() || versions.get(group.connectionId) !== group.version) cache.delete(key)
  }
  return [...cache.values()]
}

export function loadObjects(connectionId: string, database?: string) {
  const version = useApp.getState().connections.find(c => c.id === connectionId)?.updatedAt
  const key = JSON.stringify([connectionId, version, database])
  const existing = pending.get(key)
  if (existing) return existing
  const request = api.db.listObjects(connectionId, database).then(objects => {
    if (version !== undefined) {
      cache.delete(key)
      cache.set(key, { connectionId, database, version, tables: objects.tables, expires: Date.now() + 300000 })
      if (cache.size > 32) cache.delete(cache.keys().next().value!)
    }
    return objects
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}
