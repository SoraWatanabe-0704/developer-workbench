import { describe, expect, it, vi } from 'vitest'
import { buildSchemaContext, SCHEMA_LIMIT } from '../src/main/services/database/schemaContext'
import { selectSchemaTables } from '../src/main/services/database/semanticSelection'
import { loadSemanticEditor } from '../src/main/services/database/semanticEditor'
import type { SemanticModel, SemanticRelation, SemanticTable, TableStructure } from '../src/shared/types'

function model(patch: Partial<SemanticModel> = {}): SemanticModel {
  return { connectionId: 'local', tables: [], relations: [], glossary: [], ...patch }
}

function table(name: string, patch: Partial<SemanticTable> = {}): SemanticTable {
  return { name, columns: [], indexes: [], ...patch }
}

function link(leftTable: string, rightTable: string): SemanticRelation {
  return { id: leftTable + rightTable, leftTable, rightTable, leftColumns: ['id'], rightColumns: ['id'] }
}

function structure(table: string, ...names: string[]): TableStructure {
  return {
    table,
    foreignKeys: [],
    indexes: [],
    ddl: null,
    columns: names.map((name, ordinal) => ({
      name,
      ordinal,
      dataType: 'INT',
      nullable: false,
      defaultValue: null,
      primaryKey: name === 'id',
      autoIncrement: false
    }))
  }
}

function adapter(tables: string[]) {
  return {
    dialect: 'sqlite' as const,
    currentDatabase: () => 'demo',
    listObjects: async () => ({ tables, views: [], procedures: [], functions: [], triggers: [] }),
    getTableStructure: vi.fn(async (_db: string | undefined, name: string) => structure(name, 'id'))
  }
}

describe('semantic schema selection', () => {
  it('reserves direct matches before a chain of relations and recognizes unannotated physical tables', () => {
    const db = model({
      tables: [table('orders', { synonyms: ['订单'] })],
      relations: [link('orders', 'items'), link('items', 'sku'), link('sku', 'orders')]
    })
    const names = ['items', 'sku', 'orders', 'payments']
    expect(selectSchemaTables(names, db, 2, '订单和payments').tables).toEqual(['orders', 'payments'])
    expect(selectSchemaTables(names, db, 2, '订单').tables).toEqual(['orders', 'items'])
    expect(selectSchemaTables(names, db, 0, '订单').tables).toEqual([])
  })

  it('prioritizes matching glossary terms and eligible columns', async () => {
    const db = model({
      glossary: [
        { term: 'GMV', definition: '交易金额' },
        { term: '禁用', definition: '不公开', enabled: false }
      ],
      tables: [
        table('ignore', { columns: [{ name: 'id', businessName: '交易金额', enabled: false }] }),
        table('orders', { columns: [{ name: 'id', businessName: '交易金额', unit: '分' }] })
      ]
    })
    const result = await buildSchemaContext(adapter(['ignore', 'orders']), db, undefined, 1, '本月GMV')
    expect(result.text).toContain('★ GMV')
    expect(result.text).toContain('单位：分')
    expect(result.text).not.toContain('不公开')
    expect(result.semanticTableCount).toBe(1)
  })

  it('does not expose disabled objects through metadata, DDL, indexes, foreign keys or relations', async () => {
    const source = adapter(['private_users', 'orders', 'payments'])
    source.getTableStructure.mockResolvedValueOnce({
      ...structure('orders', 'id', 'hidden_email'),
      ddl: 'CREATE TABLE orders (id INT, hidden_email INT REFERENCES private_users)',
      indexes: [
        { name: 'by_email', columns: ['hidden_email'], primary: false, unique: false },
        { name: 'by_id', columns: ['id'], primary: false, unique: false }
      ],
      foreignKeys: [{ name: 'fk', columns: ['id'], refTable: 'private_users', refColumns: ['id'] }]
    })
    const db = model({
      tables: [
        table('private_users', { enabled: false }),
        table('orders', {
          columns: [{ name: 'hidden_email', businessName: '机密', enabled: false }],
          indexes: [{ name: 'by_id', columns: ['id'], enabled: false }]
        })
      ],
      relations: [link('orders', 'private_users'), { ...link('orders', 'payments'), leftColumns: ['hidden_email'] }]
    })
    const result = await buildSchemaContext(source, db)
    expect(result.text).not.toMatch(/private_users|hidden_email|by_email|机密|by_id/)
    expect(result.tableCount).toBe(2)
    expect(result.relationCount).toBe(0)
    expect(source.getTableStructure).toHaveBeenCalledTimes(2)
  })

  it('counts only tables and valid relationships actually present in the prompt', async () => {
    const source = adapter(['failed', 'a', 'b', 'c'])
    source.getTableStructure.mockRejectedValueOnce(new Error('permission denied'))
    const db = model({ relations: [link('failed', 'a'), link('a', 'b'), link('a', 'c'), { ...link('b', 'a'), leftColumns: ['stale'] }] })
    const result = await buildSchemaContext(source, db, undefined, 3)
    expect(result.tableCount).toBe(2)
    expect(result.relationCount).toBe(1)
    expect(result.text).toContain('a.id = b.id')
    expect(result.text).not.toMatch(/failed.id|c.id|stale/)
  })

  it('bounds all prompt sections, including wide tables and oversized glossary definitions', async () => {
    const names = Array.from({ length: 40 }, (_, i) => 't' + i)
    const source = adapter(names)
    source.getTableStructure.mockImplementation(async (_, name) =>
      structure(name, 'id', ...Array.from({ length: 2000 }, (_, i) => 'field' + i))
    )
    const db = model({ glossary: [{ term: 'long', definition: 'x'.repeat(40000) }] })
    const result = await buildSchemaContext(source, db)
    expect(result.text.length).toBeLessThanOrEqual(SCHEMA_LIMIT)
    expect(result.text).toContain('表 t0')
    expect(result.tableCount).toBeGreaterThan(1)
    expect(result.tableCount).toBe(result.text.match(/-- ===== 表 /g)?.length)
    expect(source.getTableStructure.mock.calls.length).toBeLessThan(names.length)
  })

  it('preserves saved definitions past the editor refresh cap', async () => {
    const names = Array.from({ length: 130 }, (_, i) => 'table' + i)
    const source = adapter(names)
    const saved = table('table129', { businessName: '保留配置', enabled: false })
    const result = await loadSemanticEditor(source, model({ tables: [saved] }))
    expect(source.getTableStructure).toHaveBeenCalledTimes(120)
    expect(result.tables).toContainEqual(saved)
  })
})
