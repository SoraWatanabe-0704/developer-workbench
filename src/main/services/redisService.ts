import { Redis, Cluster } from 'ioredis'
import type {
  Connection,
  ConnectionTestResult,
  RedisBigKeyInfo,
  RedisBigKeyResult,
  RedisClusterNodeInfo,
  RedisCommandResult,
  RedisInfoResult,
  RedisKeyDetail,
  RedisKeyInfo,
  RedisPubSubEvent,
  RedisScanResult,
  RedisSlowlogEntry,
  RedisValuePayload
} from '../../shared/types'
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
  private pubsubClients = new Map<string, { sub: Redis; channels: Set<string> }>()
  private pubsubListeners: ((ev: RedisPubSubEvent) => void)[] = []

  onPubSub(cb: (ev: RedisPubSubEvent) => void): void {
    this.pubsubListeners.push(cb)
  }

  private emitPubSub(ev: RedisPubSubEvent): void {
    for (const l of this.pubsubListeners) {
      try {
        l(ev)
      } catch {
        /* ignore */
      }
    }
  }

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
    if (this.pubsubClients.has(connectionId)) await this.unsubscribe(connectionId)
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

  async copyString(source:string,target:string,key:string) {
    const [from,to]=await Promise.all([this.getClient(source),this.getClient(target)])
    const start=Date.now()
    const snapshot=await from.multi().getBuffer(key).pttl(key).exec()
    const value=snapshot?.[0]?.[1],ttl=snapshot?.[1]?.[1]
    if(!Buffer.isBuffer(value)||typeof ttl!=='number'||ttl===-2)throw Error('源 Key 不存在或不是 String')
    const remaining=ttl-(Date.now()-start)
    if(ttl!==-1&&remaining<=0)throw Error('源 Key 已过期')
    const ok=ttl===-1?await to.set(key,value,'NX'):await to.set(key,value,'PX',remaining,'NX')
    if(!ok)throw Error('目标 Key 已存在，未覆盖')
  }

  async setString(connectionId: string, key: string, value: string, ttlSeconds?: number, expected?:string): Promise<void> {
    const client = await this.getClient(connectionId)
    if(expected!==undefined){
      const result=await client.eval(`
        if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
        if tonumber(ARGV[3])>0 then redis.call('SET',KEYS[1],ARGV[2],'EX',ARGV[3])
        else redis.call('SET',KEYS[1],ARGV[2]) end
        return 1`,1,key,expected,value,Math.floor(ttlSeconds||0))
      if(result!==1)throw Error('Key 已被其他客户端修改或已过期，请刷新后再保存')
      return
    }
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


  // ------------------------- Redis 运维分析 -------------------------

  async info(connectionId: string, section?: string): Promise<RedisInfoResult> {
    const client = await this.getClient(connectionId)
    const text = section ? await client.info(section) : await client.info()
    const sections: RedisInfoResult['sections'] = []
    let cur: { section: string; entries: { key: string; value: string }[] } | null = null
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      const m = line.match(/^#\s+(.+)$/)
      if (m) {
        cur = { section: m[1].trim(), entries: [] }
        sections.push(cur)
        continue
      }
      const idx = line.indexOf(':')
      if (idx > 0) {
        if (!cur) {
          cur = { section: 'General', entries: [] }
          sections.push(cur)
        }
        cur.entries.push({ key: line.slice(0, idx), value: line.slice(idx + 1) })
      }
    }
    return { sections }
  }

  async slowlog(connectionId: string, count = 50): Promise<RedisSlowlogEntry[]> {
    const client = await this.getClient(connectionId)
    const n = Math.min(Math.max(1, count), 500)
    const raw = await (client.call as (...a: unknown[]) => Promise<unknown>)('SLOWLOG', 'GET', String(n))
    if (!Array.isArray(raw)) return []
    return raw.map((e) => {
      const arr = e as unknown[]
      const cmdArr = (arr[3] as unknown[]) ?? []
      return {
        id: Number(arr[0] ?? 0),
        timestamp: Number(arr[1] ?? 0),
        durationUs: Number(arr[2] ?? 0),
        command: Array.isArray(cmdArr) ? cmdArr.map((x) => String(x)).join(' ') : String(cmdArr),
        clientAddr: String(arr[4] ?? ''),
        clientName: String(arr[5] ?? '')
      }
    })
  }

  /** 采样扫描大 Key（SCAN + MEMORY USAGE / 各类型元素数量），不阻塞实例 */
  async analyzeBigKeys(connectionId: string, opts?: { pattern?: string; sampleSize?: number; typeFilter?: string }): Promise<RedisBigKeyResult> {
    const start = performance.now()
    const client = await this.getClient(connectionId)
    const pattern = opts?.pattern?.trim() || '*'
    const sampleSize = Math.min(Math.max(opts?.sampleSize ?? 1000, 10), 5000)
    const keys: RedisKeyInfo[] = []
    const seen = new Set<string>()
    let cursor = '0'
    let scanned = 0
    let rounds = 0
    let sampled = false
    do {
      const res = await this.scan(connectionId, { pattern, cursor, count: 500, type: opts?.typeFilter || undefined })
      cursor = res.cursor
      for (const k of res.keys) {
        if (!seen.has(k.key)) {
          seen.add(k.key)
          keys.push(k)
        }
      }
      rounds++
      if (keys.length >= sampleSize) {
        sampled = true
        break
      }
      if (res.done) break
    } while (rounds < 200)
    scanned = keys.length
    const lengthCmd = (type: string): string | null => {
      switch (type) {
        case 'string': return 'STRLEN'
        case 'hash': return 'HLEN'
        case 'list': return 'LLEN'
        case 'set': return 'SCARD'
        case 'zset': return 'ZCARD'
        case 'stream': return 'XLEN'
        default: return null
      }
    }
    const out: RedisBigKeyInfo[] = []
    const batchSize = 50
    for (let i = 0; i < keys.length; i += batchSize) {
      const batch = keys.slice(i, i + batchSize)
      try {
        const pipeline = client.pipeline()
        const call = (pipeline as unknown as { call: (...a: unknown[]) => void }).call.bind(pipeline)
        for (const k of batch) {
          call('MEMORY', 'USAGE', k.key)
          const lc = lengthCmd(k.type)
          if (lc) call(lc, k.key)
        }
        const res = await pipeline.exec()
        let idx = 0
        for (const k of batch) {
          const mem = res?.[idx++]
          const memBytes = mem && !mem[0] ? Number(mem[1] ?? 0) : 0
          let elements: number | null = null
          if (lengthCmd(k.type)) {
            const lenRes = res?.[idx++]
            elements = lenRes && !lenRes[0] ? Number(lenRes[1] ?? 0) : null
          }
          if (memBytes > 0 || (elements ?? 0) > 0) {
            out.push({ key: k.key, type: k.type, sizeBytes: memBytes, elements, ttl: k.ttl })
          }
        }
      } catch {
        // 集群或旧版本 pipeline 失败时退化为逐 Key 查询
        for (const k of batch) {
          let memBytes = 0
          let elements: number | null = null
          try {
            const mem = await (client.call as (...a: unknown[]) => Promise<unknown>)('MEMORY', 'USAGE', k.key)
            memBytes = Number(mem ?? 0) || 0
          } catch {
            /* ignore */
          }
          const lc = lengthCmd(k.type)
          if (lc) {
            try {
              const len = await (client.call as (...a: unknown[]) => Promise<unknown>)(lc, k.key)
              elements = Number(len ?? 0) || 0
            } catch {
              /* ignore */
            }
          }
          if (memBytes > 0 || (elements ?? 0) > 0) out.push({ key: k.key, type: k.type, sizeBytes: memBytes, elements, ttl: k.ttl })
        }
      }
    }
    out.sort((a, b) => b.sizeBytes - a.sizeBytes || (b.elements ?? 0) - (a.elements ?? 0))
    return { scanned, sampled, keys: out.slice(0, 50), durationMs: Math.round(performance.now() - start) }
  }

  async clusterNodes(connectionId: string): Promise<RedisClusterNodeInfo[]> {
    const client = await this.getClient(connectionId)
    const cws = this.conns.getWithSecrets(connectionId)
    if (cws?.connection.config.redisMode !== 'cluster') throw new Error('当前连接不是 Redis 集群模式（Cluster）')
    const text = await (client.call as (...a: unknown[]) => Promise<unknown>)('CLUSTER', 'NODES')
    const out: RedisClusterNodeInfo[] = []
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const t = line.trim()
      if (!t) continue
      const parts = t.split(/\s+/)
      if (parts.length < 8) continue
      out.push({
        id: parts[0],
        address: parts[1].replace(/@.*$/, ''),
        flags: parts[2].split(',').filter((f) => f && f !== 'noflags'),
        masterId: parts[3] === '-' ? null : parts[3],
        slots: parts.slice(8).join(' ').trim(),
        linkState: parts[7]
      })
    }
    return out
  }

  async publish(connectionId: string, channel: string, message: string): Promise<number> {
    const client = await this.getClient(connectionId)
    const n = await (client.call as (...a: unknown[]) => Promise<unknown>)('PUBLISH', channel, message)
    return Number(n ?? 0)
  }

  async subscribe(connectionId: string, channels: string[]): Promise<string[]> {
    const clean = channels.map((c) => c.trim()).filter(Boolean)
    if (clean.length === 0) throw new Error('请输入要订阅的频道')
    const cws = this.conns.getWithSecrets(connectionId)
    if (!cws) throw new Error('连接不存在')
    if (cws.connection.config.redisMode === 'cluster') throw new Error('Cluster 模式暂不支持订阅（PSUBSCRIBE / SUBSCRIBE）')
    let entry = this.pubsubClients.get(connectionId)
    if (!entry) {
      let host = cws.connection.config.host
      let port = cws.connection.config.port
      if (cws.connection.config.sshTunnel?.enabled && host && port) {
        const ep = await this.tunnels.ensure(`redis-sub:${connectionId}`, cws.connection, cws.secrets, host, port)
        host = ep.host
        port = ep.port
      }
      const sub = this.buildClient(cws.connection, cws.secrets, host, port) as Redis
      sub.on('error', () => undefined)
      await sub.connect()
      sub.on('message', (channel: string, message: string) => {
        this.emitPubSub({ connectionId, channel, message, ts: Date.now() })
      })
      entry = { sub, channels: new Set() }
      this.pubsubClients.set(connectionId, entry)
    }
    for (const ch of clean) {
      await entry.sub.subscribe(ch)
      entry.channels.add(ch)
    }
    return [...entry.channels]
  }

  async unsubscribe(connectionId: string): Promise<boolean> {
    const entry = this.pubsubClients.get(connectionId)
    if (!entry) return false
    this.pubsubClients.delete(connectionId)
    try {
      await entry.sub.quit()
    } catch {
      try {
        entry.sub.disconnect()
      } catch {
        /* ignore */
      }
    }
    this.tunnels.close(`redis-sub:${connectionId}`)
    return true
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