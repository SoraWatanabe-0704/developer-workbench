import type { SemanticModel } from '@shared/types'
import { api } from './utils'

// Share lookups across completion and hover. The main process broadcasts after a committed revision.
const cache = new Map<string, { expires: number; value: Promise<SemanticModel> }>()
const off = api.db.onSemanticChange(() => cache.clear())
if (import.meta.hot) import.meta.hot.dispose(off)

export function lookup(id: string, database?: string) {
  if (!id) return Promise.resolve(undefined)
  const key = JSON.stringify([id, database ?? ''])
  const current = cache.get(key)
  if (current && current.expires > Date.now()) return current.value.catch(() => undefined)
  const value = api.db.semanticGet(id, database)
  cache.set(key, { value, expires: Date.now() + 30000 })
  if (cache.size > 12) cache.delete(cache.keys().next().value!)
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key)
  })
  return value.catch(() => undefined)
}
