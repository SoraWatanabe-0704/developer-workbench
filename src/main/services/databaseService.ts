import { buildSchemaContext } from './database/schemaContext'
import { loadSemanticEditor } from './database/semanticEditor'
import { randomUUID } from 'node:crypto'
import { parameters, tokens,impactQuery } from '../../shared/sqlTools'
import type { DbPolicy } from '../../shared/types'
import type {
  Connection,
  ConnectionTestResult,
  DbDialect,
  DbObjectType,
  Environment,
  ExplainResponse,
  QueryResult,
  SemanticModel,
  SchemaContext,
  SqlExecuteRequest,
  SqlExecuteResponse,
  TableStructure
} from '../../shared/types'
import type { ConnectionManager, EnvironmentManager, OperationLogger } from './coreStores'
import type { HistoryStore } from './aiProviderService'
import type { SettingsService } from './settingsService'
import type { TunnelManager } from './tunnelManager'
import { SshHostKeyError } from './ssh/sshClient'
import { analyzeSql, buildConfirmations, detectSqlKind } from './sqlClassifier'
import { MysqlAdapter } from './database/mysql'
import { OracleAdapter } from './database/oracle'
import { PostgresAdapter } from './database/postgres'
import { SqliteAdapter } from './database/sqlite'
import { SqlServerAdapter } from './database/sqlserver'
import type { DbAdapter } from './database/types'
import type { SemanticLayerService } from './semanticService'

export function createAdapterInstance(connectionId: string, dialect: DbDialect, config: Connection['config'], secrets: Record<string, string>): DbAdapter {
  switch (dialect) {
    case 'mysql':
      return new MysqlAdapter(connectionId, config, secrets)
    case 'postgres':
      return new PostgresAdapter(connectionId, config, secrets)
    case 'sqlite':
      return new SqliteAdapter(connectionId, config)
    case 'sqlserver':
      return new SqlServerAdapter(connectionId, config, secrets)
    case 'oracle':
      return new OracleAdapter(connectionId, config, secrets)
    default:
      throw new Error(`不支持的数据库类型：${dialect}`)
  }
}

export class DatabaseService {
  private adapters = new Map<string, DbAdapter>()
  private connecting = new Map<string, Promise<DbAdapter>>()

  constructor(
    private conns: ConnectionManager,
    private envs: EnvironmentManager,
    private tunnels: TunnelManager,
    private settings: SettingsService,
    private history: HistoryStore,
    private opLog: OperationLogger,
    private semantic: SemanticLayerService
  ) {}

  async getAdapter(connectionId: string): Promise<DbAdapter> {
    const cached = this.adapters.get(connectionId)
    if (cached) return cached
    const pending = this.connecting.get(connectionId)
    if (pending) return pending
    // All waiters share the same validation, including invalidation during a cold open.
    const opening: Promise<DbAdapter> = this.connectAdapter(connectionId).then(async (adapter) => {
      if (this.connecting.get(connectionId) !== opening) {
        await adapter.close()
        throw new Error('连接已失效')
      }
      this.adapters.set(connectionId, adapter)
      return adapter
    })
    this.connecting.set(connectionId, opening)
    try {
      return await opening
    } finally {
      if (this.connecting.get(connectionId) === opening) this.connecting.delete(connectionId)
    }
  }

  private async connectAdapter(connectionId: string): Promise<DbAdapter> {
    const cws = this.conns.getWithSecrets(connectionId)
    if (!cws) throw new Error('连接不存在')
    const kind = cws.connection.kind as DbDialect
    if (!['mysql', 'postgres', 'oracle', 'sqlserver', 'sqlite'].includes(kind)) throw new Error('该连接不是数据库连接')

    let config = cws.connection.config
    if (config.sshTunnel?.enabled && config.host && config.port) {
      const ep = await this.tunnels.ensure(`db:${connectionId}`, cws.connection, cws.secrets, config.host, config.port)
      config = { ...config, host: ep.host, port: ep.port }
    }
    const adapter = createAdapterInstance(connectionId, kind, config, cws.secrets)
    await adapter.connect()
    return adapter
  }

  private sessions = new Map<
    string,
    { adapter: DbAdapter; database?: string; owner: number; busy: boolean; discard?: boolean; wrote?: boolean }
  >()
  private grants = new Map<string, number>()
  policy(id: string) {
    const conn = this.conns.get(id)
    if (!conn) throw new Error('连接不存在')
    const env = this.envOf(conn)
    const prod = !!env?.isProduction || env?.type === 'production'
    const policy = this.settings.getSettingRaw<DbPolicy>('sql.policy.' + id, { readOnly: false, timeoutMs: 0, maxRows: 0 })
    const until = this.grants.get(id) || 0
    return { ...policy, prod, until, locked: policy.readOnly || (prod && until < Date.now()) }
  }
  protect(id: string, input?: DbPolicy | 'grant' | 'revoke') {
    if (input && typeof input === 'object') {
      const { readOnly, maxRows, timeoutMs } = input
      if (![timeoutMs, maxRows].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647)) throw new Error('无效限制')
      this.settings.setSettingRaw('sql.policy.' + id, { readOnly: !!readOnly, maxRows, timeoutMs })
    } else if (input) this.grants.set(id, input === 'grant' ? Date.now() + 300000 : 0)
    if (input)
      this.opLog.log({
        module: 'database',
        connectionId: id,
        action: 'SQL 写入保护',
        result: 'success',
        detail: JSON.stringify(input),
        userConfirmed: true
      })
    return this.policy(id)
  }
  writable(id: string) {
    if (this.policy(id).locked) throw new Error('连接只读，请在 SQL 工具 → 写入保护中检查权限')
  }
  async begin(id: string, database: string | undefined, owner: number) {
    const adapter = await this.connectAdapter(id)
    try {
      if (!adapter.begin || !adapter.finish) throw new Error('不支持事务')
      await adapter.begin(database)
      const key = randomUUID()
      this.sessions.set(key, { adapter, database, owner, busy: false })
      return key
    } catch (error) {
      await adapter.close()
      throw error
    }
  }
  async finish(key: string, commit: boolean, owner: number) {
    const session = this.sessions.get(key)
    if (!session || session.owner !== owner) throw new Error('事务已结束')
    if (session.busy) {
      if (commit) throw new Error('事务执行中')
      session.discard = true
      return
    }
    this.sessions.delete(key)
    const adapter = session.adapter
    try {
      if (commit && session.wrote && this.policy(adapter.connectionId).locked) {
        await adapter.finish!(false)
        throw new Error('写入授权已过期，已回滚')
      }
      await adapter.finish!(commit)
      this.opLog.log({
        module: 'database',
        connectionId: adapter.connectionId,
        action: commit ? '提交事务' : '回滚事务',
        result: 'success',
        userConfirmed: commit
      })
    } finally {
      await adapter.close()
    }
  }
  async releaseOwner(owner?: number, id?: string) {
    for (const [key, session] of this.sessions) {
      if ((owner === undefined || owner === session.owner) && (!id || session.adapter.connectionId === id))
        await this.finish(key, false, session.owner).catch(() => {})
    }
  }
  async invalidate(connectionId: string): Promise<void> {
    this.grants.delete(connectionId)
    await this.releaseOwner(undefined, connectionId)
    const a = this.adapters.get(connectionId)
    this.connecting.delete(connectionId)
    this.adapters.delete(connectionId)
    if (a) {
      try {
        await a.close()
      } catch {
        /* ignore */
      }
    }
    this.tunnels.close(`db:${connectionId}`)
  }

  async closeAll(): Promise<void> {
    await this.releaseOwner()
    this.connecting.clear()
    for (const id of [...this.adapters.keys()]) await this.invalidate(id)
  }

  private envOf(connection: Connection): Environment | undefined {
    return this.envs.get(connection.environmentId)
  }

  /** 连接测试（使用临时适配器，不影响已建立的会话） */
  async testConnection(
    kind: Connection['kind'],
    config: Connection['config'],
    secrets: Record<string, string>,
    tempKey = `test:${Date.now()}:${Math.random()}`
  ): Promise<ConnectionTestResult> {
    if (!['mysql', 'postgres', 'oracle', 'sqlserver', 'sqlite'].includes(kind)) {
      return { ok: false, message: '不是数据库连接' }
    }
    const start = performance.now()
    let adapter: DbAdapter | null = null
    try {
      let cfg = config
      if (cfg.sshTunnel?.enabled) {
        const fakeConn: Connection = {
          id: tempKey,
          kind,
          name: tempKey,
          group: '',
          environmentId: null,
          favorite: false,
          remark: '',
          config,
          secretKeys: Object.keys(secrets),
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
        if (!cfg.host || !cfg.port) return { ok: false, message: '请填写目标 Host 与 Port' }
        const ep = await this.tunnels.ensure(`db:${tempKey}`, fakeConn, secrets, cfg.host, cfg.port)
        cfg = { ...cfg, host: ep.host, port: ep.port }
      }
      adapter = createAdapterInstance(tempKey, kind as DbDialect, cfg, secrets)
      await adapter.connect()
      const version = await adapter.serverVersion().catch(() => '')
      return { ok: true, message: '连接成功', latencyMs: Math.round(performance.now() - start), serverVersion: version }
    } catch (e) {
      if (e instanceof SshHostKeyError) {
        return {
          ok: false,
          message: e.message,
          hostKey: { host: e.host, port: e.port, fingerprint: e.fingerprint, reason: e.reason, previous: e.previous }
        }
      }
      return { ok: false, message: (e as Error).message || String(e) }
    } finally {
      try {
        await adapter?.close()
      } catch {
        /* ignore */
      }
      this.tunnels.close(`db:${tempKey}`)
    }
  }

  /** 执行 SQL（带安全检查、确认流程、历史与操作日志） */
  async execute(
    req: SqlExecuteRequest,
    internal?: { owner?: number; readOnlyTool?: boolean; control?: import('./database/queryControl').QueryControl }
  ): Promise<SqlExecuteResponse> {
    const owner = internal?.owner ?? -1
    const key = req.transactionId
    const session = key ? this.sessions.get(key) : undefined
    if (
      key &&
      (!session ||
        session.busy ||
        session.owner !== owner ||
        session.database !== req.database ||
        session.adapter.connectionId !== req.connectionId)
    )
      return { status: 'blocked', error: '事务已结束、正在执行或连接上下文有变' }
    if (session) session.busy = true
    try {
      return await this.run(req, internal, session?.adapter)
    } finally {
      if (session && key) {
        session.busy = false
        if (session.discard) await this.finish(key, false, owner)
      }
    }
  }

  private async run(
    req: SqlExecuteRequest,
    internal?: { readOnlyTool?: boolean; control?: import('./database/queryControl').QueryControl },
    dedicated?: DbAdapter
  ): Promise<SqlExecuteResponse> {
    const cws = this.conns.getWithSecrets(req.connectionId)
    if (!cws) return { status: 'error', error: '连接不存在' }
    const connection = cws.connection
    const env = this.envOf(connection)
    const dialect = connection.kind as DbDialect
    let adapter: DbAdapter
    try {
      adapter = dedicated ?? (await this.getAdapter(req.connectionId))
    } catch (e) {
      if (e instanceof SshHostKeyError) return { status: 'error', error: e.message }
      return {
        status: 'error',
        error: (e as Error).message,
        connectionId: req.connectionId,
        environmentId: connection.environmentId,
        environmentType: env?.type ?? null
      }
    }

    const mode = req.mode ?? this.settings.get().sqlExecutionMode
    const selectedDatabase = req.database?.trim() || undefined
    let analysis = analyzeSql(req.sql, dialect, {
      mode,
      environmentType: env?.type ?? null,
      // AI 生成的 SQL 一律需人工确认；仅内部只读工具 db.query 在预校验为纯只读后走免确认通道
      aiGenerated: !!req.aiGenerated && !internal?.readOnlyTool,
      currentDatabase: selectedDatabase ?? adapter.currentDatabase()
    })
    if (req.onlyStatementIndex !== undefined && req.onlyStatementIndex !== null) {
      analysis = analysis.filter((a) => a.index === req.onlyStatementIndex)
    }
    if (analysis.length === 0) {
      return {
        status: 'error',
        error: '没有可执行的 SQL 语句',
        connectionId: req.connectionId,
        environmentId: connection.environmentId,
        environmentType: env?.type ?? null
      }
    }

    const policy = this.policy(req.connectionId)
    const writing = analysis.some(
      (a) =>
        a.risk !== 'safe' ||
        !['SELECT', 'SHOW', 'DESCRIBE', 'EXPLAIN'].includes(a.kind) ||
        /\b(into|update|delete|insert|merge|call|exec|execute|create|drop|alter|truncate|attach|detach|grant|revoke|commit|rollback|pg_terminate_backend|pg_cancel_backend|setval|nextval|pg_reload_conf)\b/i.test(
          tokens(a.statement, dialect)
            .filter((t) => t.kind === 'word')
            .map((t) => t.raw)
            .join(' ')
        )
    )
    if (writing && policy.locked) return { status: 'blocked', error: '连接只读，请在 SQL 工具 → 写入保护中检查权限' }
    if (analysis.some((a) => a.kind === 'TRANSACTION')) return { status: 'blocked', error: '请使用工具栏的独立事务，避免连接池串用会话' }
    if (dedicated && analysis.some((a) => !['SELECT', 'UPDATE', 'DELETE', 'INSERT', 'MERGE', 'REPLACE', 'SHOW', 'DESCRIBE'].includes(a.kind)))
      return { status: 'blocked', error: '事务中仅支持查询与数据修改' }
    const confirmations = buildConfirmations(analysis)
    if (confirmations.length > 0 && !req.confirmed) {
      if (!dedicated && !req.aiGenerated && confirmations.length === 1 && analysis.length === 1) {
        const preview = impactQuery(confirmations[0].statement, dialect)
        if (preview) {
          const { text, params } = parameters(preview, dialect, req.bindings)
          const result = await adapter.query(text, { database: selectedDatabase, params, timeoutMs: 3000, control: internal?.control })
          const count = Number(Object.values(result.rows[0] || {})[0])
          if (!result.error && Number.isSafeInteger(count))
            confirmations[0].reason += ' · 预计匹配 ' + (count > 10000 ? '10000+' : count) + ' 行'
        }
      }
      return {
        status: 'awaiting-confirmation',
        confirmations,
        analysis,
        connectionId: req.connectionId,
        environmentId: connection.environmentId,
        environmentType: env?.type ?? null
      }
    }

    const bound = analysis.map((a) => parameters(a.statement, dialect, req.bindings))
    const guarded =
      !!req.expectOne || (policy.maxRows > 0 && analysis.some((a) => ['UPDATE', 'DELETE', 'INSERT', 'MERGE', 'REPLACE'].includes(a.kind)))
    if (guarded && !dedicated) {
      const key = await this.begin(req.connectionId, req.database, -2)
      try {
        const response = await this.execute({ ...req, transactionId: key }, { ...internal, owner: -2 })
        const commit = response.status === 'ok' && !response.cancelled && !response.results?.some((r) => r.error)
        if (this.sessions.has(key)) await this.finish(key, commit, -2)
        else if (commit) throw new Error('连接已关闭，事务未提交')
        return response
      } catch (error) {
        await this.finish(key, false, -2).catch(() => {})
        throw error
      }
    }
    if (writing && req.transactionId) this.sessions.get(req.transactionId)!.wrote = true
    const results: QueryResult[] = []
    const totalStart = performance.now()
    const control = internal?.control
    for (const item of analysis) {
      if (control?.cancelled) break
      if (writing && policy.prod && this.policy(req.connectionId).locked) {
        if (req.transactionId) this.sessions.get(req.transactionId)!.discard = true
        return { status: 'blocked', error: '写入授权已过期，剩余语句未执行' }
      }
      const { text, params } = bound[results.length]
      const r = await adapter.query(text, {
        params,
        control,
        timeoutMs: policy.timeoutMs || undefined,
        maxRows: req.maxRows ?? 5000,
        database: selectedDatabase
      })
      if (
        !r.error &&
        guarded &&
        ((req.expectOne && r.affectedRows !== 1) ||
          (policy.maxRows > 0 && (r.affectedRows ?? 0) > policy.maxRows) ||
          (r.affectedRows == null && ['UPDATE', 'INSERT', 'DELETE', 'MERGE', 'REPLACE'].includes(item.kind)))
      ) {
        if (req.transactionId) this.sessions.get(req.transactionId)!.discard = true
        r.error = { name: 'RowLimit', message: req.expectOne ? '原始数据已变化，已回滚' : '超过影响行数限制或无法确定行数，已回滚' }
      }
      const qr: QueryResult = {
        index: item.index,
        statement: item.statement,
        kind: item.kind,
        columns: r.columns,
        rows: r.rows,
        rowCount: r.rowCount,
        affectedRows: r.affectedRows,
        durationMs: Math.round(r.durationMs),
        error: r.error,
        truncated: r.truncated
      }
      results.push(qr)
      this.history.addSqlHistory({
        connectionId: connection.id,
        connectionName: connection.name,
        sql: item.statement,
        status: r.error ? 'error' : 'success',
        durationMs: qr.durationMs,
        rowsAffected: r.affectedRows ?? r.rowCount,
        error: r.error?.message ?? null,
        aiGenerated: !!req.aiGenerated
      })
      if (r.error || control?.cancelled) break
    }
    const last = results[results.length - 1]
    // A cancellation racing with a successful final statement did not undo that statement.
    const wasCancelled = !!control?.cancelled && (last?.error ? !control.interruptFailed : results.length < analysis.length)
    this.opLog.log({
      module: 'database',
      connectionId: connection.id,
      connectionName: connection.name,
      environment: env?.name ?? null,
      action: req.aiGenerated ? 'AI 生成 SQL 执行' : '执行 SQL',
      target: `${analysis[0].kind}${analysis[0].targets.length ? ' · ' + analysis[0].targets.join(', ') : ''}`,
      result: wasCancelled ? 'cancelled' : last?.error ? 'failure' : 'success',
      detail: analysis
        .map((a) => a.statement)
        .join(';\n')
        .slice(0, 800),
      aiGenerated: !!req.aiGenerated,
      userConfirmed: !!req.confirmed
    })

    return {
      status: 'ok',
      results,
      analysis,
      totalDurationMs: Math.round(performance.now() - totalStart),
      connectionId: connection.id,
      environmentId: connection.environmentId,
      environmentType: env?.type ?? null,
      cancelled: wasCancelled || undefined
    }
  }

  async explain(connectionId: string, sql: string, database?: string): Promise<ExplainResponse> {
    const adapter = await this.getAdapter(connectionId)
    const a = analyzeSql(sql, adapter.dialect, { mode: 'mixed' })
    if (a.length !== 1 || a[0].kind !== 'SELECT' || a[0].risk !== 'safe') throw new Error('请选择单条 SELECT 查询')
    return adapter.explain(a[0].statement, database)
  }

  async getTableStructure(connectionId: string, database: string | undefined, table: string, schema?: string): Promise<TableStructure> {
    const adapter = await this.getAdapter(connectionId)
    return adapter.getTableStructure(database, table, schema)
  }

  async getObjectDefinition(connectionId: string, type: DbObjectType, name: string, database?: string, schema?: string): Promise<string | null> {
    const adapter = await this.getAdapter(connectionId)
    return adapter.getObjectDefinition(database, type, name, schema)
  }

  /** 为 AI Text2SQL / Explain / Optimize 构建 Schema 上下文（仅读取必要的表结构） */
  /** 获取已保存的语义层（未保存过时为空模型） */
  getSemanticModel(connectionId: string, database = '', version?: number): SemanticModel {
    return this.semantic.get(connectionId, database, version)
  }

  semanticHistory(id: string, database?: string) {
    return this.semantic.history(id,database)
  }

  removeSemanticModels(id:string) {
    this.semantic.remove(id)
  }

  /** 保存语义层 */
  saveSemanticModel(model: SemanticModel): SemanticModel {
    return this.semantic.save(model)
  }

  /** 读取语义层编辑器数据：已存配置 + 实时表/列/索引元数据合并，作为可编辑初稿 */
  async loadSemanticEditorModel(connectionId: string, database = ''): Promise<SemanticModel> {
    const stored = this.semantic.get(connectionId, database)
    const adapter = await this.getAdapter(connectionId)
    return loadSemanticEditor(adapter, stored)
  }

  /** 构造给 AI 的 Schema 上下文：自动元数据 + 用户维护的语义层（表/列说明、枚举、关系、索引备注） */
  async buildSchemaContext(
    connectionId: string,
    database?: string,
    maxTables = 40,
    question?: string
  ): Promise<SchemaContext> {
    const adapter = await this.getAdapter(connectionId)
    const semantic = this.semantic.get(connectionId, database || '')
    return buildSchemaContext(adapter, semantic, database, maxTables, question)
  }

  /** AI 工具 db.query：只读执行（独立安全检查，仅允许非跨库的纯只读语句） */
  async queryReadOnly(connectionId: string, sql: string, database?: string): Promise<QueryResult> {
    const adapter = await this.getAdapter(connectionId)
    const analysis = analyzeSql(sql, adapter.dialect, {
      mode: 'mixed',
      aiGenerated: false,
      currentDatabase: database || adapter.currentDatabase()
    })
    const allowed = new Set(['SELECT', 'SHOW', 'DESCRIBE', 'EXPLAIN'])
    if (analysis.length === 0 || analysis.some((a) => !allowed.has(a.kind) || a.risk !== 'safe' || a.crossDatabase)) {
      throw new Error('AI 只读查询包含非只读/跨库/高危语句，已阻止执行')
    }
    const res = await this.execute({ connectionId, sql, mode: 'mixed', confirmed: false, aiGenerated: true, database }, { readOnlyTool: true })
    if (res.status !== 'ok' || !res.results || !res.results[0]) {
      throw new Error(res.error || '执行失败')
    }
    return res.results[0]
  }

  async closeConnection(connectionId: string): Promise<void> {
    await this.invalidate(connectionId)
  }

  detectKind(sql: string, dialect: DbDialect) {
    return detectSqlKind(sql, dialect)
  }
}