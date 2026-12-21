import { randomUUID } from 'crypto'
import type { Connection, ConnectionInput, Environment, OperationLogEntry } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'
import type { SecureStorage } from '../infrastructure/secureStorage'

// ---------------------------- Operation Logger -----------------------------

export interface OperationLogInput {
  module: string
  connectionId?: string | null
  connectionName?: string | null
  environment?: string | null
  action: string
  target?: string | null
  result: OperationLogEntry['result']
  detail?: string | null
  aiGenerated?: boolean
  userConfirmed?: boolean
}

export class OperationLogger {
  private listeners: ((entry: OperationLogEntry) => void)[] = []

  constructor(private db: LocalDatabase) {}

  onEntry(cb: (entry: OperationLogEntry) => void): void {
    this.listeners.push(cb)
  }

  log(input: OperationLogInput): OperationLogEntry {
    const entry: OperationLogEntry = {
      id: randomUUID(),
      ts: Date.now(),
      module: input.module,
      connectionId: input.connectionId ?? null,
      connectionName: input.connectionName ?? null,
      environment: input.environment ?? null,
      action: input.action,
      target: input.target ?? null,
      result: input.result,
      detail: input.detail ? input.detail.slice(0, 2000) : null,
      aiGenerated: !!input.aiGenerated,
      userConfirmed: !!input.userConfirmed
    }
    // 操作日志不记录密码/Token：对 detail 做一次兜底脱敏
    if (entry.detail) {
      entry.detail = entry.detail.replace(
        /(password|passwd|token|api[_-]?key|secret|authorization)\s*[:=]\s*["']?[^"'\s,}]+/gi,
        '$1=***'
      )
    }
    this.db.run(
      `INSERT INTO operation_logs (id, ts, module, connection_id, connection_name, environment, action, target, result, detail, ai_generated, user_confirmed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.ts,
      entry.module,
      entry.connectionId,
      entry.connectionName,
      entry.environment,
      entry.action,
      entry.target,
      entry.result,
      entry.detail,
      entry.aiGenerated ? 1 : 0,
      entry.userConfirmed ? 1 : 0
    )
    for (const l of this.listeners) {
      try {
        l(entry)
      } catch {
        /* ignore */
      }
    }
    return entry
  }

  list(query: { limit?: number; offset?: number; module?: string; result?: string; text?: string; since?: number; until?: number } = {}): OperationLogEntry[] {
    const where: string[] = []
    const params: unknown[] = []
    if (query.module) {
      where.push('module = ?')
      params.push(query.module)
    }
    if (query.result) {
      where.push('result = ?')
      params.push(query.result)
    }
    if (query.text) {
      where.push('(action LIKE ? OR detail LIKE ? OR target LIKE ? OR connection_name LIKE ?)')
      const like = `%${query.text}%`
      params.push(like, like, like, like)
    }
    if (query.since) {
      where.push('ts >= ?')
      params.push(query.since)
    }
    if (query.until) {
      where.push('ts <= ?')
      params.push(query.until)
    }
    const sql = `SELECT * FROM operation_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ts DESC LIMIT ? OFFSET ?`
    params.push(Math.min(query.limit ?? 200, 2000), query.offset ?? 0)
    const rows = this.db.all<Record<string, unknown>>(sql, ...params)
    return rows.map((r) => ({
      id: String(r.id),
      ts: Number(r.ts),
      module: String(r.module),
      connectionId: (r.connection_id as string) ?? null,
      connectionName: (r.connection_name as string) ?? null,
      environment: (r.environment as string) ?? null,
      action: String(r.action),
      target: (r.target as string) ?? null,
      result: r.result as OperationLogEntry['result'],
      detail: (r.detail as string) ?? null,
      aiGenerated: !!r.ai_generated,
      userConfirmed: !!r.user_confirmed
    }))
  }

  count(): number {
    const row = this.db.get<{ c: number }>('SELECT COUNT(*) as c FROM operation_logs')
    return row?.c ?? 0
  }

  exportJSON(query: Parameters<OperationLogger['list']>[0] = {}): string {
    return JSON.stringify(this.list({ ...query, limit: query.limit ?? 2000 }), null, 2)
  }

  exportCSV(query: Parameters<OperationLogger['list']>[0] = {}): string {
    const rows = this.list({ ...query, limit: query.limit ?? 2000 })
    const header = ['时间', '模块', '连接', '环境', '操作', '目标', '结果', 'AI生成', '用户确认', '详情']
    const esc = (v: unknown): string => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [header.map(esc).join(',')]
    for (const r of rows) {
      lines.push(
        [
          new Date(r.ts).toISOString(),
          r.module,
          r.connectionName,
          r.environment,
          r.action,
          r.target,
          r.result,
          r.aiGenerated ? '是' : '否',
          r.userConfirmed ? '是' : '否',
          r.detail
        ]
          .map(esc)
          .join(',')
      )
    }
    return '\ufeff' + lines.join('\n')
  }
}

// --------------------------- Environment Manager ---------------------------

interface EnvRow {
  id: string
  name: string
  type: string
  color: string
  is_production: number
  created_at: number
}

export class EnvironmentManager {
  constructor(private db: LocalDatabase) {
    this.seedDefaults()
  }

  private seedDefaults(): void {
    const count = this.db.get<{ c: number }>('SELECT COUNT(*) as c FROM environments')?.c ?? 0
    if (count > 0) return
    const now = Date.now()
    const defaults: Environment[] = [
      { id: randomUUID(), name: 'Development', type: 'development', color: '#22c55e', isProduction: false, createdAt: now },
      { id: randomUUID(), name: 'Testing', type: 'testing', color: '#3b82f6', isProduction: false, createdAt: now },
      { id: randomUUID(), name: 'Staging', type: 'staging', color: '#f59e0b', isProduction: false, createdAt: now },
      { id: randomUUID(), name: 'Production', type: 'production', color: '#ef4444', isProduction: true, createdAt: now }
    ]
    for (const e of defaults) {
      this.db.run(
        'INSERT INTO environments (id, name, type, color, is_production, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        e.id,
        e.name,
        e.type,
        e.color,
        e.isProduction ? 1 : 0,
        e.createdAt
      )
    }
  }

  private rowToEnv(r: EnvRow): Environment {
    return {
      id: r.id,
      name: r.name,
      type: r.type as Environment['type'],
      color: r.color,
      isProduction: !!r.is_production,
      createdAt: r.created_at
    }
  }

  list(): Environment[] {
    return this.db.all<EnvRow>('SELECT * FROM environments ORDER BY created_at ASC').map((r) => this.rowToEnv(r))
  }

  get(id: string | null | undefined): Environment | undefined {
    if (!id) return undefined
    const r = this.db.get<EnvRow>('SELECT * FROM environments WHERE id = ?', id)
    return r ? this.rowToEnv(r) : undefined
  }

  create(input: { name: string; type: Environment['type']; color?: string; isProduction?: boolean }): Environment {
    const name = input.name.trim()
    if (!name) throw new Error('环境名称不能为空')
    const exists = this.list().find((e) => e.name.toLowerCase() === name.toLowerCase())
    if (exists) throw new Error('已存在同名环境')
    const colors: Record<string, string> = { development: '#22c55e', testing: '#3b82f6', staging: '#f59e0b', production: '#ef4444', custom: '#8b5cf6' }
    const env: Environment = {
      id: randomUUID(),
      name,
      type: input.type,
      color: input.color || colors[input.type] || '#8b5cf6',
      isProduction: input.isProduction ?? input.type === 'production',
      createdAt: Date.now()
    }
    this.db.run(
      'INSERT INTO environments (id, name, type, color, is_production, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      env.id,
      env.name,
      env.type,
      env.color,
      env.isProduction ? 1 : 0,
      env.createdAt
    )
    return env
  }

  update(id: string, patch: Partial<Pick<Environment, 'name' | 'type' | 'color' | 'isProduction'>>): Environment {
    const cur = this.get(id)
    if (!cur) throw new Error('环境不存在')
    const next = { ...cur, ...patch }
    if (!next.name.trim()) throw new Error('环境名称不能为空')
    this.db.run(
      'UPDATE environments SET name = ?, type = ?, color = ?, is_production = ? WHERE id = ?',
      next.name,
      next.type,
      next.color,
      next.isProduction ? 1 : 0,
      id
    )
    return next
  }

  remove(id: string): void {
    this.db.run('UPDATE connections SET environment_id = NULL WHERE environment_id = ?', id)
    this.db.run('DELETE FROM environments WHERE id = ?', id)
  }
}

// --------------------------- Connection Manager ----------------------------

interface ConnRow {
  id: string
  kind: string
  name: string
  group_name: string
  environment_id: string | null
  favorite: number
  remark: string
  config: string
  secrets: string | null
  created_at: number
  updated_at: number
}

export class ConnectionManager {
  constructor(
    private db: LocalDatabase,
    private secure: SecureStorage
  ) {}

  private rowToConnection(r: ConnRow): Connection {
    let secretKeys: string[] = []
    if (r.secrets) {
      secretKeys = Object.keys(this.secure.decryptJSON(r.secrets))
    }
    return {
      id: r.id,
      kind: r.kind as Connection['kind'],
      name: r.name,
      group: r.group_name || '',
      environmentId: r.environment_id,
      favorite: !!r.favorite,
      remark: r.remark || '',
      config: safeParseJSON(r.config, {}),
      secretKeys,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): Connection[] {
    return this.db.all<ConnRow>('SELECT * FROM connections ORDER BY favorite DESC, updated_at DESC').map((r) => this.rowToConnection(r))
  }

  get(id: string): Connection | undefined {
    const r = this.db.get<ConnRow>('SELECT * FROM connections WHERE id = ?', id)
    return r ? this.rowToConnection(r) : undefined
  }

  /** 仅在主进程内部使用，返回明文凭证 */
  getWithSecrets(id: string): { connection: Connection; secrets: Record<string, string> } | undefined {
    const r = this.db.get<ConnRow>('SELECT * FROM connections WHERE id = ?', id)
    if (!r) return undefined
    return { connection: this.rowToConnection(r), secrets: r.secrets ? this.secure.decryptJSON(r.secrets) : {} }
  }

  create(input: ConnectionInput): Connection {
    const now = Date.now()
    const id = input.id || randomUUID()
    if (!input.name?.trim()) throw new Error('连接名称不能为空')
    const secrets = sanitizeSecrets(input.secrets ?? {})
    const secretBlob = Object.keys(secrets).length ? this.secure.encryptJSON(secrets) : null
    this.db.run(
      `INSERT INTO connections (id, kind, name, group_name, environment_id, favorite, remark, config, secrets, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.kind,
      input.name.trim(),
      input.group ?? '',
      input.environmentId ?? null,
      input.favorite ? 1 : 0,
      input.remark ?? '',
      JSON.stringify(input.config ?? {}),
      secretBlob,
      now,
      now
    )
    return this.get(id)!
  }

  update(input: ConnectionInput & { id: string }): Connection {
    const existing = this.db.get<ConnRow>('SELECT * FROM connections WHERE id = ?', input.id)
    if (!existing) throw new Error('连接不存在')
    if (!input.name?.trim()) throw new Error('连接名称不能为空')

    const curSecrets = existing.secrets ? this.secure.decryptJSON(existing.secrets) : {}
    const merged: Record<string, string> = { ...curSecrets }
    for (const k of input.removeSecrets ?? []) delete merged[k]
    for (const [k, v] of Object.entries(sanitizeSecrets(input.secrets ?? {}))) merged[k] = v
    const secretBlob = Object.keys(merged).length ? this.secure.encryptJSON(merged) : null

    this.db.run(
      `UPDATE connections SET kind = ?, name = ?, group_name = ?, environment_id = ?, favorite = ?, remark = ?, config = ?, secrets = ?, updated_at = ? WHERE id = ?`,
      input.kind,
      input.name.trim(),
      input.group ?? '',
      input.environmentId ?? null,
      input.favorite ? 1 : 0,
      input.remark ?? '',
      JSON.stringify(input.config ?? {}),
      secretBlob,
      Date.now(),
      input.id
    )
    return this.get(input.id)!
  }

  remove(id: string): void {
    this.db.run('DELETE FROM connections WHERE id = ?', id)
  }

  duplicate(id: string): Connection {
    const src = this.getWithSecrets(id)
    if (!src) throw new Error('连接不存在')
    return this.create({
      kind: src.connection.kind,
      name: `${src.connection.name} (副本)`,
      group: src.connection.group,
      environmentId: src.connection.environmentId,
      favorite: false,
      remark: src.connection.remark,
      config: JSON.parse(JSON.stringify(src.connection.config)),
      secrets: src.secrets
    })
  }

  setFavorite(id: string, favorite: boolean): void {
    this.db.run('UPDATE connections SET favorite = ?, updated_at = ? WHERE id = ?', favorite ? 1 : 0, Date.now(), id)
  }

  exportAll(includeSecrets: boolean): (Omit<Connection, 'secretKeys'> & { secrets?: Record<string, string> | string })[] {
    return this.list().map((c) => {
      const { secretKeys: _sk, ...rest } = c
      if (includeSecrets) {
        // 包含凭据时导出数据库中保存的密文（不解密、不落明文），仅可在同一数据目录/本机密钥下恢复
        const row = this.db.get<{ secrets: string | null }>('SELECT secrets FROM connections WHERE id = ?', c.id)
        if (row?.secrets) return { ...rest, secrets: row.secrets }
      }
      return rest
    })
  }

  importAll(items: (Omit<Connection, 'secretKeys' | 'id' | 'createdAt' | 'updatedAt'> & { id?: string; secrets?: Record<string, string> | string })[]): number {
    let count = 0
    for (const item of items) {
      if (!item.kind || !item.name) continue
      try {
        const enc = typeof item.secrets === 'string' ? item.secrets : null
        const created = this.create({
          kind: item.kind,
          name: item.name,
          group: item.group,
          environmentId: item.environmentId ?? null,
          favorite: item.favorite,
          remark: item.remark,
          config: item.config ?? {},
          secrets: enc ? {} : ((item.secrets as Record<string, string> | undefined) ?? {})
        })
        if (enc) this.db.run('UPDATE connections SET secrets = ? WHERE id = ?', enc, created.id)
        count++
      } catch {
        /* 跳过无效项 */
      }
    }
    return count
  }
}

function sanitizeSecrets(secrets: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(secrets)) {
    if (v !== undefined && v !== null && String(v) !== '') out[k] = String(v)
  }
  return out
}

function safeParseJSON<T>(text: string, fallback: T): T {
  try {
    const v = JSON.parse(text)
    return (v ?? fallback) as T
  } catch {
    return fallback
  }
}