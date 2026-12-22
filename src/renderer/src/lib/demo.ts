import type { Connection } from '@shared/types'
import { useApp } from '../store/appStore'

export function openDemoQuery(conn: Connection): void {
  useApp.getState().openTab({
    type: 'sql',
    title: `SQL · ${conn.name}`,
    params: { connectionId: conn.id, sql: 'SELECT o.id, u.name AS customer, p.name AS product, o.quantity, o.total_amount, o.status, o.created_at\nFROM orders o\nJOIN users u ON u.id = o.user_id\nJOIN products p ON p.id = o.product_id\nORDER BY o.created_at DESC\nLIMIT 20;' },
    dedupeKey: `sql:${conn.id}:`
  })
}
