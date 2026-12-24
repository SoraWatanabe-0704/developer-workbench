import { expect, it } from 'vitest'
import { PostgresAdapter } from '../src/main/services/database/postgres'

// Disposable fixture only. The studio database contains sales.orders(id, title).
if (process.env.WB_TEST_PG_STUDIO && process.env.WB_TEST_PG_HOST) {
  it('uses the selected database and schema for metadata, row reads, bindings and plans', async () => {
    const db = new PostgresAdapter(
      'studio',
      { host: process.env.WB_TEST_PG_HOST, username: 'postgres', database: 'postgres', port: Number(process.env.WB_TEST_PG_PORT || 5432) },
      { password: process.env.WB_TEST_PG_PASSWORD || '' }
    )
    await db.connect()
    try {
      expect((await db.listObjects('studio', 'sales')).tables).toContain('orders')
      const st = await db.getTableStructure('studio', 'orders', 'sales')
      expect(st.columns[0].primaryKey).toBe(true)
      expect(st.columns[1].comment).toBe('订单')
      expect((await db.explain('SELECT * FROM sales.orders', 'studio')).ok).toBe(true)
      const page = await db.getTableData({ database: 'studio', schema: 'sales', table: 'orders', page: 0, pageSize: 10 })
      expect(page.rows[0].title).toBe('first')
      await db.begin('studio')
      try {
        const res = await db.query('UPDATE sales.orders SET title=$1 WHERE id=$2', { params: ['second', 1], database: 'studio' })
        expect(res.affectedRows).toBe(1)
        expect((await db.query('select title from sales.orders', { database: 'studio' })).rows[0].title).toBe('second')
      } finally {
        await db.finish(false)
      }
      expect((await db.query('select title from sales.orders', { database: 'studio' })).rows[0].title).toBe('first')
    } finally {
      await db.close()
    }
  })
} else it.skip('requires an explicit disposable PostgreSQL studio fixture', () => {})
