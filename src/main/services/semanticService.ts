import type { SemanticModel, SemanticRevision } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'

function normalize(connectionId: string, database: string, input: Partial<SemanticModel>, updatedAt?: number): SemanticModel {
  return {
    connectionId,
    database: database || undefined,
    updatedAt,
    tables: (input.tables ?? []).map((t) => ({ ...t, columns: t.columns ?? [], indexes: t.indexes ?? [] })),
    glossary: input.glossary ?? [],
    relations: input.relations ?? [],
    rules: input.rules ?? [],
    apiLinks: input.apiLinks ?? []
  }
}

export class SemanticLayerService {
  constructor(private db: LocalDatabase) {}

  get(connectionId: string, database = '', version?: number): SemanticModel {
    const row =
      version == null
        ? this.db.get<{ model: string; updated_at: number }>(
            'SELECT model, updated_at FROM semantic_models WHERE connection_id=? AND database_name=?',
            connectionId,
            database
          )
        : this.db.get<{ model: string; updated_at: number }>(
            'SELECT model, version AS updated_at FROM semantic_revisions WHERE connection_id=? AND database_name=? AND version=?',
            connectionId,
            database,
            version
          )
    if (!row && version != null) throw Error('Version unavailable')
    return normalize(connectionId, database, row ? JSON.parse(row.model) : {}, row?.updated_at)
  }

  history(id: string, database = ''): SemanticRevision[] {
    return this.db.all<SemanticRevision>(
      `
      SELECT version, json_array_length(model,'$.tables') AS tables,
        coalesce(json_array_length(model,'$.rules'),0) AS rules, json_array_length(model,'$.relations') AS relations
      FROM semantic_revisions WHERE connection_id=? AND database_name=? ORDER BY version DESC`,
      id,
      database
    )
  }

  save(model: SemanticModel): SemanticModel {
    const { connectionId: id, database: name = '' } = model
    if (!id) throw Error('Connection required')
    return this.db.db.transaction(() => {
      const current = this.get(id, name)
      if (current.updatedAt !== model.updatedAt) throw Error('语义定义已更新，请重新加载 / Definitions changed. Reload before saving.')
      const { updatedAt, ...previous } = current
      if (updatedAt && JSON.stringify(previous) === JSON.stringify(normalize(id, name, model))) return current
      const version = Math.max(Date.now(), (current.updatedAt ?? 0) + 1)
      const saved = normalize(id, name, model, version)
      const { tables, relations, glossary, rules, apiLinks } = saved
      const json = JSON.stringify({ tables, relations, glossary, rules, apiLinks })
      this.db.run(
        `INSERT OR IGNORE INTO semantic_revisions
          SELECT connection_id,database_name,updated_at,model FROM semantic_models WHERE connection_id=? AND database_name=?`,
        id,
        name
      )
      this.db.run(
        `INSERT INTO semantic_models (connection_id,database_name,model,updated_at) VALUES (?,?,?,?)
        ON CONFLICT(connection_id,database_name) DO UPDATE SET model=excluded.model, updated_at=excluded.updated_at`,
        id,
        name,
        json,
        version
      )
      this.db.run('INSERT INTO semantic_revisions VALUES (?,?,?,?)', id, name, version, json)
      this.db.run(
        `DELETE FROM semantic_revisions WHERE connection_id=? AND database_name=? AND version NOT IN
        (SELECT version FROM semantic_revisions WHERE connection_id=? AND database_name=? ORDER BY version DESC LIMIT 20)`,
        id,
        name,
        id,
        name
      )
      return saved
    })()
  }

  remove(connectionId: string, database?: string) {
    for (const table of ['semantic_models', 'semantic_revisions']) {
      if (database === undefined) this.db.run('DELETE FROM ' + table + ' WHERE connection_id=?', connectionId)
      else this.db.run('DELETE FROM ' + table + ' WHERE connection_id=? AND database_name=?', connectionId, database)
    }
  }
}
