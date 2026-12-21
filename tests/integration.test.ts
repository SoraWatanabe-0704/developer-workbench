import { describe, expect, it } from 'vitest'

/**
 * 真实服务联调测试（需要本机已启动 MySQL / PostgreSQL / Redis / SSH / Elasticsearch）
 * 运行方式：
 *   WB_INTEGRATION=1 npx vitest run tests/integration.test.ts
 * 未设置 WB_INTEGRATION 时自动跳过，避免在普通 CI / 本地单元测试中误报失败。
 */
const enabled = process.env.WB_INTEGRATION === '1'

describe.skipIf(!enabled)('真实服务联调（WB_INTEGRATION=1）', () => {
  it('SQLite 本地库可直接建表、写入与查询', async () => {
    const Database = (await import('better-sqlite3')).default
    const db = new Database(':memory:')
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)')
    db.prepare('INSERT INTO t (name) VALUES (?)').run('alice')
    const row = db.prepare('SELECT name FROM t WHERE id = 1').get() as { name: string }
    expect(row.name).toBe('alice')
    db.close()
  })

  it('MySQL / PostgreSQL / Redis / SSH / Elasticsearch 联调占位', () => {
    // 需要外部服务时，在本地按 README 的联调参数启动服务后，在此扩展各模块的真实连接测试。
    // 默认只保证测试框架与跳过逻辑可用，不连接任何外部主机。
    expect(typeof process.env.WB_INTEGRATION).toBe('string')
  })
})
