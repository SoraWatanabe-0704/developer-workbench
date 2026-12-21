import { Client } from '@elastic/elasticsearch'
import type {
  Connection,
  ConnectionTestResult,
  EsAliasInfo,
  EsClusterInfo,
  EsDslRequest,
  EsIndexDetail,
  EsIndexInfo,
  EsIndexTemplateInfo,
  EsSearchResult,
  EsSnapshotInfo,
  EsSnapshotRepoInfo
} from '../../shared/types'
import type { ConnectionManager, OperationLogger } from './coreStores'
import type { HistoryStore } from './aiProviderService'
import type { TunnelManager } from './tunnelManager'
import { SshHostKeyError } from './ssh/sshClient'
import type { FileLogger } from '../infrastructure/fileLogger'

/**
 * Elasticsearch 适配器（官方 JavaScript Client v8）
 * 通过 cat / search 等标准 REST API 访问，遇到 404 等状态码转换为可读错误。
 */
export class EsService {
  private clients = new Map<string, Client>()

  constructor(
    private conns: ConnectionManager,
    private tunnels: TunnelManager,
    private history: HistoryStore,
    private opLog: OperationLogger,
    private logger: FileLogger
  ) {}

  private buildClient(connection: Connection, secrets: Record<string, string>, hostOverride?: string, portOverride?: number): Client {
    const c = connection.config
    const scheme = c.esScheme || 'http'
    const host = hostOverride || c.host || '127.0.0.1'
    const port = portOverride || c.port || 9200
    const authType = c.esAuthType || (secrets.password ? 'basic' : secrets.apiKey ? 'apiKey' : 'none')
    let auth: Record<string, unknown> | undefined
    if (authType === 'basic') auth = { username: c.username || 'elastic', password: secrets.password || '' }
    else if (authType === 'apiKey') auth = { apiKey: secrets.apiKey || '' }
    return new Client({
      node: `${scheme}://${host}:${port}`,
      auth: auth as never,
      tls: scheme === 'https' ? { rejectUnauthorized: false } : undefined,
      requestTimeout: c.timeoutMs ?? 15000,
      maxRetries: 1,
      sniffOnStart: false,
      // 屏蔽 client 自身的 console 日志
      logLevel: 'off'
    } as never)
  }

  async getClient(connectionId: string): Promise<Client> {
    const cached = this.clients.get(connectionId)
    if (cached) return cached
    const cws = this.conns.getWithSecrets(connectionId)
    if (!cws) throw new Error('连接不存在')
    let host = cws.connection.config.host
    let port = cws.connection.config.port
    if (cws.connection.config.sshTunnel?.enabled && host && port) {
      const ep = await this.tunnels.ensure(`es:${connectionId}`, cws.connection, cws.secrets, host, port)
      host = ep.host
      port = ep.port
    }
    const client = this.buildClient(cws.connection, cws.secrets, host, port)
    this.clients.set(connectionId, client)
    return client
  }

  async invalidate(connectionId: string): Promise<void> {
    const c = this.clients.get(connectionId)
    if (c) {
      this.clients.delete(connectionId)
      try {
        await c.close()
      } catch {
        /* ignore */
      }
    }
    this.tunnels.close(`es:${connectionId}`)
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.clients.keys()]) await this.invalidate(id)
  }

  async testConnection(connection: Connection, secrets: Record<string, string>, tempKey = `test:${Date.now()}:${Math.random()}`): Promise<ConnectionTestResult> {
    const start = performance.now()
    let client: Client | null = null
    let tunnelKey = ''
    try {
      const c = connection.config
      let host = c.host
      let port = c.port
      if (c.sshTunnel?.enabled && host && port) {
        tunnelKey = `es:${tempKey}`
        const ep = await this.tunnels.ensure(tunnelKey, { ...connection, id: tempKey }, secrets, host, port)
        host = ep.host
        port = ep.port
      }
      client = this.buildClient(connection, secrets, host, port)
      const info = await client.info()
      const version = String((info as { version?: { number?: string } }).version?.number ?? '')
      return { ok: true, message: '连接成功', latencyMs: Math.round(performance.now() - start), serverVersion: `Elasticsearch ${version}`.trim() }
    } catch (e) {
      if (e instanceof SshHostKeyError) {
        return { ok: false, message: e.message, hostKey: { host: e.host, port: e.port, fingerprint: e.fingerprint, reason: e.reason, previous: e.previous } }
      }
      return { ok: false, message: describeEsError(e) }
    } finally {
      try {
        await client?.close()
      } catch {
        /* ignore */
      }
      if (tunnelKey) this.tunnels.close(tunnelKey)
    }
  }

  async clusterInfo(connectionId: string): Promise<EsClusterInfo> {
    const client = await this.getClient(connectionId)
    const info = (await client.info()) as { cluster_name?: string; version?: { number?: string } }
    let status = 'unknown'
    let nodes = 0
    try {
      const health = (await client.cluster.health()) as { status?: string; number_of_nodes?: number }
      status = health.status ?? 'unknown'
      nodes = health.number_of_nodes ?? 0
    } catch {
      /* ignore */
    }
    let indices = 0
    try {
      const cat = (await client.cat.indices({ format: 'json' })) as unknown as Record<string, string>[]
      indices = cat.length
    } catch {
      /* ignore */
    }
    return { ok: true, clusterName: info.cluster_name ?? '', version: info.version?.number ?? '', status, nodes, indices }
  }

  async listIndices(connectionId: string, pattern?: string): Promise<EsIndexInfo[]> {
    const client = await this.getClient(connectionId)
    try {
      const params: Record<string, unknown> = { format: 'json', expand_wildcards: 'all', h: 'index,health,status,docs.count,store.size,pri,rep,uuid' }
      if (pattern && pattern.trim()) params.index = pattern.trim()
      const cat = (await client.cat.indices(params as never)) as unknown as Record<string, string>[]
      return cat
        .map((r) => ({
          name: r.index ?? '',
          health: r.health ?? '',
          status: r.status ?? '',
          docsCount: Number(r['docs.count'] ?? 0),
          storeSize: r['store.size'] ?? '',
          primaryShards: Number(r.pri ?? 0),
          replicas: Number(r.rep ?? 0),
          uuid: r.uuid
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    } catch (e) {
      if (isNotFound(e)) return []
      throw e
    }
  }

  async createIndex(connectionId: string, name: string, body?: Record<string, unknown>): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.indices.create({ index: name, ...(body ? { settings: body.settings as never, mappings: body.mappings as never } : {}) })
    this.logOp(connectionId, '创建索引', name, true)
  }

  async deleteIndex(connectionId: string, name: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.indices.delete({ index: name })
    this.logOp(connectionId, '删除索引', name, true)
  }

  async getIndexDetail(connectionId: string, name: string): Promise<EsIndexDetail> {
    const client = await this.getClient(connectionId)
    const [settings, mappings, stats] = await Promise.all([
      client.indices.getSettings({ index: name }) as Promise<Record<string, unknown>>,
      client.indices.getMapping({ index: name }) as Promise<Record<string, unknown>>,
      client.indices.stats({ index: name, metric: ['docs', 'store', 'health'] }).catch(() => undefined) as Promise<Record<string, unknown> | undefined>
    ])
    const s = (settings[name] as Record<string, unknown>)?.settings ?? settings[name]
    const m = (mappings[name] as Record<string, unknown>)?.mappings ?? mappings[name]
    return { name, settings: (s as Record<string, unknown>) ?? {}, mappings: (m as Record<string, unknown>) ?? {}, stats: stats as Record<string, unknown> | undefined }
  }

  async searchDocs(connectionId: string, index: string, dsl: Record<string, unknown>, page = 0, pageSize = 20): Promise<EsSearchResult> {
    const client = await this.getClient(connectionId)
    const body: Record<string, unknown> = { ...dsl }
    if (body.from === undefined) body.from = page * pageSize
    if (body.size === undefined) body.size = pageSize
    const res = (await client.search({
      index: index && index !== '*' ? index : undefined,
      ...(body as object)
    } as never)) as unknown as Record<string, unknown>
    return normalizeSearchResponse(res)
  }

  /** DSL 查询编辑器：执行完整 DSL（POST /{index}/_search） */
  async executeDsl(req: EsDslRequest): Promise<EsSearchResult> {
    const start = performance.now()
    let dsl: Record<string, unknown>
    try {
      dsl = req.dsl.trim() ? JSON.parse(req.dsl) : { query: { match_all: {} } }
    } catch (e) {
      throw new Error('DSL 不是合法的 JSON：' + (e as Error).message)
    }
    const page = req.page ?? 0
    const pageSize = req.pageSize ?? 20
    const result = await this.searchDocs(req.connectionId, req.index || '', dsl, page, pageSize)
    void start
    this.history.addEsHistory(req.connectionId, req.index || null, req.dsl)
    return result
  }

  async getDoc(connectionId: string, index: string, id: string): Promise<Record<string, unknown>> {
    const client = await this.getClient(connectionId)
    const res = (await client.get({ index, id })) as unknown as Record<string, unknown>
    return res
  }

  async indexDoc(connectionId: string, index: string, doc: Record<string, unknown>, id?: string): Promise<{ _id: string; result: string }> {
    const client = await this.getClient(connectionId)
    const res = (await client.index({ index, id, document: doc, refresh: 'wait_for' })) as unknown as { _id: string; result: string }
    this.logOp(connectionId, '写入文档', `${index}/${res._id}`, true)
    return { _id: res._id, result: res.result }
  }

  async deleteDoc(connectionId: string, index: string, id: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.delete({ index, id, refresh: 'wait_for' })
    this.logOp(connectionId, '删除文档', `${index}/${id}`, true)
  }


  // ------------------------- 索引模板 / 别名 / 快照 / Reindex -------------------------

  private async req<T = unknown>(connectionId: string, method: string, path: string, body?: unknown): Promise<T> {
    try {
      return (await this.rawRequest(connectionId, method, path, body)) as T
    } catch (e) {
      throw new Error(describeEsError(e))
    }
  }

  async listTemplates(connectionId: string): Promise<EsIndexTemplateInfo[]> {
    const res = await this.req<{ index_templates?: { name: string; index_template?: Record<string, unknown> }[] }>(connectionId, 'GET', '/_index_template')
    return (res?.index_templates ?? [])
      .map((t) => {
        const body = t.index_template ?? {}
        return {
          name: t.name,
          indexPatterns: Array.isArray(body.index_patterns) ? (body.index_patterns as string[]) : [],
          priority: Number(body.priority ?? 0) || 0,
          body: JSON.stringify(body, null, 2)
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async putTemplate(connectionId: string, name: string, bodyText: string): Promise<boolean> {
    if (!name.trim()) throw new Error('模板名不能为空')
    let body: unknown
    try {
      body = JSON.parse(bodyText)
    } catch (e) {
      throw new Error('模板内容不是合法的 JSON：' + (e as Error).message)
    }
    await this.req(connectionId, 'PUT', `/_index_template/${encodeURIComponent(name.trim())}`, body)
    this.logOp(connectionId, '创建/更新索引模板', name.trim(), true)
    return true
  }

  async deleteTemplate(connectionId: string, name: string): Promise<boolean> {
    await this.req(connectionId, 'DELETE', `/_index_template/${encodeURIComponent(name)}`)
    this.logOp(connectionId, '删除索引模板', name, true)
    return true
  }

  async listAliases(connectionId: string, index?: string): Promise<EsAliasInfo[]> {
    const path = index?.trim() ? `/${encodeURIComponent(index.trim())}/_alias` : '/_alias'
    const res = await this.req<Record<string, { aliases?: Record<string, { is_write_index?: boolean }> }>>(connectionId, 'GET', path)
    const grouped = new Map<string, EsAliasInfo>()
    for (const [idx, info] of Object.entries(res ?? {})) {
      for (const [alias, meta] of Object.entries(info?.aliases ?? {})) {
        const cur = grouped.get(alias) ?? { alias, indices: [], isWriteIndex: false }
        cur.indices.push(idx)
        if (meta?.is_write_index) cur.isWriteIndex = true
        grouped.set(alias, cur)
      }
    }
    return [...grouped.values()].sort((a, b) => a.alias.localeCompare(b.alias))
  }

  async updateAlias(connectionId: string, action: 'add' | 'remove', index: string, alias: string): Promise<boolean> {
    if (!index.trim() || !alias.trim()) throw new Error('索引名与别名不能为空')
    const actions = [{ [action]: { index: index.trim(), alias: alias.trim() } }]
    await this.req(connectionId, 'POST', '/_aliases', { actions })
    this.logOp(connectionId, action === 'add' ? '添加别名' : '移除别名', `${alias.trim()} → ${index.trim()}`, true)
    return true
  }

  async listSnapshotRepos(connectionId: string): Promise<EsSnapshotRepoInfo[]> {
    try {
      const res = await this.req<Record<string, { type?: string; settings?: Record<string, unknown> }>>(connectionId, 'GET', '/_snapshot/_all')
      return Object.entries(res ?? {})
        .map(([name, info]) => ({ name, type: info?.type, settings: info?.settings }))
        .sort((a, b) => a.name.localeCompare(b.name))
    } catch (e) {
      if (/404|repository_missing|missing/.test((e as Error).message)) return []
      throw e
    }
  }

  async createSnapshotRepo(connectionId: string, name: string, bodyText: string): Promise<boolean> {
    if (!name.trim()) throw new Error('仓库名不能为空')
    let body: unknown
    try {
      body = JSON.parse(bodyText)
    } catch (e) {
      throw new Error('仓库配置不是合法 JSON：' + (e as Error).message)
    }
    await this.req(connectionId, 'PUT', `/_snapshot/${encodeURIComponent(name.trim())}`, body)
    this.logOp(connectionId, '创建快照仓库', name.trim(), true)
    return true
  }

  async deleteSnapshotRepo(connectionId: string, name: string): Promise<boolean> {
    await this.req(connectionId, 'DELETE', `/_snapshot/${encodeURIComponent(name)}`)
    this.logOp(connectionId, '删除快照仓库', name, true)
    return true
  }

  async listSnapshots(connectionId: string, repo: string): Promise<EsSnapshotInfo[]> {
    const res = await this.req<{ snapshots?: { snapshot?: string; state?: string; indices?: string[]; start_time_in_millis?: number; end_time_in_millis?: number }[] }>(connectionId, 'GET', `/_snapshot/${encodeURIComponent(repo)}/_all`)
    return (res?.snapshots ?? [])
      .map((s) => ({
        name: String(s.snapshot ?? ''),
        state: s.state,
        indices: s.indices ?? [],
        startTime: s.start_time_in_millis ? new Date(s.start_time_in_millis).toISOString() : null,
        endTime: s.end_time_in_millis ? new Date(s.end_time_in_millis).toISOString() : null
      }))
      .sort((a, b) => (b.startTime ?? '').localeCompare(a.startTime ?? ''))
  }

  async createSnapshot(connectionId: string, repo: string, snapshot: string, opts?: { indices?: string; includeGlobalState?: boolean }): Promise<unknown> {
    if (!snapshot.trim()) throw new Error('快照名不能为空')
    const body = { indices: opts?.indices?.trim() || '*', include_global_state: !!opts?.includeGlobalState }
    const res = await this.req(connectionId, 'PUT', `/_snapshot/${encodeURIComponent(repo)}/${encodeURIComponent(snapshot.trim())}?wait_for_completion=true`, body)
    this.logOp(connectionId, '创建快照', `${repo}/${snapshot.trim()}`, true)
    return res
  }

  async restoreSnapshot(connectionId: string, repo: string, snapshot: string, opts?: { indices?: string; renamePattern?: string; renameReplacement?: string }): Promise<unknown> {
    const body: Record<string, unknown> = {}
    if (opts?.indices?.trim()) body.indices = opts.indices.trim()
    if (opts?.renamePattern?.trim()) {
      body.rename_pattern = opts.renamePattern.trim()
      body.rename_replacement = opts.renameReplacement ?? ''
    }
    const res = await this.req(connectionId, 'POST', `/_snapshot/${encodeURIComponent(repo)}/${encodeURIComponent(snapshot)}/_restore?wait_for_completion=true`, body)
    this.logOp(connectionId, '恢复快照', `${repo}/${snapshot}`, true)
    return res
  }

  async reindex(connectionId: string, sourceIndex: string, destIndex: string, queryText?: string): Promise<Record<string, unknown>> {
    if (!sourceIndex.trim() || !destIndex.trim()) throw new Error('源索引与目标索引不能为空')
    if (sourceIndex.trim() === destIndex.trim()) throw new Error('源索引与目标索引不能相同')
    const source: Record<string, unknown> = { index: sourceIndex.trim() }
    if (queryText?.trim()) {
      try {
        source.query = JSON.parse(queryText)
      } catch (e) {
        throw new Error('查询条件不是合法 JSON：' + (e as Error).message)
      }
    }
    const res = await this.req<Record<string, unknown>>(connectionId, 'POST', '/_reindex?refresh=true', { source, dest: { index: destIndex.trim() } })
    this.logOp(connectionId, 'Reindex', `${sourceIndex.trim()} → ${destIndex.trim()}`, true)
    return res
  }

  /** 读取索引 Mapping 中的全部字段路径（用于 DSL 编辑器字段补全） */
  async getFields(connectionId: string, index: string): Promise<{ name: string; type: string }[]> {
    if (!index.trim()) return []
    let detail: EsIndexDetail
    try {
      detail = await this.getIndexDetail(connectionId, index.trim())
    } catch {
      return []
    }
    const mappings = (detail.mappings ?? {}) as { properties?: Record<string, unknown> }
    const out: { name: string; type: string }[] = []
    const walk = (props: Record<string, unknown> | undefined, prefix: string, depth: number): void => {
      if (!props || depth > 8) return
      for (const [name, raw] of Object.entries(props)) {
        const prop = (raw ?? {}) as { type?: string; properties?: Record<string, unknown>; fields?: Record<string, { type?: string }> }
        const full = prefix ? `${prefix}.${name}` : name
        out.push({ name: full, type: prop.type || (prop.properties ? 'object' : '') })
        if (prop.properties) walk(prop.properties, full, depth + 1)
        if (prop.fields) {
          for (const [sub, meta] of Object.entries(prop.fields)) out.push({ name: `${full}.${sub}`, type: meta?.type ?? '' })
        }
      }
    }
    walk(mappings.properties, '', 0)
    return out.slice(0, 800)
  }

  /** 原始 REST 请求（AI 工具 es.request 使用） */
  async rawRequest(connectionId: string, method: string, path: string, body?: unknown): Promise<unknown> {
    const client = await this.getClient(connectionId)
    return client.transport.request({ method: method.toUpperCase() as never, path, body } as never)
  }

  private logOp(connectionId: string, action: string, target: string, confirmed: boolean): void {
    const conn = this.conns.get(connectionId)
    this.opLog.log({ module: 'elasticsearch', connectionId, connectionName: conn?.name ?? null, environment: null, action, target, result: 'success', aiGenerated: false, userConfirmed: confirmed })
  }
}

export function normalizeSearchResponse(res: Record<string, unknown>): EsSearchResult {
  const hitsObj = (res.hits ?? {}) as { total?: number | { value: number; relation?: string }; hits?: Record<string, unknown>[]; max_score?: number }
  let total: number | null = null
  let totalRelation: string | undefined
  if (typeof hitsObj.total === 'number') {
    total = hitsObj.total
  } else if (hitsObj.total && typeof hitsObj.total === 'object') {
    total = hitsObj.total.value
    totalRelation = hitsObj.total.relation
  }
  return {
    took: Number(res.took ?? 0),
    timedOut: !!res.timed_out,
    total,
    totalRelation,
    hits: (hitsObj.hits ?? []).map((h) => ({
      _index: String(h._index ?? ''),
      _id: String(h._id ?? ''),
      _score: h._score === null || h._score === undefined ? null : Number(h._score),
      _source: (h._source as Record<string, unknown>) ?? null,
      highlight: h.highlight as Record<string, unknown> | undefined,
      sort: h.sort as unknown[] | undefined
    })),
    aggregations: res.aggregations as Record<string, unknown> | undefined,
    raw: res
  }
}

function isNotFound(e: unknown): boolean {
  const err = e as { statusCode?: number; meta?: { statusCode?: number }; message?: string }
  return err?.statusCode === 404 || err?.meta?.statusCode === 404 || /404|index_not_found/.test(err?.message ?? '')
}

export function describeEsError(e: unknown): string {
  const err = e as { meta?: { statusCode?: number; body?: { error?: { type?: string; reason?: string; root_cause?: { reason?: string }[] } } }; message?: string }
  const body = err?.meta?.body?.error
  if (body) {
    const status = err?.meta?.statusCode
    const reason = body.root_cause?.[0]?.reason || body.reason || body.type || ''
    return `Elasticsearch 错误${status ? ` (${status})` : ''}: ${body.type ? body.type + ' - ' : ''}${reason}`
  }
  return err?.message || String(e)
}