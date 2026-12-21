import { randomUUID } from 'crypto'
import type { FavoriteModule, QueryFavorite, QueryFavoriteInput } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'

/** 通用收藏（SQL / ES 查询 / Shell 命令片段 / Redis 命令片段） */
export class FavoritesService {
  constructor(private db: LocalDatabase) {}

  list(module: FavoriteModule, connectionId?: string | null): QueryFavorite[] {
    const rows = connectionId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM favorites WHERE module = ? AND (connection_id = ? OR connection_id IS NULL) ORDER BY updated_at DESC', module, connectionId)
      : this.db.all<Record<string, unknown>>('SELECT * FROM favorites WHERE module = ? ORDER BY updated_at DESC', module)
    return rows.map((r) => this.rowToFavorite(r))
  }

  private rowToFavorite(r: Record<string, unknown>): QueryFavorite {
    return {
      id: String(r.id),
      module: String(r.module) as FavoriteModule,
      connectionId: (r.connection_id as string) ?? null,
      name: String(r.name),
      content: String(r.content),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  save(input: QueryFavoriteInput): QueryFavorite {
    const now = Date.now()
    const name = input.name.trim()
    if (!name) throw new Error('收藏名称不能为空')
    if (!input.content?.trim()) throw new Error('收藏内容不能为空')
    if (input.id) {
      const existing = this.db.get<Record<string, unknown>>('SELECT * FROM favorites WHERE id = ?', input.id)
      if (!existing) throw new Error('收藏不存在')
      this.db.run('UPDATE favorites SET name = ?, content = ?, connection_id = ?, updated_at = ? WHERE id = ?', name, input.content, input.connectionId ?? null, now, input.id)
      return this.rowToFavorite({ ...existing, name, content: input.content, connection_id: input.connectionId ?? null, updated_at: now })
    }
    const row: QueryFavorite = {
      id: randomUUID(),
      module: input.module,
      connectionId: input.connectionId ?? null,
      name,
      content: input.content,
      createdAt: now,
      updatedAt: now
    }
    this.db.run(
      'INSERT INTO favorites (id, module, connection_id, name, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      row.id,
      row.module,
      row.connectionId,
      row.name,
      row.content,
      row.createdAt,
      row.updatedAt
    )
    return row
  }

  remove(id: string): boolean {
    this.db.run('DELETE FROM favorites WHERE id = ?', id)
    return true
  }
}
