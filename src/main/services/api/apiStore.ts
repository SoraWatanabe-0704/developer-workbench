import { randomUUID } from 'crypto'
import type { ApiAuth, ApiCollection, ApiFolderData, ApiItem, ApiRequestConfig, ApiVarEnvironment, KeyValueItem } from '../../../shared/types'
import type { LocalDatabase } from '../../infrastructure/database'

export function defaultAuth(): ApiAuth {
  return { type: 'inherit' }
}

export function defaultRequestConfig(): ApiRequestConfig {
  return {
    method: 'GET',
    url: '',
    params: [],
    headers: [],
    auth: { type: 'inherit' },
    body: { type: 'none' },
    scripts: {},
    timeoutMs: 30000,
    followRedirects: true
  }
}

export class ApiStore {
  constructor(private db: LocalDatabase) {}

  // ------------------------------ Collections ------------------------------

  private rowToCollection(r: Record<string, unknown>): ApiCollection {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      variables: safeParse(r.variables, []),
      auth: safeParse(r.auth, { type: 'none' }),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  listCollections(): ApiCollection[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM api_collections ORDER BY updated_at DESC').map((r) => this.rowToCollection(r))
  }

  getCollection(id: string): ApiCollection | undefined {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM api_collections WHERE id = ?', id)
    return r ? this.rowToCollection(r) : undefined
  }

  createCollection(input: { name: string; description?: string; variables?: KeyValueItem[]; auth?: ApiAuth }): ApiCollection {
    const now = Date.now()
    const id = randomUUID()
    if (!input.name?.trim()) throw new Error('集合名称不能为空')
    this.db.run(
      'INSERT INTO api_collections (id, name, description, variables, auth, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      input.name.trim(),
      input.description ?? '',
      JSON.stringify(input.variables ?? []),
      JSON.stringify(input.auth ?? { type: 'none' }),
      now,
      now
    )
    return this.getCollection(id)!
  }

  updateCollection(id: string, patch: Partial<Pick<ApiCollection, 'name' | 'description' | 'variables' | 'auth'>>): ApiCollection {
    const cur = this.getCollection(id)
    if (!cur) throw new Error('集合不存在')
    const next = { ...cur, ...patch }
    this.db.run(
      'UPDATE api_collections SET name = ?, description = ?, variables = ?, auth = ?, updated_at = ? WHERE id = ?',
      next.name,
      next.description,
      JSON.stringify(next.variables),
      JSON.stringify(next.auth),
      Date.now(),
      id
    )
    return this.getCollection(id)!
  }

  deleteCollection(id: string): void {
    this.db.run('DELETE FROM api_items WHERE collection_id = ?', id)
    this.db.run('DELETE FROM api_collections WHERE id = ?', id)
  }

  // --------------------------------- Items ---------------------------------

  private rowToItem(r: Record<string, unknown>): ApiItem {
    return {
      id: String(r.id),
      collectionId: String(r.collection_id),
      parentId: (r.parent_id as string) ?? null,
      type: r.type as ApiItem['type'],
      name: String(r.name),
      sortOrder: Number(r.sort_order),
      data: safeParse<ApiRequestConfig | ApiFolderData>(r.data, defaultRequestConfig()),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  listItems(collectionId?: string): ApiItem[] {
    const rows = collectionId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM api_items WHERE collection_id = ? ORDER BY sort_order ASC, created_at ASC', collectionId)
      : this.db.all<Record<string, unknown>>('SELECT * FROM api_items ORDER BY sort_order ASC, created_at ASC')
    return rows.map((r) => this.rowToItem(r))
  }

  getItem(id: string): ApiItem | undefined {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM api_items WHERE id = ?', id)
    return r ? this.rowToItem(r) : undefined
  }

  createItem(input: { collectionId: string; parentId?: string | null; type: 'folder' | 'request'; name: string; data?: ApiRequestConfig | ApiFolderData; sortOrder?: number }): ApiItem {
    const now = Date.now()
    const id = randomUUID()
    const maxRow = this.db.get<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM api_items WHERE collection_id = ? AND parent_id IS ?', input.collectionId, input.parentId ?? null)
    const sortOrder = input.sortOrder ?? (maxRow?.m ?? 0) + 1
    const data = input.data ?? (input.type === 'folder' ? {} : defaultRequestConfig())
    this.db.run(
      'INSERT INTO api_items (id, collection_id, parent_id, type, name, sort_order, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      input.collectionId,
      input.parentId ?? null,
      input.type,
      input.name.trim() || (input.type === 'folder' ? 'New Folder' : 'New Request'),
      sortOrder,
      JSON.stringify(data),
      now,
      now
    )
    return this.getItem(id)!
  }

  updateItem(id: string, patch: Partial<Pick<ApiItem, 'name' | 'data' | 'parentId' | 'sortOrder' | 'collectionId'>>): ApiItem {
    const cur = this.getItem(id)
    if (!cur) throw new Error('请求不存在')
    const next = { ...cur, ...patch }
    this.db.run(
      'UPDATE api_items SET collection_id = ?, parent_id = ?, name = ?, sort_order = ?, data = ?, updated_at = ? WHERE id = ?',
      next.collectionId,
      next.parentId ?? null,
      next.name,
      next.sortOrder,
      JSON.stringify(next.data),
      Date.now(),
      id
    )
    return this.getItem(id)!
  }

  deleteItem(id: string): void {
    const children = this.db.all<Record<string, unknown>>('SELECT id FROM api_items WHERE parent_id = ?', id)
    for (const c of children) this.deleteItem(String(c.id))
    this.db.run('DELETE FROM api_items WHERE id = ?', id)
  }

  duplicateItem(id: string, parentId?: string | null): ApiItem | undefined {
    const src = this.getItem(id)
    if (!src) return undefined
    const copy = this.createItem({
      collectionId: src.collectionId,
      parentId: parentId !== undefined ? parentId : src.parentId,
      type: src.type,
      name: `${src.name} (副本)`,
      data: JSON.parse(JSON.stringify(src.data))
    })
    if (src.type === 'folder') {
      const children = this.listItems(src.collectionId).filter((c) => c.parentId === src.id)
      for (const child of children) this.duplicateItem(child.id, copy.id)
    }
    return copy
  }

  moveItem(id: string, targetParentId: string | null, targetCollectionId?: string): ApiItem {
    const item = this.getItem(id)
    if (!item) throw new Error('请求不存在')
    // 防止移动到自己的子孙节点
    if (targetParentId) {
      let cur: ApiItem | undefined = this.getItem(targetParentId)
      while (cur) {
        if (cur.id === id) throw new Error('不能移动到自身或其子目录')
        cur = cur.parentId ? this.getItem(cur.parentId) : undefined
      }
    }
    const maxRow = this.db.get<{ m: number | null }>(
      'SELECT MAX(sort_order) AS m FROM api_items WHERE collection_id = ? AND parent_id IS ?',
      targetCollectionId ?? item.collectionId,
      targetParentId
    )
    const sortOrder = (maxRow?.m ?? 0) + 1
    if (targetCollectionId && targetCollectionId !== item.collectionId) {
      // 连同子孙一起迁移集合
      const kids = this.listItems(item.collectionId).filter((c) => c.parentId === id)
      for (const k of kids) this.moveItem(k.id, k.parentId, targetCollectionId)
      return this.updateItem(id, { parentId: targetParentId, collectionId: targetCollectionId, sortOrder })
    }
    return this.updateItem(id, { parentId: targetParentId, sortOrder })
  }

  // ---------------------------- API Environments ---------------------------

  private rowToApiEnv(r: Record<string, unknown>): ApiVarEnvironment {
    return {
      id: String(r.id),
      name: String(r.name),
      vars: safeParse(r.vars, []),
      isProduction: !!r.is_production,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  listApiEnvironments(): ApiVarEnvironment[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM api_environments ORDER BY created_at ASC').map((r) => this.rowToApiEnv(r))
  }

  getApiEnvironment(id: string): ApiVarEnvironment | undefined {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM api_environments WHERE id = ?', id)
    return r ? this.rowToApiEnv(r) : undefined
  }

  createApiEnvironment(input: { name: string; vars?: KeyValueItem[]; isProduction?: boolean }): ApiVarEnvironment {
    const now = Date.now()
    const id = randomUUID()
    if (!input.name?.trim()) throw new Error('环境名称不能为空')
    this.db.run(
      'INSERT INTO api_environments (id, name, vars, is_production, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      input.name.trim(),
      JSON.stringify(input.vars ?? []),
      input.isProduction ? 1 : 0,
      now,
      now
    )
    return this.getApiEnvironment(id)!
  }

  updateApiEnvironment(id: string, patch: Partial<Pick<ApiVarEnvironment, 'name' | 'vars' | 'isProduction'>>): ApiVarEnvironment {
    const cur = this.getApiEnvironment(id)
    if (!cur) throw new Error('API 环境不存在')
    const next = { ...cur, ...patch }
    this.db.run(
      'UPDATE api_environments SET name = ?, vars = ?, is_production = ?, updated_at = ? WHERE id = ?',
      next.name,
      JSON.stringify(next.vars),
      next.isProduction ? 1 : 0,
      Date.now(),
      id
    )
    return this.getApiEnvironment(id)!
  }

  deleteApiEnvironment(id: string): void {
    this.db.run('DELETE FROM api_environments WHERE id = ?', id)
  }
}

function safeParse<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback
  try {
    const v = JSON.parse(text)
    return (v ?? fallback) as T
  } catch {
    return fallback
  }
}