import { Redis, Cluster } from 'ioredis'
import type { Connection, ConnectionTestResult, RedisCommandResult, RedisKeyDetail, RedisKeyInfo, RedisScanResult, RedisValuePayload } from '../../shared/types'
import type { ConnectionManager, OperationLogger } from './coreStores'
import type { HistoryStore } from './aiProviderService'
import type { TunnelManager } from './tunnelManager'
import { SshHostKeyError } from './ssh/sshClient'
import { classifyRedisCommand, parseRedisCommandLine } from './permissionManager'
import type { SettingsService } from './settingsService'
import type { FileLogger } from '../infrastructure/fileLogger'

type RedisClient = Redis | Cluster

const MAX_LIST = 500
const MAX_SET = 1000
const MAX_ZSET = 1000
const MAX_STREAM = 100

export class RedisService {
  private clients = new Map<string, RedisClient>()

  constructor(
    private conns: ConnectionManager,
    private tunnels: TunnelManager,
    private settings: SettingsService,
    private history: HistoryStore,
    private opLog: OperationLogger,
    private logger: FileLogger
  ) {}

  private buildClient(connection: Connection, secrets: Record<string, string>, hostOverride?: string, portOverride?: number): RedisClient {
    const c = connection.config
    const host = hostOverride || c.host || '127.0.0.1'
    const port = portOverride || c.port || 6379
    const baseOptions = {
      password: secrets.password || undefined,
      username: c.aclUsername || undefined,
      db: c.redisMode === 'cluster' ? undefined : c.db ?? 0,
      tls: c.tls ? { rejectUnauthorized: false } : undefined,
      connectTimeout: c.timeoutMs || 10000,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times: number): number | null => (times > 2 ? null : 300)
    }
    const mode = c.redisMode || 'standalone'
    if (mode === 'sentinel') {
      return new Redis({
        sentinels: (c.sentinels || []).map((s) => ({ host: s.host, port: s.port })),
        name: c.sentinelName || 'mymaster',
        sentinelPassword: secrets.sentinelPassword || undefined,
        ...baseOptions
      })
    }
    if (mode === 'cluster') {
      const nodes = (c.sentinels || []).map((s) => ({ host: s.host, port: s.port }))
      return new Cluster(nodes.length ? nodes : [{ host, port }], {
        redisOptions: {
          password: secrets.password || undefined,
          username: c.aclUsername || undefined,
          tls: c.tls ? { rejectUnauthorized: false } : undefined,
          connectTimeout: c.timeoutMs || 10000,
          maxRetriesPerRequest: 1
        },
        clusterRetryStrategy: (times: number): number | null => (times > 2 ? null : 300),
        enableOfflineQueue: false
      })
    }
    return new Redis({ host, port, ...baseOptions })
  }

  async getClient(connectionId: string): Promise<RedisClient> {
    const cached = this.clients.get(connectionId)
    if (cached) return cached
    const cws = this.conns.getWithSecrets(connectionId)
    if (!cws) throw new Error('连接不存在')
    let host = cws.connection.config.host
    let port = cws.connection.config.port
    if (cws.connection.config.sshTunnel?.enabled && host && port) {
      const ep = await this.tunnels.ensure(`redis:${connectionId}`, cws.connection, cws.secrets, host, port)
      host = ep.host
      port = ep.port
    }
    const client = this.buildClient(cws.connection, cws.secrets, host, port)
    client.on('error', (err: Error) => {
      this.logger.warn('redis', `连接 ${connectionId} 错误: ${err.message}`)
    })
    try {
      await client.connect()
      await client.ping()
    } catch (e) {
      try {
        client.disconnect()
      } catch {
        /* ignore */
      }
      throw e
    }
    this.clients.set(connectionId, client)
    return client
  }

  async invalidate(connectionId: string): Promise<void> {
    const c = this.clients.get(connectionId)
    if (!c) return
    this.clients.delete(connectionId)
    try {
      c.disconnect()
    } catch {
      /* ignore */
    }
    this.tunnels.close(`redis:${connectionId}`)
  }

  disconnectAll(): void {
    for (const id of [...this.clients.keys()]) void this.invalidate(id)
  }

  async testConnection(connection: Connection, secrets: Record<string, string>, tempKey = `test:${Date.now()}:${Math.random()}`): Promise<ConnectionTestResult> {
    const start = performance.now()
    let client: RedisClient | null = null
    let tunnelKey = ''
    try {
      const c = connection.config
      let host = c.host
      let port = c.port
      if (c.sshTunnel?.enabled && host && port) {
        tunnelKey = `redis:${tempKey}`
        const ep = await this.tunnels.ensure(tunnelKey, { ...connection, id: tempKey }, secrets, host, port)
        host = ep.host
        port = ep.port
      }
      client = this.buildClient(connection, secrets, host, port)
      client.on('error', () => undefined)
      await client.connect()
      await client.ping()
      let serverVersion = ''
      try {
        const info = await client.info('server')
        const m = info.match(/redis_version:([^\r\n]+)/)
        serverVersion = m ? `Redis ${m[1]}` : ''
      } catch {
        /* ignore */
      }
      return { ok: true, message: '连接成功', latencyMs: Math.round(performance.now() - start), serverVersion }
    } catch (e) {
      if (e instanceof SshHostKeyError) {
        return { ok: false, message: e.message, hostKey: { host: e.host, port: e.port, fingerprint: e.fingerprint, reason: e.reason, previous: e.previous } }
      }
      return { ok: false, message: (e as Error).message || String(e) }
    } finally {
      try {
        client?.disconnect()
      } catch {
        /* ignore */
      }
      if (tunnelKey) this.tunnels.close(tunnelKey)
    }
  }

  /** 分页扫描 Key（优先 SCAN，不使用 KEYS *） */
  async scan(connectionId: string, opts: { pattern?: string; cursor?: string; count?: number; type?: string }): Promise<RedisScanResult> {
    const client = await this.getClient(connectionId)
    const start = performance.now()
    const pattern = opts.pattern?.trim() || '*'
    const count = Math.min(Math.max(opts.count ?? 300, 10), 2000)
    const cursor = opts.cursor || '0'
    const args: (string | number)[] = [cursor, 'MATCH', pattern, 'COUNT', count]
    if (opts.type) args.push('TYPE', opts.type)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scanFn = (client as any).scan.bind(client) as (...a: (string | number)[]) => Promise<[string, string[]]>
    const [nextCursor, keys] = await scanFn(...args)
    const list: RedisKeyInfo[] = []
    if (keys.length > 0) {
      const pipeline = client.pipeline()
      for (const k of keys) {
        pipeline.type(k)
        pipeline.ttl(k)
      }
      const results = await pipeline.exec()
      keys.forEach((k, i) => {
        const typeRes = results?.[i * 2]
        const ttlRes = results?.[i * 2 + 1]
        list.push({
          key: k,
          type: typeRes && !typeRes[0] ? String(typeRes[1]) : 'unknown',
          ttl: ttlRes && !ttlRes[0] ? Number(ttlRes[1]) : -1
        })
      })
    }
    return { cursor: String(nextCursor), keys: list, done: String(nextCursor) === '0', durationMs: Math.round(performance.now() - start) }
  }

  async keyspace(connectionId: string): Promise<{ db: string; keys: number; expires: number }[]> {
    const client = await this.getClient(connectionId)
    const info = await client.info('keyspace')
    const out: { db: string; keys: number; expires: number }[] = []
    for (const line of info.split(/\r?\n/)) {
      const m = line.match(/^(db\d+):keys=(\d+),expires=(\d+)/)
      if (m) out.push({ db: m[1], keys: Number(m[2]), expires: Number(m[3]) })
    }
    return out
  }

  async dbsize(connectionId: string): Promise<number> {
    const client = await this.getClient(connectionId)
    return client.dbsize()
  }

  async getKey(connectionId: string, key: string): Promise<RedisKeyDetail> {
    const client = await this.getClient(connectionId)
    const type = await client.type(key)
    if (type === 'none') throw new Error('Key 不存在或已过期')
    const ttl = await client.ttl(key)
    let value: RedisValuePayload = { kind: 'none' }
    let truncated = false
    let size: number | undefined
    try {
      const mem = await (client as Redis).memory('USAGE', key)
      if (typeof mem === 'number') size = mem
    } catch {
      /* ignore */
    }
    switch (type) {
      case 'string':
        value = { kind: 'string', value: (await client.get(key)) ?? '' }
        break
      case 'hash': {
        const obj = await client.hgetall(key)
        value = { kind: 'hash', entries: Object.entries(obj).map(([field, v]) => ({ field, value: v })) }
        break
      }
      case 'list': {
        const len = await client.llen(key)
        const items = await client.lrange(key, 0, MAX_LIST - 1)
        truncated = len > MAX_LIST
        value = { kind: 'list', items }
        break
      }
      case 'set': {
        const card = await client.scard(key)
        let members: string[] = []
        if (card > MAX_SET) {
          const [next, batch] = await client.sscan(key, '0', 'COUNT', MAX_SET)
          void next
          members = batch
          truncated = card > members.length
        } else {
          members = await client.smembers(key)
        }
        value = { kind: 'set', members }
        break
      }
      case 'zset': {
        const card = await client.zcard(key)
        const flat = await client.zrange(key, 0, MAX_ZSET - 1, 'WITHSCORES')
        const members: { member: string; score: number }[] = []
        for (let i = 0; i + 1 < flat.length; i += 2) members.push({ member: flat[i], score: Number(flat[i + 1]) })
        truncated = card > MAX_ZSET
        value = { kind: 'zset', members }
        break
      }
      case 'stream': {
        const entries = (await client.xrange(key, '-', '+', 'COUNT', MAX_STREAM)) as [string, string[]][]
        value = {
          kind: 'stream',
          entries: entries.map(([id, flat]) => {
            const fields: [string, string][] = []
            for (let i = 0; i + 1 < flat.length; i += 2) fields.push([flat[i], flat[i + 1]])
            return { id, fields }
          })
        }
        break
      }
      default:
        value = { kind: 'none' }
    }
    return { key, type, ttl, value, size, truncated }
  }

  async setString(connectionId: string, key: string, value: string, ttlSeconds?: number): Promise<void> {
    const client = await this.getClient(connectionId)
    if (ttlSeconds && ttlSeconds > 0) await client.set(key, value, 'EX', Math.floor(ttlSeconds))
    else await client.set(key, value)
  }

  async setTtl(connectionId: string, key: string, ttlSeconds: number): Promise<void> {
    const client = await this.getClient(connectionId)
    if (ttlSeconds > 0) await client.expire(key, Math.floor(ttlSeconds))
    else await client.persist(key)
  }

  async deleteKey(connectionId: string, key: string): Promise<number> {
    const client = await this.getClient(connectionId)
    return client.del(key)
  }

  async renameKey(connectionId: string, key: string, newKey: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.rename(key, newKey)
  }

  async hashSet(connectionId: string, key: string, field: string, value: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.hset(key, field, value)
  }

  async hashDel(connectionId: string, key: string, field: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.hdel(key, field)
  }

  async listPush(connectionId: string, key: string, value: string, side: 'left' | 'right'): Promise<void> {
    const client = await this.getClient(connectionId)
    if (side === 'left') await client.lpush(key, value)
    else await client.rpush(key, value)
  }

  async listSet(connectionId: string, key: string, index: number, value: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.lset(key, index, value)
  }

  async listRemove(connectionId: string, key: string, index: number): Promise<void> {
    const client = await this.getClient(connectionId)
    // 用哨兵值替换后按值精确删除一次
    const sentinel = `__WB_DEL_${Date.now()}_${Math.random()}__`
    await client.lset(key, index, sentinel)
    await client.lrem(key, 1, sentinel)
  }

  async setAdd(connectionId: string, key: string, member: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.sadd(key, member)
  }

  async setRemove(connectionId: string, key: string, member: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.srem(key, member)
  }

  async zsetAdd(connectionId: string, key: string, member: string, score: number): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.zadd(key, score, member)
  }

  async zsetRemove(connectionId: string, key: string, member: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.zrem(key, member)
  }

  async streamAdd(connectionId: string, key: string, fields: Record<string, string>): Promise<string> {
    const client = await this.getClient(connectionId)
    const flat: string[] = []
    for (const [k, v] of Object.entries(fields)) flat.push(k, v)
    const id = await client.xadd(key, '*', ...flat)
    return String(id)
  }

  async streamDel(connectionId: string, key: string, id: string): Promise<void> {
    const client = await this.getClient(connectionId)
    await client.xdel(key, id)
  }

  /** 创建新 Key */
  async createKey(connectionId: string, key: string, type: string, value: unknown): Promise<void> {
    const client = await this.getClient(connectionId)
    const exists = await client.exists(key)
    if (exists) throw new Error('Key 已存在')
    switch (type) {
      case 'string':
        await client.set(key, String(value ?? ''))
        break
      case 'hash': {
        const entries = (value as { field: string; value: string }[]) || []
        for (const e of entries) if (e.field) await client.hset(key, e.field, e.value)
        break
      }
      case 'list': {
        const items = (value as string[]) || []
        for (const it of items) await client.rpush(key, it)
        break
      }
      case 'set': {
        const members = (value as string[]) || []
        for (const m of members) await client.sadd(key, m)
        break
      }
      case 'zset': {
        const members = (value as { member: string; score: number }[]) || []
        for (const m of members) await client.zadd(key, m.score, m.member)
        break
      }
      case 'stream': {
        const entries = (value as { fields: [string, string][] }[]) || []
        for (const e of entries) {
          const flat: string[] = []
          for (const [k, v] of e.fields) flat.push(k, v)
          await client.xadd(key, '*', ...flat)
        }
        if (entries.length === 0) {
          // 空 stream：创建一个并删除占位条目，确保 Key 存在
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const id = await (client as any).xadd(key, '*', '_init', '1')
          await client.xdel(key, id)
        }
        break
      }
      default:
        throw new Error(`不支持的 Key 类型：${type}`)
    }
  }

  /** 原始命令执行（危险命令二次确认） */
  /** 执行 Lua 脚本（EVAL）：始终需要用户确认，执行前展示脚本与 KEYS/ARGV */
  async executeScript(connectionId: string, script: string, keys: string[], args: string[], confirmed: boolean, aiGenerated = false): Promise<RedisCommandResult> {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const preview = `EVAL <Lua 脚本 ${script.length} 字符> ${keys.length}${keys.length ? ' ' + keys.join(' ') : ''}${args.length ? ' ' + args.join(' ') : ''}`
    if (!script.trim()) {
      return { id, command: preview, ok: false, value: null, formatted: '', type: 'error', durationMs: 0, error: '脚本为空' }
    }
    const keyList = keys.map((k) => k.trim()).filter(Boolean)
    const argList = args.map((a) => String(a)).filter((a) => a !== '')
    if (!confirmed) {
      return {
        id,
        command: preview,
        ok: false,
        value: null,
        formatted: '',
        type: 'confirm',
        durationMs: 0,
        needsConfirm: true,
        confirmReason: `EVAL 会在 Redis 中原子执行 Lua 脚本（${script.length} 字符，${keyList.length} 个 KEYS，${argList.length} 个 ARGV），可能修改数据或阻塞实例，请确认脚本内容与参数`
      }
    }
    const client = await this.getClient(connectionId)
    const start = performance.now()
    try {
      const result = await (client.call as (...a: unknown[]) => Promise<unknown>)('EVAL', script, String(keyList.length), ...keyList, ...argList)
      const durationMs = Math.round(performance.now() - start)
      const formatted = formatRedisResult(result)
      const type = result === null || result === undefined ? 'nil' : Array.isArray(result) ? 'array' : typeof result
      this.history.addCommandHistory('redis', connectionId, `EVAL (${keys.length} keys) ${keys.join(' ')}`.trim())
      const conn = this.conns.get(connectionId)
      this.opLog.log({
        module: 'redis',
        connectionId,
        connectionName: conn?.name ?? null,
        environment: null,
        action: aiGenerated ? 'AI 生成并执行 Redis Lua 脚本' : '执行 Redis Lua 脚本',
        target: `KEYS=[${keyList.join(', ').slice(0, 120)}]`,
        result: 'success',
        detail: script.slice(0, 300),
        aiGenerated,
        userConfirmed: confirmed
      })
      return { id, command: preview, ok: true, value: normalizeRedisValue(result), formatted, type, durationMs }
    } catch (e) {
      const durationMs = Math.round(performance.now() - start)
      const msg = (e as Error).message || String(e)
      const conn = this.conns.get(connectionId)
      this.opLog.log({
        module: 'redis',
        connectionId,
        connectionName: conn?.name ?? null,
        environment: null,
        action: aiGenerated ? 'AI 生成并执行 Redis Lua 脚本' : '执行 Redis Lua 脚本',
        target: `KEYS=[${keyList.join(', ').slice(0, 120)}]`,
        result: 'failure',
        detail: msg.slice(0, 300),
        aiGenerated,
        userConfirmed: confirmed
      })
      return { id, command: preview, ok: false, value: null, formatted: '', type: 'error', durationMs, error: msg }
    }
  }

  async executeCommand(connectionId: string, commandLine: string, confirmed: boolean, aiGenerated = false): Promise<RedisCommandResult> {
    const args = parseRedisCommandLine(commandLine.trim())
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    if (args.length === 0) {
      return { id, command: commandLine, ok: false, value: null, formatted: '', type: 'error', durationMs: 0, error: '命令为空' }
    }
    const cmd = args[0].toUpperCase()
    const risk = classifyRedisCommand(commandLine)
    if (risk.requiresConfirm && !confirmed) {
      return { id, command: commandLine, ok: false, value: null, formatted: '', type: 'confirm', durationMs: 0, needsConfirm: true, confirmReason: risk.reasons.join('；') || '危险命令需要二次确认' }
    }
    const client = await this.getClient(connectionId)
    const start = performance.now()
    try {
      let result: unknown
      if (args.length === 1) result = await client.call(cmd)
      else result = await (client.call as (...a: unknown[]) => Promise<unknown>)(cmd, ...args.slice(1))
      const durationMs = Math.round(performance.now() - start)
      const formatted = formatRedisResult(result)
      const type = result === null || result === undefined ? 'nil' : Array.isArray(result) ? 'array' : typeof result
      this.history.addCommandHistory('redis', connectionId, commandLine)
      const conn = this.conns.get(connectionId)
      const env = conn?.environmentId ? this.settings.get() && undefined : undefined
      void env
      if (risk.risk !== 'safe') {
        this.opLog.log({
          module: 'redis',
          connectionId,
          connectionName: conn?.name ?? null,
          environment: null,
          action: aiGenerated ? 'AI 生成 Redis 命令' : '执行 Redis 命令',
          target: cmd,
          result: 'success',
          detail: commandLine.slice(0, 300),
          aiGenerated,
          userConfirmed: confirmed
        })
      }
      return { id, command: commandLine, ok: true, value: normalizeRedisValue(result), formatted, type, durationMs }
    } catch (e) {
      const durationMs = Math.round(performance.now() - start)
      const msg = (e as Error).message || String(e)
      this.history.addCommandHistory('redis', connectionId, commandLine)
      return { id, command: commandLine, ok: false, value: null, formatted: '', type: 'error', durationMs, error: msg }
    }
  }
}

function normalizeRedisValue(v: unknown): unknown {
  if (v === null || v === undefined) return null
  if (Buffer.isBuffer(v)) return v.toString('utf8')
  if (Array.isArray(v)) return v.map(normalizeRedisValue)
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = normalizeRedisValue(val)
    return out
  }
  return v
}

export function formatRedisResult(v: unknown): string {
  if (v === null || v === undefined) return '(nil)'
  if (Buffer.isBuffer(v)) return v.toString('utf8')
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map((item, i) => `${i + 1}) ${formatRedisResult(item)}`).join('\n')
  if (typeof v === 'object') return JSON.stringify(v, null, 2)
  return String(v)
}