import type { SemanticModel } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'

/** 语义层（数据字典）持久化：按连接 + 数据库存储用户维护的表/列/关系/术语 */
export class SemanticLayerService {
  constructor(private db: LocalDatabase) {}

  get(connectionId: string, database = ''): SemanticModel {
    const dbName = database || ''
    const row = this.db.get<{ model: string; updated_at: number }>(
      'SELECT model, updated_at FROM semantic_models WHERE connection_id = ? AND database_name = ?',
      connectionId,
      dbName
    )
    if (!row) return { connectionId, database: dbName || undefined, tables: [], relations: [], glossary: [] }
    try {
      const parsed = JSON.parse(row.model) as Partial<SemanticModel>
      return {
        connectionId,
        database: dbName || undefined,
        tables: Array.isArray(parsed.tables) ? parsed.tables : [],
        relations: Array.isArray(parsed.relations) ? parsed.relations : [],
        glossary: Array.isArray(parsed.glossary) ? parsed.glossary : [],
        updatedAt: row.updated_at
      }
    } catch {
      return { connectionId, database: dbName || undefined, tables: [], relations: [], glossary: [] }
    }
  }

  save(model: SemanticModel): SemanticModel {
    const now = Date.now()
    const dbName = model.database || ''
    const normalized: SemanticModel = {
      connectionId: model.connectionId,
      database: dbName || undefined,
      tables: (model.tables ?? []).map((t) => ({
        ...t,
        columns: t.columns ?? [],
        indexes: t.indexes ?? []
      })),
      relations: model.relations ?? [],
      glossary: model.glossary ?? [],
      updatedAt: now
    }
    this.db.run(
      `INSERT INTO semantic_models (connection_id, database_name, model, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(connection_id, database_name) DO UPDATE SET model = excluded.model, updated_at = excluded.updated_at`,
      model.connectionId,
      dbName,
      JSON.stringify({ tables: normalized.tables, relations: normalized.relations, glossary: normalized.glossary }),
      now
    )
    return normalized
  }

  remove(connectionId: string, database = ''): boolean {
    this.db.run('DELETE FROM semantic_models WHERE connection_id = ? AND database_name = ?', connectionId, database || '')
    return true
  }
}
