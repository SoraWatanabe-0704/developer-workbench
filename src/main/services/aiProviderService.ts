import { randomUUID } from 'crypto'
import type { AiProvider, AiProviderInput, ApiHistoryEntry, ApiRequestConfig, OperationLogEntry } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'
import type { SecureStorage } from '../infrastructure/secureStorage'

// ------------------------------ AI Providers -------------------------------

interface AiRow {
  id: string
  name: string
  type: string
  base_url: string
  model: string
  temperature: number
  max_tokens: number
  timeout_ms: number
  input_price_per_1m: number
  output_price_per_1m: number
  secrets: string | null
  created_at: number
  updated_at: number
}

export class AiProviderService {
  constructor(
    private db: LocalDatabase,
    private secure: SecureStorage
  ) {}

  private rowToProvider(r: AiRow): AiProvider {
    const secretKeys = r.secrets ? Object.keys(this.secure.decryptJSON(r.secrets)) : []
    return {
      id: r.id,
      name: r.name,
      type: r.type as AiProvider['type'],
      baseUrl: r.base_url,
      model: r.model,
      temperature: r.temperature,
      maxTokens: r.max_tokens,
      timeoutMs: r.timeout_ms,
      inputPricePer1M: r.input_price_per_1m ?? 0,
      outputPricePer1M: r.output_price_per_1m ?? 0,
      secretKeys,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): AiProvider[] {
    return this.db.all<AiRow>('SELECT * FROM ai_providers ORDER BY updated_at DESC').map((r) => this.rowToProvider(r))
  }

  get(id: string): AiProvider | undefined {
    const r = this.db.get<AiRow>('SELECT * FROM ai_providers WHERE id = ?', id)
    return r ? this.rowToProvider(r) : undefined
  }

  getWithKey(id: string): { provider: AiProvider; apiKey: string } | undefined {
    const r = this.db.get<AiRow>('SELECT * FROM ai_providers WHERE id = ?', id)
    if (!r) return undefined
    const secrets = r.secrets ? this.secure.decryptJSON(r.secrets) : {}
    return { provider: this.rowToProvider(r), apiKey: secrets.apiKey || '' }
  }

  /** 取默认（最近更新的）提供商 */
  getDefaultWithKey(): { provider: AiProvider; apiKey: string } | undefined {
    const list = this.list()
    if (list.length === 0) return undefined
    return this.getWithKey(list[0].id)
  }

  create(input: AiProviderInput): AiProvider {
    const now = Date.now()
    const id = input.id || randomUUID()
    if (!input.name?.trim()) throw new Error('配置名称不能为空')
    if (!input.baseUrl?.trim()) throw new Error('API Base URL 不能为空')
    if (!input.model?.trim()) throw new Error('模型名称不能为空')
    const secrets: Record<string, string> = {}
    if (input.apiKey) secrets.apiKey = input.apiKey
    this.db.run(
      `INSERT INTO ai_providers (id, name, type, base_url, model, temperature, max_tokens, timeout_ms, input_price_per_1m, output_price_per_1m, secrets, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.name.trim(),
      input.type,
      input.baseUrl.trim().replace(/\/+$/, ''),
      input.model.trim(),
      input.temperature ?? 0.2,
      input.maxTokens ?? 4096,
      input.timeoutMs ?? 60000,
      Math.max(0, Number(input.inputPricePer1M) || 0),
      Math.max(0, Number(input.outputPricePer1M) || 0),
      Object.keys(secrets).length ? this.secure.encryptJSON(secrets) : null,
      now,
      now
    )
    return this.get(id)!
  }

  update(input: AiProviderInput & { id: string }): AiProvider {
    const row = this.db.get<AiRow>('SELECT * FROM ai_providers WHERE id = ?', input.id)
    if (!row) throw new Error('AI 配置不存在')
    const secrets = row.secrets ? this.secure.decryptJSON(row.secrets) : {}
    if (input.removeApiKey) delete secrets.apiKey
    if (input.apiKey) secrets.apiKey = input.apiKey
    this.db.run(
      `UPDATE ai_providers SET name = ?, type = ?, base_url = ?, model = ?, temperature = ?, max_tokens = ?, timeout_ms = ?, input_price_per_1m = ?, output_price_per_1m = ?, secrets = ?, updated_at = ? WHERE id = ?`,
      input.name.trim(),
      input.type,
      input.baseUrl.trim().replace(/\/+$/, ''),
      input.model.trim(),
      input.temperature ?? row.temperature,
      input.maxTokens ?? row.max_tokens,
      input.timeoutMs ?? row.timeout_ms,
      Math.max(0, Number(input.inputPricePer1M ?? row.input_price_per_1m) || 0),
      Math.max(0, Number(input.outputPricePer1M ?? row.output_price_per_1m) || 0),
      Object.keys(secrets).length ? this.secure.encryptJSON(secrets) : null,
      Date.now(),
      input.id
    )
    return this.get(input.id)!
  }

  remove(id: string): void {
    this.db.run('DELETE FROM ai_providers WHERE id = ?', id)
  }

  exportAll(includeKeys: boolean): (AiProvider & { apiKey?: string; secretsEncrypted?: string | null })[] {
    return this.list().map((p) => {
      if (!includeKeys) return p
      // 仅导出密文，不导出明文 API Key
      const row = this.db.get<{ secrets: string | null }>('SELECT secrets FROM ai_providers WHERE id = ?', p.id)
      return { ...p, secretsEncrypted: row?.secrets ?? null }
    })
  }
}

// ------------------------------- History Store -----------------------------

export class HistoryStore {
  constructor(private db: LocalDatabase) {}

  addSqlHistory(e: { connectionId: string | null; connectionName?: string | null; sql: string; status: string; durationMs?: number | null; rowsAffected?: number | null; error?: string | null; aiGenerated?: boolean }): void {
    this.db.run(
      `INSERT INTO sql_history (id, connection_id, connection_name, sql, status, duration_ms, rows_affected, error, ai_generated, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      e.connectionId,
      e.connectionName ?? null,
      e.sql,
      e.status,
      e.durationMs ?? null,
      e.rowsAffected ?? null,
      e.error ?? null,
      e.aiGenerated ? 1 : 0,
      Date.now()
    )
  }

  listSqlHistory(connectionId?: string, limit = 200): { id: string; connectionId: string | null; connectionName: string | null; sql: string; status: string; durationMs: number | null; rowsAffected: number | null; error: string | null; aiGenerated: boolean; createdAt: number }[] {
    const rows = connectionId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM sql_history WHERE connection_id = ? ORDER BY created_at DESC LIMIT ?', connectionId, limit)
      : this.db.all<Record<string, unknown>>('SELECT * FROM sql_history ORDER BY created_at DESC LIMIT ?', limit)
    return rows.map((r) => ({
      id: String(r.id),
      connectionId: (r.connection_id as string) ?? null,
      connectionName: (r.connection_name as string) ?? null,
      sql: String(r.sql),
      status: String(r.status),
      durationMs: (r.duration_ms as number) ?? null,
      rowsAffected: (r.rows_affected as number) ?? null,
      error: (r.error as string) ?? null,
      aiGenerated: !!r.ai_generated,
      createdAt: Number(r.created_at)
    }))
  }

  clearSqlHistory(connectionId?: string): void {
    if (connectionId) this.db.run('DELETE FROM sql_history WHERE connection_id = ?', connectionId)
    else this.db.run('DELETE FROM sql_history')
  }

  addCommandHistory(scope: 'redis' | 'terminal' | 'es', connectionId: string | null, command: string): void {
    if (!command.trim()) return
    this.db.run('INSERT INTO command_history (id, scope, connection_id, command, created_at) VALUES (?, ?, ?, ?, ?)', randomUUID(), scope, connectionId, command, Date.now())
  }

  listCommandHistory(scope: string, connectionId?: string | null, limit = 200): { id: string; scope: string; connectionId: string | null; command: string; createdAt: number }[] {
    const rows = connectionId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM command_history WHERE scope = ? AND connection_id = ? ORDER BY created_at DESC LIMIT ?', scope, connectionId, limit)
      : this.db.all<Record<string, unknown>>('SELECT * FROM command_history WHERE scope = ? ORDER BY created_at DESC LIMIT ?', scope, limit)
    return rows.map((r) => ({
      id: String(r.id),
      scope: String(r.scope),
      connectionId: (r.connection_id as string) ?? null,
      command: String(r.command),
      createdAt: Number(r.created_at)
    }))
  }

  clearCommandHistory(scope: string, connectionId?: string | null): void {
    if (connectionId) this.db.run('DELETE FROM command_history WHERE scope = ? AND connection_id = ?', scope, connectionId)
    else this.db.run('DELETE FROM command_history WHERE scope = ?', scope)
  }

  addEsHistory(connectionId: string | null, indexName: string | null, dsl: string): void {
    this.db.run('INSERT INTO es_history (id, connection_id, index_name, dsl, created_at) VALUES (?, ?, ?, ?, ?)', randomUUID(), connectionId, indexName, dsl, Date.now())
  }

  listEsHistory(connectionId?: string | null, limit = 100): { id: string; connectionId: string | null; indexName: string | null; dsl: string; createdAt: number }[] {
    const rows = connectionId
      ? this.db.all<Record<string, unknown>>('SELECT * FROM es_history WHERE connection_id = ? ORDER BY created_at DESC LIMIT ?', connectionId, limit)
      : this.db.all<Record<string, unknown>>('SELECT * FROM es_history ORDER BY created_at DESC LIMIT ?', limit)
    return rows.map((r) => ({
      id: String(r.id),
      connectionId: (r.connection_id as string) ?? null,
      indexName: (r.index_name as string) ?? null,
      dsl: String(r.dsl),
      createdAt: Number(r.created_at)
    }))
  }

  addApiHistory(e: { collectionId: string | null; requestId: string | null; name: string; method: string; url: string; status: number | null; durationMs: number | null; ok: boolean; request: ApiRequestConfig }): void {
    this.db.run(
      'INSERT INTO api_history (id, ts, collection_id, request_id, name, method, url, status, duration_ms, ok, request) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      randomUUID(),
      Date.now(),
      e.collectionId,
      e.requestId,
      e.name,
      e.method,
      e.url,
      e.status,
      e.durationMs,
      e.ok ? 1 : 0,
      JSON.stringify(e.request)
    )
    // 只保留最近 500 条
    this.db.run('DELETE FROM api_history WHERE id NOT IN (SELECT id FROM api_history ORDER BY ts DESC LIMIT 500)')
  }

  listApiHistory(limit = 100): ApiHistoryEntry[] {
    const rows = this.db.all<Record<string, unknown>>('SELECT * FROM api_history ORDER BY ts DESC LIMIT ?', limit)
    return rows.map((r) => ({
      id: String(r.id),
      ts: Number(r.ts),
      collectionId: (r.collection_id as string) ?? null,
      requestId: (r.request_id as string) ?? null,
      name: String(r.name || ''),
      method: String(r.method),
      url: String(r.url),
      status: (r.status as number) ?? null,
      durationMs: (r.duration_ms as number) ?? null,
      ok: !!r.ok,
      request: JSON.parse(String(r.request)) as ApiRequestConfig
    }))
  }

  clearApiHistory(): void {
    this.db.run('DELETE FROM api_history')
  }
}

export type { OperationLogEntry }