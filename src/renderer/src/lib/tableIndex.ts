import { api } from './utils'
import { useApp } from '../store/appStore'

interface TableGroup {
  connectionId: string
  version: number
  database?: string
  objects: Awaited<ReturnType<typeof api.db.listObjects>>
  tables: string[]
  expires: number
}

// Only index metadata already requested by the user or explicitly selected in the palette.
const cache = new Map<string, TableGroup>()
const pending = new Map<string, ReturnType<typeof api.db.listObjects>>()

export function clearObjectCache() {
  cache.clear()
  pending.clear()
}

export function indexedTables() {
  const versions = new Map(useApp.getState().connections.map((c) => [c.id, c.updatedAt]))
  for (const [key, group] of cache) {
    if (group.expires <= Date.now() || versions.get(group.connectionId) !== group.version) cache.delete(key)
  }
  return [...cache.values()]
}

export function loadObjects(connectionId: string, database?: string, schema?: string, refresh = false) {
  const version = useApp.getState().connections.find((c) => c.id === connectionId)?.updatedAt
  const key = JSON.stringify([connectionId, version, database, schema])
  const saved = cache.get(key)
  if (!refresh && saved && saved.expires > Date.now()) return Promise.resolve(saved.objects)
  const existing = pending.get(key)
  if (existing) return existing
  const request = api.db
    .listObjects(connectionId, database, schema)
    .then((objects) => {
      if (pending.get(key) === request && version !== undefined && (!schema || ['dbo', 'public'].includes(schema))) {
        cache.delete(key)
        cache.set(key, { connectionId, database, version, objects, tables: objects.tables, expires: Date.now() + 300000 })
        if (cache.size > 32) cache.delete(cache.keys().next().value!)
      }
      return objects
    })
    .finally(() => {
      if (pending.get(key) === request) pending.delete(key)
    })
  pending.set(key, request)
  return request
}
