import { spawn, type ChildProcess } from 'child_process'
import http from 'http'
import { randomUUID } from 'crypto'
import type { McpServerConfig, McpToolInfo, McpCallResult } from '../../../shared/types'
import type { McpServerStore as McpServerStoreType } from '../ai/aiMetaService'
import type { SettingsService } from '../settingsService'
import type { FileLogger } from '../../infrastructure/fileLogger'

// ============================================================================
// MCP Client：连接外部 MCP Server（stdio / Streamable HTTP）
// ============================================================================

interface PendingRequest {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface JsonRpcMessage {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

class StdioConn {
  private proc: ChildProcess
  private pending = new Map<number, PendingRequest>()
  private nextId = 1
  private buffer = ''
  private dead = false

  constructor(cfg: McpServerConfig, private logger: FileLogger) {
    if (!cfg.command) throw new Error('缺少启动命令')
    this.proc = spawn(cfg.command, cfg.args ?? [], {
      env: { ...process.env, ...(cfg.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32'
    })
    this.proc.stdout?.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8')
      const lines = this.buffer.split(/\r?\n/)
      this.buffer = lines.pop() ?? ''
      for (const line of lines) {
        const t = line.trim()
        if (!t) continue
        let msg: JsonRpcMessage
        try {
          msg = JSON.parse(t) as JsonRpcMessage
        } catch {
          continue
        }
        if (msg.id !== undefined && msg.id !== null) {
          const p = this.pending.get(Number(msg.id))
          if (!p) continue
          this.pending.delete(Number(msg.id))
          clearTimeout(p.timer)
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)))
          else p.resolve(msg.result)
        }
      }
    })
    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.logger.warn('mcp', `stdio stderr: ${chunk.toString('utf8').slice(0, 300)}`)
    })
    this.proc.on('error', (err) => {
      this.dead = true
      this.rejectAll(new Error(`MCP 进程启动失败：${err.message}`))
    })
    this.proc.on('exit', (code) => {
      this.dead = true
      this.rejectAll(new Error(`MCP 进程已退出（code ${code ?? 'null'}）`))
    })
  }

  private rejectAll(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }

  async request(method: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<unknown> {
    if (this.dead) throw new Error('MCP 进程不可用')
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP 请求超时：${method}`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.proc.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      } catch (e) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e as Error)
      }
    })
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    if (this.dead) return
    try {
      this.proc.stdin?.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    } catch {
      /* ignore */
    }
  }

  close(): void {
    this.dead = true
    this.rejectAll(new Error('MCP 连接已关闭'))
    try {
      this.proc.kill()
    } catch {
      /* ignore */
    }
  }
}

class HttpConn {
  private sessionId: string | null = null
  private nextId = 1

  close(): void {
    this.sessionId = null
  }

  constructor(private cfg: McpServerConfig) {
    if (!cfg.url) throw new Error('缺少 MCP HTTP URL')
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.cfg.headers ?? {}),
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
      ...extra
    }
  }

  async request(method: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<unknown> {
    const id = this.nextId++
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(this.cfg.url!, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: ctrl.signal
      })
      const sid = res.headers.get('mcp-session-id')
      if (sid) this.sessionId = sid
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`MCP HTTP ${res.status}：${text.slice(0, 300)}`)
      }
      const ct = res.headers.get('content-type') ?? ''
      if (ct.includes('text/event-stream')) {
        const text = await res.text()
        let found: JsonRpcMessage | null = null
        let dataLines: string[] = []
        const flush = (): void => {
          if (dataLines.length === 0) return
          try {
            const msg = JSON.parse(dataLines.join('\n')) as JsonRpcMessage
            if (msg.id === id || (found === null && (msg.result !== undefined || msg.error))) found = msg
          } catch {
            /* ignore */
          }
          dataLines = []
        }
        for (const line of text.split(/\r?\n/)) {
          if (line === '') flush()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
        }
        flush()
        if (!found) throw new Error(`MCP 响应中未找到结果：${method}`)
        const msg = found as JsonRpcMessage
        if (msg.error) throw new Error(msg.error.message || JSON.stringify(msg.error))
        return msg.result
      }
      const text = await res.text()
      if (!text.trim()) return null
      let parsed: JsonRpcMessage | JsonRpcMessage[]
      try {
        parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[]
      } catch {
        throw new Error('MCP HTTP 响应不是合法 JSON')
      }
      const msg = Array.isArray(parsed) ? (parsed.find((m) => m.id === id) ?? parsed[0]) : parsed
      if (!msg) return null
      if (msg.error) throw new Error(msg.error.message || JSON.stringify(msg.error))
      return msg.result
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error(`MCP 请求超时：${method}`)
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  async notify(method: string, params: Record<string, unknown> = {}): Promise<void> {
    try {
      const res = await fetch(this.cfg.url!, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: '2.0', method, params })
      })
      const sid = res.headers.get('mcp-session-id')
      if (sid) this.sessionId = sid
      await res.text().catch(() => '')
    } catch {
      /* 通知失败不阻断主流程 */
    }
  }
}

interface ClientEntry {
  server: McpServerConfig
  conn: StdioConn | HttpConn
  ready: Promise<{ tools: { name: string; description?: string; inputSchema?: Record<string, unknown> }[] }>
}

export class McpClientManager {
  private clients = new Map<string, ClientEntry>()
  private agentToolMap = new Map<string, { serverId: string; toolName: string; serverName: string }>()
  private agentToolsCache: { name: string; description: string; inputSchema: Record<string, unknown> }[] = []

  constructor(
    private servers: McpServerStoreType,
    private logger: FileLogger
  ) {}

  private sanitize(name: string): string {
    return name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)
  }

  private async ensure(server: McpServerConfig): Promise<ClientEntry> {
    const existing = this.clients.get(server.id)
    if (existing) return existing
    const conn = server.transport === 'http' ? new HttpConn(server) : new StdioConn(server, this.logger)
    const ready = (async () => {
      await conn.request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'developer-workbench', version: '1.0.0' }
      })
      await conn.notify('notifications/initialized', {})
      const res = (await conn.request('tools/list', {})) as { tools?: { name: string; description?: string; inputSchema?: Record<string, unknown> }[] } | null
      return { tools: res?.tools ?? [] }
    })()
    const entry: ClientEntry = { server, conn, ready }
    this.clients.set(server.id, entry)
    ready.catch(() => {
      // 初始化失败时移除缓存，便于下次重试
      if (this.clients.get(server.id) === entry) {
        this.clients.delete(server.id)
        conn.close()
      }
    })
    return entry
  }

  async listTools(serverId: string): Promise<McpToolInfo[]> {
    const server = this.servers.get(serverId)
    if (!server) throw new Error('MCP 服务器不存在')
    const entry = await this.ensure(server)
    const { tools } = await entry.ready
    return tools.map((t) => ({ serverId: server.id, serverName: server.name, name: t.name, description: t.description, inputSchema: t.inputSchema }))
  }

  async callTool(serverId: string, name: string, args: Record<string, unknown>): Promise<McpCallResult> {
    const start = performance.now()
    try {
      const server = this.servers.get(serverId)
      if (!server) throw new Error('MCP 服务器不存在')
      const entry = await this.ensure(server)
      await entry.ready
      const res = (await entry.conn.request('tools/call', { name, arguments: args ?? {} }, 120000)) as { content?: unknown; isError?: boolean } | null
      const content = res?.content ?? null
      return { ok: !res?.isError, content, durationMs: Math.round(performance.now() - start) }
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e), durationMs: Math.round(performance.now() - start) }
    }
  }

  /** 把所有已启用 MCP Server 的工具转换为 Agent 可调用工具（缓存映射） */
  async getAgentTools(): Promise<{ tools: { name: string; description: string; inputSchema: Record<string, unknown> }[]; errors: string[] }> {
    const out: { name: string; description: string; inputSchema: Record<string, unknown> }[] = []
    const errors: string[] = []
    const map = new Map<string, { serverId: string; toolName: string; serverName: string }>()
    const enabled = this.servers.list().filter((s) => s.enabled)
    for (const server of enabled) {
      try {
        const tools = await this.listTools(server.id)
        for (const t of tools) {
          let agentName = `mcp_${this.sanitize(server.name)}_${this.sanitize(t.name)}`
          let n = 1
          while (map.has(agentName)) agentName = `${agentName}_${n++}`
          while (agentName.length > 64) agentName = agentName.slice(0, 60)
          map.set(agentName, { serverId: server.id, toolName: t.name, serverName: server.name })
          out.push({
            name: agentName,
            description: `[MCP ${server.name}] ${t.description || t.name}（调用前需用户确认）`,
            inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} }
          })
        }
      } catch (e) {
        errors.push(`MCP 服务器「${server.name}」连接失败：${(e as Error).message || String(e)}`)
      }
    }
    this.agentToolMap = map
    this.agentToolsCache = out
    return { tools: out, errors }
  }

  hasAgentTool(agentToolName: string): boolean {
    return this.agentToolMap.has(agentToolName) || this.agentToolsCache.some((t) => t.name === agentToolName)
  }

  async callAgentTool(agentToolName: string, args: Record<string, unknown>): Promise<McpCallResult> {
    let mapping = this.agentToolMap.get(agentToolName)
    if (!mapping) {
      await this.getAgentTools()
      mapping = this.agentToolMap.get(agentToolName)
    }
    if (!mapping) return { ok: false, error: `未找到 MCP 工具：${agentToolName}` }
    return this.callTool(mapping.serverId, mapping.toolName, args)
  }

  reset(serverId?: string): void {
    const ids = serverId ? [serverId] : [...this.clients.keys()]
    for (const id of ids) {
      const entry = this.clients.get(id)
      if (entry) {
        try {
          entry.conn.close()
        } catch {
          /* ignore */
        }
      }
      this.clients.delete(id)
    }
    this.agentToolMap.clear()
    this.agentToolsCache = []
  }

  closeAll(): void {
    this.reset()
  }
}

// ============================================================================
// MCP Server：把工作台只读能力开放给 Claude Code / Cursor 等外部工具
// ============================================================================

export interface McpServerDeps {
  conns: {
    list(): import('../../../shared/types').Connection[]
    get(id: string): import('../../../shared/types').Connection | undefined
  }
  envs: { get(id: string | null | undefined): import('../../../shared/types').Environment | undefined }
  dbService: {
    queryReadOnly(connectionId: string, sql: string): Promise<unknown>
    buildSchemaContext(connectionId: string, database?: string, maxTables?: number, question?:string): Promise<import('../../../shared/types').SchemaContext>
  }
  redis: { executeCommand(connectionId: string, command: string, confirmed: boolean, aiGenerated?: boolean): Promise<{ ok: boolean; formatted?: string; error?: string; needsConfirm?: boolean; confirmReason?: string }> }
  es: { executeDsl(req: { connectionId: string; index?: string; dsl: string; page?: number; pageSize?: number }): Promise<{ total?: number | null; took?: number; hits: unknown[] }> }
  opLog: { list(query?: { limit?: number }): unknown[] }
  settings: SettingsService
  logger: FileLogger
}

const MCP_SERVER_TOOLS = [
  {
    name: 'db_list_connections',
    description: '列出工作台中已保存的数据库 / Redis / Elasticsearch / SSH 连接（不包含任何密码或密钥）。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'db_semantics',
    description: '按问题检索可共享的业务词、关联路径、过滤规则和版本。只读，不执行 SQL。',
    inputSchema: {type:'object',properties:{connectionId:{type:'string'},database:{type:'string'},question:{type:'string'}},required:['connectionId','question']}
  },
  {
    name: 'db_schema',
    description: '读取指定数据库连接的表结构（Schema 上下文，只读）。',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' }, database: { type: 'string' } }, required: ['connectionId'] }
  },
  {
    name: 'db_query',
    description: '在指定数据库连接上执行只读 SQL 查询（仅允许 SELECT / SHOW / DESCRIBE / EXPLAIN，非跨库）。',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' }, sql: { type: 'string' }, database: { type: 'string' } }, required: ['connectionId', 'sql'] }
  },
  {
    name: 'redis_command',
    description: '在指定 Redis 连接上执行只读命令（GET / MGET / SCAN / TTL / TYPE / HGETALL 等；写命令与危险命令会被拒绝）。',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' }, command: { type: 'string' } }, required: ['connectionId', 'command'] }
  },
  {
    name: 'es_search',
    description: '在 Elasticsearch 指定索引上执行搜索 DSL（只读）。',
    inputSchema: { type: 'object', properties: { connectionId: { type: 'string' }, index: { type: 'string' }, dsl: { type: 'object' }, size: { type: 'number' } }, required: ['connectionId', 'index'] }
  },
  {
    name: 'recent_logs',
    description: '读取工作台最近的操作日志（审计记录）。',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } }
  },
  {
    name: 'http_get',
    description: '发起只读 HTTP GET 请求（用于检查接口状态，10 秒超时）。',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }
  }
]

export class McpHttpServer {
  private server: http.Server | null = null
  private running = false
  private port = 0
  private token = ''
  private sessionId = randomUUID()
  private lastError = ''

  constructor(private deps: McpServerDeps) {}

  status(): { running: boolean; port: number; url: string; token: string; error?: string } {
    return { running: this.running, port: this.port, url: this.running ? `http://127.0.0.1:${this.port}/mcp` : '', token: this.token, error: this.lastError || undefined }
  }

  async apply(): Promise<void> {
    await this.stop()
    const settings = this.deps.settings.get()
    if (!settings.mcpServerEnabled) return
    let token = settings.mcpServerToken?.trim() || ''
    if (!token) {
      token = randomUUID().replace(/-/g, '')
      this.deps.settings.update({ mcpServerToken: token })
    }
    this.token = token
    this.port = Math.min(65535, Math.max(1024, Number(settings.mcpServerPort) || 3927))
    this.sessionId = randomUUID()
    this.lastError = ''
    const server = http.createServer((req, res) => {
      void this.handleHttp(req, res)
    })
    await new Promise<void>((resolve) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        this.lastError = e.code === 'EADDRINUSE' ? `端口 ${this.port} 已被占用` : e.message
        this.deps.logger.warn('mcp', `MCP Server 启动失败：${this.lastError}`)
        resolve()
      })
      server.listen(this.port, '127.0.0.1', () => {
        this.running = true
        this.deps.logger.info('mcp', `MCP Server 已启动：http://127.0.0.1:${this.port}/mcp`)
        resolve()
      })
    })
    if (!this.running) {
      try {
        server.close()
      } catch {
        /* ignore */
      }
      return
    }
    this.server = server
  }

  async stop(): Promise<void> {
    this.running = false
    const s = this.server
    this.server = null
    if (s) {
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) })
    res.end(text)
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      this.sendJson(res, 405, { error: 'Method Not Allowed：请使用 POST /mcp（Streamable HTTP）' })
      return
    }
    const auth = String(req.headers.authorization ?? '')
    const tokenOk = !this.token || auth === `Bearer ${this.token}` || req.headers['x-mcp-token'] === this.token
    if (!tokenOk) {
      this.sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized：缺少或错误的 MCP Token' } })
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > 2 * 1024 * 1024) {
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      void (async () => {
        let msg: JsonRpcMessage
        try {
          msg = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpcMessage
        } catch {
          this.sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
          return
        }
        try {
          const reply = await this.dispatch(msg)
          if (reply === null) {
            res.writeHead(202, { 'Mcp-Session-Id': this.sessionId })
            res.end()
            return
          }
          res.setHeader('Mcp-Session-Id', this.sessionId)
          this.sendJson(res, 200, reply)
        } catch (e) {
          this.sendJson(res, 200, { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: (e as Error).message || String(e) } })
        }
      })()
    })
  }

  private async dispatch(msg: JsonRpcMessage): Promise<Record<string, unknown> | null> {
    if (!msg || msg.jsonrpc !== '2.0' || !msg.method) {
      return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }
    }
    const isNotification = msg.id === undefined || msg.id === null
    if (isNotification) return null
    const base = { jsonrpc: '2.0', id: msg.id }
    switch (msg.method) {
      case 'initialize':
        return { ...base, result: { protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'developer-workbench', version: '1.0.0' }, instructions: 'Developer Workbench 只读工具集：可用于查询工作台保存的数据库 Schema / 只读 SQL、Redis 只读命令、ES 搜索、最近操作日志。' } }
      case 'ping':
        return { ...base, result: {} }
      case 'tools/list':
        return { ...base, result: { tools: MCP_SERVER_TOOLS } }
      case 'tools/call': {
        const params = msg.params ?? {}
        const name = String(params.name ?? '')
        const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>
        try {
          const text = await this.callTool(name, args)
          return { ...base, result: { content: [{ type: 'text', text }], isError: false } }
        } catch (e) {
          return { ...base, result: { content: [{ type: 'text', text: `错误：${(e as Error).message || String(e)}` }], isError: true } }
        }
      }
      default:
        return { ...base, error: { code: -32601, message: `Method not found: ${msg.method}` } }
    }
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const clip = (v: unknown, max = 40000): string => {
      const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2)
      return s.length > max ? s.slice(0, max) + '\n…[已截断]' : s
    }
    switch (name) {
      case 'db_list_connections':
        return clip(
          this.deps.conns.list().map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
            host: c.config.host,
            port: c.config.port,
            database: c.config.database,
            environment: this.deps.envs.get(c.environmentId)?.name
          }))
        )
      case 'db_semantics': {
        const question=String(args.question??'').trim().slice(0,1000)
        if(!question||!args.connectionId)throw Error('connectionId and question required')
        const result=await this.deps.dbService.buildSchemaContext(String(args.connectionId),typeof args.database==='string'?args.database:undefined,12,question)
        return clip(result)
      }
      case 'db_schema': {
        const id = String(args.connectionId ?? '')
        const sc = await this.deps.dbService.buildSchemaContext(id, typeof args.database === 'string' ? args.database : undefined, 20)
        return clip(sc.text)
      }
      case 'db_query': {
        const id = String(args.connectionId ?? '')
        const sql = String(args.sql ?? '')
        if (!id || !sql.trim()) throw new Error('缺少 connectionId 或 sql')
        const result = await this.deps.dbService.queryReadOnly(id, sql)
        return clip(result)
      }
      case 'redis_command': {
        const id = String(args.connectionId ?? '')
        const command = String(args.command ?? '').trim()
        if (!id || !command) throw new Error('缺少 connectionId 或 command')
        const { classifyRedisCommand } = await import('../permissionManager')
        const risk = classifyRedisCommand(command)
        if (risk.requiresConfirm) throw new Error(`MCP 只读模式拒绝执行该命令：${risk.reasons.join('；') || '非安全命令'}`)
        const res = await this.deps.redis.executeCommand(id, command, false, false)
        if (!res.ok) throw new Error(res.error || 'Redis 命令执行失败')
        return clip(res.formatted ?? res.error ?? '')
      }
      case 'es_search': {
        const id = String(args.connectionId ?? '')
        const index = String(args.index ?? '')
        if (!id || !index) throw new Error('缺少 connectionId 或 index')
        const dsl = args.dsl && typeof args.dsl === 'object' ? args.dsl : { query: { match_all: {} } }
        const res = await this.deps.es.executeDsl({ connectionId: id, index, dsl: JSON.stringify(dsl), page: 1, pageSize: Math.min(100, Math.max(1, Number(args.size) || 20)) })
        return clip({ total: res.total, took: res.took, hits: res.hits.slice(0, 20) })
      }
      case 'recent_logs': {
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50))
        return clip(this.deps.opLog.list({ limit }))
      }
      case 'http_get': {
        const url = String(args.url ?? '')
        if (!/^https?:\/\//i.test(url)) throw new Error('仅支持 http/https URL')
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 10000)
        try {
          const r = await fetch(url, { method: 'GET', signal: ctrl.signal })
          const text = await r.text()
          return clip(`HTTP ${r.status} ${r.statusText}\n${text.slice(0, 20000)}`)
        } finally {
          clearTimeout(timer)
        }
      }
      default:
        throw new Error(`未知工具：${name}`)
    }
  }
}
