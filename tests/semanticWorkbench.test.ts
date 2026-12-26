import { suggestJoins } from '../src/shared/semantic/joins'
import { describe, it, expect } from 'vitest'
import { reviewSql, relationsFrom } from '../src/shared/semantic/review'
import {
  dictionaryInput,
  applyDictionary,
  inferRules,
  apiPaths,
  reuseDefinitions,
  diffDefinitions,
  impact
} from '../src/shared/semantic/model'
import { selectSchemaTables } from '../src/main/services/database/semanticSelection'
import { buildSchemaContext } from '../src/main/services/database/schemaContext'
import type { SemanticModel, SemanticTable } from '../src/shared/types'

function fixture(): SemanticModel {
  const table = (name: string, names: string[]): SemanticTable => ({
    name,
    columns: names.map((name) => ({ name, dataType: 'int' })),
    indexes: []
  })
  const tickets = table('tickets', ['id', 'tenant_id', 'deleted_at', 'priority', 'secret'])
  tickets.businessName = '工单'
  tickets.columns[4].enabled = false
  tickets.columns[3].enums = [{ value: '1', label: '紧急' }]
  return {
    connectionId: 'helpdesk',
    database: 'sandbox',
    updatedAt: 20,
    tables: [table('teams', ['id']), tickets, table('notes', ['ticket_id', 'tenant_id'])],
    glossary: [{ term: '加急', synonyms: ['高优先级'], table: 'tickets', column: 'priority', definition: '优先处理' }],
    relations: [
      {
        id: 'notes',
        leftTable: 'tickets',
        rightTable: 'notes',
        leftColumns: ['id', 'tenant_id'],
        rightColumns: ['ticket_id', 'tenant_id'],
        cardinality: '1:N'
      }
    ],
    rules: inferRules(tickets),
    apiLinks: [{ requestId: 'local', path: '$.ticket.priority', table: 'tickets', column: 'priority' }]
  }
}
const check = (sql: string) => reviewSql(sql, 'sqlite', fixture())

describe('semantic SQL review', () => {
  it('checks aliases, named tenant parameters and soft deletion predicates', () => {
    const result = check('SELECT t.id FROM tickets AS t WHERE t.tenant_id = :tenant_id AND t.deleted_at IS NULL')
    expect(result.issues).toEqual([])
    expect(result.rules).toHaveLength(2)
    expect(check("SELECT 'tenant_id = :tenant_id' FROM tickets -- deleted_at IS NULL").issues.map((i) => i.kind)).toEqual([
      'missing',
      'missing'
    ])
    expect(check('UPDATE tickets SET tenant_id = :tenant_id WHERE deleted_at IS NULL').issues).toHaveLength(1)
    expect(check('DELETE FROM tickets WHERE tenant_id = 15').issues).toHaveLength(2)
  })
  it('never gives an unrestricted assessment of complex or ambiguous statements', () => {
    for (const sql of [
      'SELECT * FROM tickets WHERE deleted_at IS NULL OR 1=1',
      'SELECT * FROM (SELECT * FROM tickets) t',
      'SELECT * FROM other.tickets',
      'SELECT * FROM tickets; SELECT 1',
      'SELECT * FROM tickets, notes'
    ]) {
      expect(check(sql).issues[0].kind).toBe('unsupported')
    }
  })
  it('validates composite keys, reverse relationships and warns about fanout', () => {
    const base = 'SELECT COUNT(*) FROM tickets t JOIN notes n ON t.id = n.ticket_id '
    expect(check(base).issues.map((i) => i.kind)).toContain('join')
    const joined = check(base + ' AND t.tenant_id = n.tenant_id')
    expect(joined.issues.map((i) => i.kind)).toContain('fanout')
    expect(joined.issues.map((i) => i.kind)).not.toContain('join')
    expect(relationsFrom(fixture(), 'notes')[0]).toMatchObject({
      cardinality: 'N:1',
      rightTable: 'tickets',
      rightColumns: ['id', 'tenant_id']
    })
    expect(
      check('SELECT * FROM notes n JOIN tickets t ON n.ticket_id=t.id AND n.tenant_id=t.tenant_id').issues.map((i) => i.kind)
    ).not.toContain('join')
    const custom = fixture()
    custom.relations[0].condition = 'tickets.id=notes.ticket_id AND notes.active=1'
    expect(relationsFrom(custom, 'tickets')).toEqual([])
  })
  it('suggests a two-hop path with aliases and both composite keys, skipping stale and custom edges', () => {
    const m = fixture()
    m.relations.push({ id: 'assignment', leftTable: 'tickets', leftColumns: ['id'], rightTable: 'teams', rightColumns: ['id'] })
    const paths = () => suggestJoins(m, 'notes', 'n', new Set(['tickets', 'teams']), new Set(['notes']), (s) => s)
    expect(paths()[1].sql).toBe(
      'tickets ON n.ticket_id = tickets.id AND n.tenant_id = tickets.tenant_id JOIN teams ON tickets.id = teams.id'
    )
    m.relations[1].condition = 'tickets.id=teams.id AND teams.enabled=1'
    expect(paths()).toHaveLength(1)
    m.relations[0].leftColumns[1] = 'stale'
    expect(paths()).toHaveLength(0)
  })

  it('reports unmapped enum codes and offers only explicit reusable equality candidates', () => {
    const q = check('SELECT * FROM tickets WHERE priority=8')
    expect(q.issues.some((i) => i.kind === 'enum')).toBe(true)
    expect(check('SELECT * FROM tickets WHERE priority=1').candidates[0]).toMatchObject({ column: 'priority', value: '1' })
    expect(check('SELECT * FROM tickets WHERE priority=1+2').candidates).toEqual([])
    expect(check('SELECT * FROM tickets t JOIN teams g ON t.id=g.id').joins[0].rightTable).toBe('teams')
  })
})

describe('knowledge management', () => {
  it('matches terms, synonyms, enum labels and similar identifiers', () => {
    const m = fixture()
    const names = m.tables.map((t) => t.name)
    for (const q of ['工单', '加急', '高优先级', '紧急', 'ticktes']) expect(selectSchemaTables(names, m, 1, q).tables).toEqual(['tickets'])
  })
  it('shares only enabled names/types and never accepts invented fields or changes to policy', () => {
    const t = fixture().tables[1]
    const payload = dictionaryInput(t)
    expect(payload.columns).toHaveLength(4)
    expect(Object.keys(payload.columns[0])).toEqual(['name', 'dataType'])
    const draft = applyDictionary(
      t,
      JSON.stringify({
        businessName: 'override',
        columns: [
          { name: 'id', description: 'Record ID', dataType: 'bad' },
          { name: 'unknown' },
          { name: 'secret', businessName: 'bad', enabled: true }
        ]
      })
    )
    expect(draft.businessName).toBe('工单')
    expect(draft.columns[0]).toMatchObject({ description: 'Record ID', dataType: 'int' })
    expect(draft.columns).toHaveLength(5)
    expect(draft.columns[4]).toEqual(t.columns[4])
    expect(() => dictionaryInput({ ...t, enabled: false })).toThrow()
  })
  it('keeps exclusions, identity and API mappings local during reuse', () => {
    const source = fixture(),
      target = fixture()
    target.connectionId = 'other'
    target.apiLinks = []
    target.rules = []
    target.tables[1].columns[0].enabled = false
    target.tables[1].columns[1].dataType = 'text'
    target.relations = []
    const result = reuseDefinitions(target, source)
    expect(result.tables[1].columns[0].enabled).toBe(false)
    expect(result.apiLinks).toEqual([])
    expect(result.rules?.map((r) => r.column)).toEqual(['deleted_at'])
    expect(result.connectionId).toBe('other')
    expect(result.relations).toEqual([])
    expect(diffDefinitions(target, result).length).toBeGreaterThan(0)
  })
  it('detects changes to fields used in rules, glossary, joins and API paths', () => {
    const changed = fixture()
    changed.tables[1].columns.splice(1, 3)
    const { changes, affected } = impact(fixture(), changed)
    expect(changes).toHaveLength(3)
    expect(affected).toEqual(expect.arrayContaining(['加急', '$.ticket.priority', 'tickets → notes']))
    expect(affected.some((a) => a.includes('deleted_at'))).toBe(true)
  })
  it('extracts paths only, never field values', () => {
    expect(apiPaths('{"tickets":[{"id":7,"title":"private value"}]}')).toEqual(['$.tickets[].id', '$.tickets[].title'])
    expect(apiPaths('bad')).toEqual([])
  })
  it('returns only rules and evidence for shared columns and keeps API metadata local', async () => {
    const m = fixture()
    m.rules!.push({ id: 'hidden', table: 'tickets', column: 'secret', value: 'hidden', kind: 'equals', label: 'hidden rule' })
    m.glossary.push({ table: 'tickets', column: 'secret', term: 'hidden term', definition: 'private' })
    const result = await buildSchemaContext(
      {
        dialect: 'sqlite',
        currentDatabase: () => undefined,
        listObjects: async () => ({ tables: ['tickets'], views: [], procedures: [], functions: [], triggers: [] }),
        getTableStructure: async () => ({
          table: 'tickets',
          columns: m.tables[1].columns.map((c, ordinal) => ({
            name: c.name,
            dataType: 'INT',
            ordinal,
            nullable: false,
            primaryKey: false,
            autoIncrement: false,
            defaultValue: null
          })),
          indexes: [],
          foreignKeys: [],
          ddl: null
        })
      },
      m,
      undefined,
      1,
      '高优先级'
    )
    expect(result.version).toBe(20)
    expect(result.evidence?.[0].rules).toHaveLength(2)
    expect(result.text).toContain('★ 加急 → tickets.priority')
    expect(JSON.stringify(result)).not.toMatch(/hidden|private|secret|ticket\.priority/)
  })
})
