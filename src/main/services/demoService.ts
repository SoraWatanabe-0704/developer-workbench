import Database from 'better-sqlite3'
import { existsSync } from 'fs'
import { join } from 'path'

/** 创建（或复用）内置示例 SQLite 数据库，用于首次引导与新手体验 */
export function ensureDemoDatabase(userDataDir: string): string {
  const filePath = join(userDataDir, 'demo.sqlite')
  const db = new Database(filePath)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL DEFAULT 'user',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL,
        stock INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        product_id INTEGER NOT NULL REFERENCES products(id),
        quantity INTEGER NOT NULL DEFAULT 1,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'paid',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
      CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
    `)
    const count = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c
    if (count === 0) {
      const users = db.prepare('INSERT INTO users (name, email, role, status, created_at) VALUES (?, ?, ?, ?, ?)')
      const products = db.prepare('INSERT INTO products (name, category, price, stock) VALUES (?, ?, ?, ?)')
      const orders = db.prepare('INSERT INTO orders (user_id, product_id, quantity, total_amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      const tx = db.transaction(() => {
        const userItems: [string, string, string, string, string][] = [
          ['张三', 'zhangsan@example.com', 'admin', 'active', '2026-01-05 09:30:00'],
          ['李四', 'lisi@example.com', 'user', 'active', '2026-02-14 14:20:00'],
          ['王五', 'wangwu@example.com', 'user', 'active', '2026-03-02 10:05:00'],
          ['赵六', 'zhaoliu@example.com', 'user', 'disabled', '2026-04-18 16:40:00'],
          ['钱七', 'qianqi@example.com', 'admin', 'active', '2026-05-21 08:15:00']
        ]
        userItems.forEach((u) => users.run(...u))
        const productItems: [string, string, number, number][] = [
          ['机械键盘', '外设', 399.0, 120],
          ['4K 显示器', '外设', 2199.0, 30],
          ['人体工学椅', '家具', 1299.0, 15],
          ['Type-C 扩展坞', '配件', 259.0, 200],
          ['降噪耳机', '音频', 899.0, 60]
        ]
        productItems.forEach((p) => products.run(...p))
        const statuses = ['paid', 'paid', 'shipped', 'completed', 'refunded']
        for (let i = 0; i < 40; i++) {
          const userId = (i % 5) + 1
          const productId = (i % 5) + 1
          const qty = (i % 3) + 1
          const price = productItems[productId - 1][2]
          const days = String((i % 28) + 1).padStart(2, '0')
          orders.run(userId, productId, qty, Number((price * qty).toFixed(2)), statuses[i % statuses.length], `2026-11-${days} ${String(9 + (i % 10)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}:00`)
        }
      })
      tx()
    }
  } finally {
    // 仅在有新版 better-sqlite3 时正常 close；保留数据供桌面端连接
    try {
      db.close()
    } catch {
      /* ignore */
    }
  }
  if (!existsSync(filePath)) throw new Error('示例数据库创建失败')
  return filePath
}
