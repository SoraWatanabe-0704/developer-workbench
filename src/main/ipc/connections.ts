import * as kafka from '../services/kafka'
import type { KafkaQuery, KafkaSend } from '../../shared/kafka'
import { dialog, BrowserWindow } from 'electron'
import type { Connection, ConnectionInput, ConnectionTestResult } from '../../shared/types'
import type { AppContext } from '../appContext'
import { connectSshClient } from '../services/ssh/sshClient'
import { localeText } from '../../shared/locale'
import type { Register } from './registration'

export function registerConnections(ctx: AppContext, h: Register): void {
  // ------------------------------ Connections ------------------------------

  h('connections:list', () => ctx.conns.list())
  h('connections:get', (_e, id: string) => ctx.conns.get(id) ?? null)

  const kafkaReads = new Map<string, { connectionId: string; abort: AbortController }>()
  const cleanupConnection = async (id: string): Promise<void> => {
    for (const read of kafkaReads.values()) if (read.connectionId === id) read.abort.abort()
    ctx.portForward.stopByConnection(id)
    await ctx.dbService.invalidate(id)
    ctx.ssh.disconnect(id)
    await ctx.redis.invalidate(id)
    await ctx.es.invalidate(id)
  }

  h('connections:create', async (_e, input: ConnectionInput) => {
    const conn = ctx.conns.create(input)
    ctx.opLog.log({ module: 'connections', connectionId: conn.id, connectionName: conn.name, action: '新建连接', target: `${conn.kind} · ${conn.name}`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return conn
  })
  h('connections:update', async (_e, input: ConnectionInput & { id: string }) => {
    await cleanupConnection(input.id)
    const conn = ctx.conns.update(input)
    ctx.opLog.log({ module: 'connections', connectionId: conn.id, connectionName: conn.name, action: '编辑连接', target: `${conn.kind} · ${conn.name}`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return conn
  })
  h('connections:remove', async (_e, id: string) => {
    const conn = ctx.conns.get(id)
    await cleanupConnection(id)
    ctx.conns.remove(id)
    ctx.dbService.removeSemanticModels(id)
    ctx.portForward.forgetConnection(id)
    if (conn) ctx.opLog.log({ module: 'connections', connectionId: id, connectionName: conn.name, action: '删除连接', target: conn.name, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return true
  })
  h('connections:duplicate', (_e, id: string) => {
    const dup = ctx.conns.duplicate(id)
    ctx.broadcast('connections:changed', null)
    return dup
  })
  h('connections:setFavorite', (_e, id: string, fav: boolean) => {
    ctx.conns.setFavorite(id, fav)
    ctx.broadcast('connections:changed', null)
    return true
  })
  h('connections:disconnect', async (_e, id: string) => {
    await cleanupConnection(id)
    return true
  })

  h('connections:test', async (_e, input: ConnectionInput & { id?: string }): Promise<ConnectionTestResult> => {
    let secrets: Record<string, string> = {}
    for (const [k, v] of Object.entries(input.secrets ?? {})) {
      if (v !== undefined && v !== null && String(v) !== '') secrets[k] = String(v)
    }
    if (input.id) {
      const existing = ctx.conns.getWithSecrets(input.id)
      if (existing) secrets = { ...existing.secrets, ...secrets }
    }
    const conn: Connection = {
      id: input.id || 'test',
      kind: input.kind,
      name: input.name || 'test',
      group: input.group ?? '',
      environmentId: input.environmentId ?? null,
      favorite: false,
      remark: input.remark ?? '',
      config: input.config,
      secretKeys: Object.keys(secrets),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    if (input.kind === 'ssh') {
      const start = performance.now()
      try {
        const endpoint = ctx.ssh.buildEndpoint(conn, secrets)
        let jump
        if (conn.config.jumpHost?.host) {
          jump = {
            host: conn.config.jumpHost.host,
            port: conn.config.jumpHost.port || 22,
            username: conn.config.jumpHost.username || 'root',
            authType: conn.config.jumpHost.authType || 'password',
            password: secrets['jumpHost.password'],
            passphrase: secrets['jumpHost.passphrase'],
            privateKeyPem: secrets['jumpHost.privateKeyPem'],
            privateKeyPath: conn.config.jumpHost.privateKeyPath,
            timeoutMs: conn.config.timeoutMs ?? 15000
          }
        }
        const { client, jumpClient } = await connectSshClient(endpoint, ctx.settings.getKnownHosts(), jump)
        client.end()
        jumpClient?.end()
        return { ok: true, message: 'SSH 连接成功', latencyMs: Math.round(performance.now() - start) }
      } catch (e) {
        const err = e as Error & { reason?: string; host?: string; port?: number; fingerprint?: string; previous?: string }
        if (err.name === 'SshHostKeyError') {
          return { ok: false, message: err.message, hostKey: { host: err.host ?? '', port: err.port ?? 22, fingerprint: err.fingerprint ?? '', reason: (err.reason as 'unknown' | 'mismatch') ?? 'unknown', previous: err.previous } }
        }
        return { ok: false, message: err.message || String(e) }
      }
    }
    if (input.kind === 'kafka') {
      const start = Date.now()
      for (const key of input.removeSecrets ?? []) delete secrets[key]
      const info = await kafka.cluster({ connection: conn, secrets })
      return { ok: true, message: 'Kafka · ' + info.brokers.length + ' brokers · ' + info.topics.length + ' topics', latencyMs: Date.now() - start }
    }
    if (input.kind === 'redis') return ctx.redis.testConnection(conn, secrets)
    if (input.kind === 'elasticsearch') return ctx.es.testConnection(conn, secrets)
    return ctx.dbService.testConnection(input.kind, input.config, secrets)
  })

  h('connections:trustHost', (_e, hostKey: string, fingerprint: string) => {
    ctx.settings.trustHost(hostKey, fingerprint)
    ctx.opLog.log({ module: 'ssh', action: '信任主机指纹', target: hostKey, result: 'success', detail: fingerprint, userConfirmed: true })
    return true
  })
  h('connections:removeKnownHost', (_e, hostKey: string) => {
    ctx.settings.removeKnownHost(hostKey)
    return true
  })
  h('connections:knownHosts', () => ctx.settings.getKnownHosts())
  h('connections:export', (_e, includeSecrets: boolean) => ctx.backups.exportConnectionsJSON(includeSecrets))
  h('connections:import', (_e, jsonText: string) => {
    let parsed: { connections?: unknown[] }
    try {
      parsed = JSON.parse(jsonText)
    } catch (e) {
      throw new Error('导入内容不是合法的 JSON：' + (e as Error).message)
    }
    const list = Array.isArray(parsed.connections) ? parsed.connections : Array.isArray(parsed) ? parsed : []
    const count = ctx.conns.importAll(list as never)
    ctx.opLog.log({ module: 'connections', action: '导入连接', target: `${count} 个连接`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    ctx.broadcast('environments:changed', null)
    return count
  })

  // ---------------------------------- Kafka --------------------------------

  const kafkaTarget = (id: string) => {
    const target = ctx.conns.getWithSecrets(id)
    if (target?.connection.kind !== 'kafka') throw new Error('Kafka connection not found')
    return target
  }
  h('kafka:cluster', (_e, id: string) => kafka.cluster(kafkaTarget(id)))
  h('kafka:partitions', (_e, id: string, topic: string) => kafka.partitions(kafkaTarget(id), topic))
  h('kafka:groups', (_e, id: string) => kafka.groups(kafkaTarget(id)))
  h('kafka:group', (_e, id: string, group: string) => kafka.groupDetail(kafkaTarget(id), group))
  h('kafka:stop', (event, id: string) => {
    const read = kafkaReads.get(event.sender.id + ':' + id)
    read?.abort.abort()
    return !!read
  })
  h('kafka:browse', async (event, connectionId: string, id: string, query: KafkaQuery, live: boolean) => {
    const target = kafkaTarget(connectionId)
    const sender = event.sender
    const key = sender.id + ':' + id
    if (kafkaReads.has(key)) throw new Error('Duplicate Kafka request')
    const abort = new AbortController()
    const stop = () => abort.abort()
    const navigation = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
      if (details.isMainFrame && !details.isSameDocument) stop()
    }
    sender.once('destroyed', stop)
    sender.on('did-start-navigation', navigation)
    kafkaReads.set(key, { connectionId, abort })
    let result: 'failure' | 'success' | 'cancelled' = 'failure'
    let scanned = 0
    try {
      const reason = await kafka.browse(target, id, query, live, abort.signal, progress => {
        scanned = progress.scanned
        if (!abort.signal.aborted && !sender.isDestroyed()) sender.send('kafka:progress', progress)
      })
      result = reason === 'cancelled' || reason === 'timeout' ? 'cancelled' : 'success'
      return reason
    } finally {
      sender.removeListener('destroyed', stop)
      sender.removeListener('did-start-navigation', navigation)
      kafkaReads.delete(key)
      ctx.opLog.log({ module: 'kafka', connectionId, connectionName: target.connection.name, action: live ? 'Kafka Live' : 'Kafka Fetch',
        result, target: typeof query?.topic === 'string' ? query.topic.slice(0, 249) : '', detail: 'Scanned: ' + scanned })
    }
  })
  h('kafka:send', async (event, connectionId: string, request: KafkaSend) => {
    const target = kafkaTarget(connectionId)
    const conn = target.connection
    const env = ctx.envs.get(conn.environmentId)
    let result: 'failure' | 'success' | 'cancelled' = 'cancelled'
    let detail = ''
    let approved = false
    try {
      kafka.checkSend(request, env)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return null
      const loc = ctx.settings.get().locale
      const decision = await dialog.showMessageBox(win, {
        type: 'warning', title: 'Kafka', defaultId: 0, cancelId: 0, noLink: true,
        message: localeText(loc, '确认发送一条 Kafka 消息？', '確認傳送一則 Kafka 訊息？', 'Publish one Kafka message?', 'Kafka メッセージを 1 件送信しますか？'),
        detail: [
          env?.name ?? localeText(loc, '未指定环境', '未指定環境', 'No environment', '環境未指定'),
          conn.name, conn.config.kafkaBrokers,
          'Topic: ' + request.topic,
          'Partition: ' + (request.partition ?? localeText(loc, '自动', '自動', 'Auto', '自動')),
          Buffer.byteLength(request.value) + ' bytes',
          localeText(loc, '消息可能触发下游业务操作。', '訊息可能觸發下游業務操作。', 'This can trigger downstream business actions.', 'メッセージによって下流の業務処理が実行される可能性があります。')
        ].join('\n'),
        buttons: localeText(loc, ['取消', '发送'], ['取消', '傳送'], ['Cancel', 'Publish'], ['キャンセル', '送信'])
      })
      if (decision.response !== 1 || win.isDestroyed() || event.sender.isDestroyed()) return null
      const current = kafkaTarget(connectionId)
      if (current.connection.updatedAt !== conn.updatedAt || current.connection.environmentId !== conn.environmentId) throw new Error('Connection changed')
      kafka.checkSend(request, ctx.envs.get(conn.environmentId))
      approved = true
      result = 'failure'
      const receipt = await kafka.produce(current, request)
      detail = 'Partition ' + receipt.partition + ' · Offset ' + receipt.offset
      result = 'success'
      return receipt
    } finally {
      ctx.opLog.log({ module: 'kafka', connectionId, connectionName: conn.name, environment: env?.name ?? null,
        action: 'Kafka Produce', target: typeof request?.topic === 'string' ? request.topic.slice(0, 249) : '',
        result, detail, userConfirmed: approved })
    }
  })
}
