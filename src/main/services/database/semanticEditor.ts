import type { SemanticModel } from '../../../shared/types'
import { mergeStructure } from '../../../shared/semantic/model'
import type { DbAdapter } from './types'

// Backward-compatible bulk IPC. The editor reads individual tables on demand in large catalogs.
export async function loadSemanticEditor(
  adapter: Pick<DbAdapter, 'listObjects' | 'getTableStructure'>,
  stored: SemanticModel
): Promise<SemanticModel> {
  const objects = await adapter.listObjects(stored.database)
  const tables = new Map(stored.tables.map((t) => [t.name, t]))
  for (const name of [...new Set(objects.tables)].slice(0, 120)) {
    try {
      const structure = await adapter.getTableStructure(stored.database, name)
      tables.set(name, mergeStructure({ ...structure, table: name }, tables.get(name)))
    } catch {
      if (!tables.has(name)) tables.set(name, { name, columns: [], indexes: [] })
    }
  }
  return { ...stored, tables: [...tables.values()] }
}
