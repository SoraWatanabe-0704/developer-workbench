import { describe, it, expect, vi } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { sqlScope, current, editableSource, parameters, impactQuery } from '../src/shared/sqlTools'
import { buildUpdates, copyGrid, compareRows, planNodes } from '../src/shared/resultTools'
import { generate, dictionary, mock } from '../src/shared/dbStudio'
import { officeDictionary } from '../src/shared/officeDictionary'
import { verifyJob, SqlJobs } from '../src/main/services/sqlJobs'
import type { QueryResult, TableStructure } from '../src/shared/types'
import type { DatabaseService } from '../src/main/services/databaseService'
import type { SettingsService } from '../src/main/services/settingsService'

const st: TableStructure = {
  table: 'order_items',
  columns: ['id', 'note'].map((name, i) => ({
    name,
    ordinal: i + 1,
    primaryKey: i === 0,
    autoIncrement: i === 0,
    dataType: i ? 'TEXT' : 'INT',
    nullable: !!i,
    defaultValue: null,
    comment: '<tag> & =1'
  })),
  indexes: [],
  foreignKeys: [],
  ddl: null
}
const result: QueryResult = {
  statement: 'select o.id,o.note from order_items o',
  columns: ['id', 'note'],
  rows: [{ id: 5, note: null }],
  rowCount: 1,
  index: 0,
  kind: 'SELECT',
  affectedRows: null,
  durationMs: 1
}
describe('SQL navigation', () => {
  it('isolates aliases across statements, comments and subqueries', () => {
    const sql = 'select o.id from users o; select o.id from sales.orders as o where exists (select o.id from logs o) -- o.id'
    expect(sqlScope(sql, sql.indexOf('id'), 'postgres').ref?.table).toBe('users')
    expect(sqlScope(sql, sql.indexOf('id', 20), 'postgres').ref).toMatchObject({ table: 'orders', schema: 'sales', alias: 'o' })
    expect(sqlScope(sql, sql.indexOf('id', 67), 'postgres').ref?.table).toBe('logs')
    expect(sqlScope(sql, sql.lastIndexOf('id'), 'postgres').ref).toBeUndefined()
  })
  it('does not mistake a CTE or string for a physical table', () => {
    const sql = "WITH orders AS (select * from logs) SELECT 'orders' from orders"
    expect(sqlScope(sql, sql.lastIndexOf('orders'), 'postgres').ref).toBeUndefined()
    expect(sqlScope(sql, sql.indexOf("'orders'") + 1, 'postgres').ref).toBeUndefined()
  })
  it('keeps empty delimiters and escaped identifiers out of statement counting', () => {
    expect(current("select ';'; ;\nselect 2;", 11, 'sqlite')?.index).toBe(0)
    expect(current('select [a;b] from t; select 2', 12, 'sqlserver')?.index).toBe(0)
    expect(current('select $$;$$;select 2;', 22, 'postgres')?.index).toBe(1)
  })
  it('binds repeated values in driver order and ignores literals, casts and comments', () => {
    const input = "select :x::int, ':no', :x, $$:text$$ -- :y"
    expect(parameters(input, 'postgres', { x: 7 })).toEqual({ names: ['x'], params: [7, 7], text: "select $1::int, ':no', $2, $$:text$$ -- :y" })
    expect(parameters('select :x', 'sqlserver', { x: 3 }).text).toBe('select @p1')
    expect(parameters('select :x', 'oracle', { x: null }).text).toBe('select :p1')
    expect(() => parameters('select :x', 'mysql', {})).toThrow()
  })
  it('limits impact reads and skips complex predicates', () => {
    expect(impactQuery('UPDATE users SET name=:name WHERE id=:id', 'sqlite')).toContain('FROM users WHERE id=:id LIMIT 10001')
    expect(impactQuery('delete from sales.orders', 'sqlserver')).toContain('TOP 10001')
    expect(impactQuery('delete from t where side_effect()', 'postgres')).toBeUndefined()
    expect(impactQuery('delete from t where id = :id; select 1', 'mysql')).toBeUndefined()
  })
})
describe('result changes', () => {
  it('allows original columns only and disallows joins, functions and expressions', () => {
    expect(editableSource(result.statement, 'sqlite')?.table).toBe('order_items')
    for (const sql of [
      'select * from a join b on a.id=b.id',
      'select id, count(*) from t',
      'select id, x as y from t',
      'select * from a,b',
      'select * from (select * from t) sub'
    ])
      expect(editableSource(sql, 'sqlite')).toBeUndefined()
  })
  it('checks original values and primary keys, with bound changes', () => {
    const src = editableSource(result.statement, 'sqlite')!
    const change = buildUpdates(src, st, result, [{ index: 0, column: 'note', value: "a'b" }], 'sqlite')
    expect(change.sql).toBe('UPDATE "order_items" SET "note" = :v0 WHERE "id" = :v1 AND "note" IS NULL;')
    expect(change.bindings).toEqual({ v0: "a'b", v1: 5 })
    expect(() => buildUpdates(src, st, result, [{ index: 0, column: 'id', value: '5' }], 'sqlite')).toThrow()
  })
  it('handles NULL and escaping in copy formats', () => {
    expect(copyGrid('IN', [{ v: null }, { v: "O'Neil" }], ['v'], 'sqlite', 't')).toBe('("v" IN (\'O\'\'Neil\') OR "v" IS NULL)')
    expect(copyGrid('CSV', [{ v: '"hi"' }], ['v'], 'mysql', 't')).toBe('"v"\r\n"""hi"""')
  })
  it('compares unique keys independent of row order, with real changes only', () => {
    expect(compareRows([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1, n: 2 }], 'id')).toHaveLength(1)
    expect(() => compareRows([], [{ id: 1 }, { id: 1 }], 'id')).toThrow()
  })
  it('preserves plan depth', () => {
    expect(
      planNodes({
        ...result,
        rows: [
          { id: 8, parent: 0, detail: 'ROOT' },
          { id: 10, parent: 8, detail: 'SCAN items' }
        ]
      })[1].level
    ).toBe(1)
  })
})
describe('local generation and schedules', () => {
  it('generates code and mock previews without identity fields', () => {
    expect(generate(st, 'TypeScript', 'mysql', '', '')).toContain('interface OrderItems')
    expect(generate(st, 'SQL', 'mysql', '', '')).toContain('WHERE `id` = :id')
    expect(mock(st, 'sqlite', 2).split('\n')).toHaveLength(2)
    expect(mock(st, 'sqlite', 1)).not.toContain('"id"')
  })
  it('escapes document content and exports real Office packages', () => {
    expect(dictionary([st], 'HTML')).toContain('&lt;tag&gt;')
    const doc = unzipSync(officeDictionary([st], true)),
      sheet = unzipSync(officeDictionary([st], false))
    expect(strFromU8(doc['word/document.xml'])).toContain('&lt;tag&gt;')
    expect(strFromU8(sheet['xl/worksheets/sheet1.xml'])).toContain('t="inlineStr"')
  })
  it('rejects writes, routines, multiple statements, placeholders, locking reads and file writes', () => {
    for (const sql of [
      'delete from a',
      'select 1; update a set x=1',
      'select f(1)',
      'select :id',
      'select * from t for update',
      "SELECT name INTO OUTFILE 'file' FROM users"
    ])
      expect(() => verifyJob(sql, 'mysql')).toThrow()
    expect(() => verifyJob('select count(*) from users', 'sqlite')).not.toThrow()
  })
  it('keeps the latest report in memory and only returns it for the owning connection', async () => {
    vi.useFakeTimers()
    const persisted: string[] = []
    const jobs = new SqlJobs(
      { getSettingRaw: () => [], setSettingRaw: (_k: string, v: unknown) => persisted.push(JSON.stringify(v)) } as unknown as SettingsService,
      {
        getAdapter: async () => ({ dialect: 'sqlite' }),
        execute: async () => ({ status: 'ok', results: [{ ...result, rows: [{ id: 5, note: 'report-only' }] }] })
      } as unknown as DatabaseService
    )
    try {
      const [job] = await jobs.update('one', { add: 'SELECT id, note FROM order_items', minutes: 1 })
      vi.setSystemTime(job.next + 1)
      await jobs.tick()
      expect((await jobs.update('one'))[0].sample).toContain('report-only')
      expect(await jobs.update('two')).toEqual([])
      expect(persisted.join('')).not.toContain('report-only')
      expect(await jobs.update('one', { remove: job.id })).toEqual([])
    } finally {
      jobs.close()
      vi.useRealTimers()
    }
  })
  it('runs a due schedule only once then pauses failures', async () => {
    vi.useFakeTimers()
    const execute = vi.fn().mockResolvedValue({ status: 'error', error: 'gone' })
    const jobs = new SqlJobs(
      { getSettingRaw: () => [], setSettingRaw: vi.fn() } as unknown as SettingsService,
      { getAdapter: async () => ({ dialect: 'sqlite' }), execute } as unknown as DatabaseService
    )
    try {
      const [j] = await jobs.update('one', { add: 'SELECT 1', minutes: 2 })
      await jobs.tick()
      expect(execute).not.toHaveBeenCalled()
      vi.setSystemTime(j.next + 1)
      await Promise.all([jobs.tick(), jobs.tick()])
      expect(execute).toHaveBeenCalledTimes(1)
      expect((await jobs.update('one'))[0].enabled).toBe(false)
    } finally {
      jobs.close()
      vi.useRealTimers()
    }
  })
})
