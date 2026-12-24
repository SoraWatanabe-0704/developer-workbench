import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import type { Client, ClientChannel } from 'ssh2'
import type { PortForwardRule, PortForwardStatus } from '../../shared/types'
import { cleanRule, importRules, issueCode, loopback, retryDelays } from '../../shared/forwarding'
import type { LocalDatabase } from '../infrastructure/database'
import type { SshService } from './sshService'
import type { ConnectionManager, OperationLogger } from './coreStores'
import { openChannel } from './ssh/sshClient'
import { reply, socksTarget } from './ssh/socks'

interface Listener {
  server?: net.Server
  sockets: Set<net.Socket>
  client?: Client
  sample: { time: number; up: number; down: number }
}

function listen(server: net.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, loopback, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

function remoteListen(client: Client, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Remote bind timeout')), 10000)
    try {
      client.forwardIn(loopback, port, (error, bound) => {
        clearTimeout(timer)
        if (error) reject(error)
        else if (!bound && !port) reject(new Error('Remote port allocation unavailable'))
        else resolve(bound || port)
      })
    } catch (e) {
      clearTimeout(timer)
      reject(e)
    }
  })
}

const metrics = () => ({ connections: 0, uploaded: 0, downloaded: 0, uploadRate: 0, downloadRate: 0, retries: 0 })
function stopped(rule: PortForwardRule): PortForwardStatus {
  return { ...cleanRule(rule), ...metrics(), status: 'stopped' }
}

export class SshPortForwardManager extends EventEmitter {
  private rules = new Map<string, PortForwardStatus>()
  private active = new Map<string, Listener>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private sampling?: ReturnType<typeof setInterval>
  private trafficUpdate?: ReturnType<typeof setTimeout>
  private lastNotice = new Map<string, number>()
  private disposed = false

  constructor(
    private ssh: SshService,
    private conns: ConnectionManager,
    private opLog: OperationLogger,
    private db: LocalDatabase
  ) {
    super()
    for (const row of db.all<PortForwardRule & { options: string }>(
      'SELECT id,name,connection_id AS connectionId,local_port AS localPort,remote_host AS remoteHost,remote_port AS remotePort,options FROM ssh_forwards ORDER BY rowid'
    )) {
      const rule = stopped({ ...JSON.parse(row.options), ...row })
      this.rules.set(rule.id, rule)
    }
  }

  list() {
    return Array.from(this.rules.values(), rule => ({ ...rule, jumpIds: [...rule.jumpIds] }))
  }

  private publish() {
    clearTimeout(this.trafficUpdate)
    this.trafficUpdate = undefined
    this.emit('status', this.list())
  }

  // Bound IPC traffic when many short-lived sockets open and close together.
  private trafficChanged() {
    this.trafficUpdate ??= setTimeout(() => this.publish(), 100)
  }

  private sample = () => {
    const now = Date.now()
    let changed = false
    for (const [id, listener] of this.active) {
      const rule = this.get(id)
      if (rule.status !== 'running') continue
      const { up, down, time } = listener.sample
      const seconds = Math.max(0.001, (now - time) / 1000)
      const upload = Math.round((rule.uploaded - up) / seconds)
      const download = Math.round((rule.downloaded - down) / seconds)
      if (upload || download || upload !== rule.uploadRate || download !== rule.downloadRate) changed = true
      rule.uploadRate = upload
      rule.downloadRate = download
      listener.sample = { time: now, up: rule.uploaded, down: rule.downloaded }
    }
    if (changed) this.publish()
  }

  private get(id: string) {
    const rule = this.rules.get(id)
    if (!rule) throw new Error('Unknown forwarding rule')
    return rule
  }

  private route(rule: PortForwardRule) {
    return [...rule.jumpIds, rule.connectionId].map(id => {
      const target = this.conns.getWithSecrets(id)
      if (target?.connection.kind !== 'ssh') throw new Error('SSH connection unavailable')
      return target
    })
  }

  private store(rule: PortForwardRule) {
    const { id, connectionId, name, localPort, remoteHost, remotePort, mode, jumpIds, autoStart, reconnect, notify } = rule
    this.db.run(
      'INSERT INTO ssh_forwards (connection_id,name,local_port,remote_host,remote_port,options,id) VALUES (?,?,?,?,?,?,?) ' +
      'ON CONFLICT(id) DO UPDATE SET connection_id=excluded.connection_id, name=excluded.name, local_port=excluded.local_port, ' +
      'remote_host=excluded.remote_host, remote_port=excluded.remote_port, options=excluded.options',
      connectionId, name, localPort, remoteHost, remotePort, JSON.stringify({ mode, jumpIds, autoStart, reconnect, notify }), id)
  }

  save(input: PortForwardRule) {
    if (input.id) this.get(input.id)
    if (this.active.has(input.id) || this.timers.has(input.id)) throw new Error('Stop forwarding before editing')
    const rule = stopped({ ...input, id: input.id || randomUUID() })
    this.route(rule)
    this.store(rule)
    this.rules.set(rule.id, rule)
    this.publish()
    return rule
  }

  importFile(text: string) {
    const rows = importRules(text, this.conns.list()).map(rule => stopped({ ...rule, id: randomUUID() }))
    this.db.db.transaction(() => { for (const row of rows) this.store(row) })()
    for (const row of rows) this.rules.set(row.id, row)
    this.publish()
    return rows.length
  }

  remove(id: string) {
    this.get(id)
    if (this.active.has(id) || this.timers.has(id)) throw new Error('Stop forwarding before deleting')
    this.db.run('DELETE FROM ssh_forwards WHERE id=?', id)
    this.rules.delete(id)
    this.lastNotice.delete(id)
    this.publish()
    return true
  }

  async checkPort(port: number) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port')
    const server = net.createServer(socket => socket.destroy())
    try {
      await listen(server, port)
      await new Promise<void>(resolve => server.close(() => resolve()))
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') return false
      throw e
    }
  }

  async test(input: PortForwardRule) {
    const rule = cleanRule({ ...input, name: 'Test', localPort: 0 })
    const start = Date.now()
    const client = await this.ssh.forwardingClient(this.route(rule))
    try {
      if (rule.mode === 'local') {
        const stream = await openChannel(client, rule.remoteHost, rule.remotePort, 0)
        stream.on('error', () => stream.destroy())
        stream.close()
      } else if (rule.mode === 'remote') {
        const socket = net.connect(rule.remotePort, loopback)
        socket.setTimeout(8000, () => socket.destroy(new Error('TCP timeout')))
        try { await once(socket, 'connect') } finally { socket.destroy() }
      }
      return Date.now() - start
    } finally { client.end() }
  }

  private notice(rule: PortForwardStatus) {
    const last = this.lastNotice.get(rule.id)
    if (!rule.notify || (last !== undefined && Date.now() - last < 30000)) return
    this.lastNotice.set(rule.id, Date.now())
    this.emit('notice', { name: rule.name, retrying: rule.status === 'retrying' })
  }

  private bridge(rule: PortForwardStatus, listener: Listener, socket: net.Socket, incoming?: ClientChannel) {
    const current = () => this.active.get(rule.id) === listener
    if (!current()) { socket.destroy(); incoming?.destroy(); return }
    listener.sockets.add(socket)
    rule.connections = listener.sockets.size
    this.trafficChanged()
    let stream = incoming
    const failure = (err: Error) => {
      if (!current()) return
      rule.error = err.message
      this.notice(rule)
      this.trafficChanged()
    }
    socket.on('error', e => { if (incoming) failure(e); socket.destroy() })
    socket.once('close', () => {
      stream?.destroy()
      listener.sockets.delete(socket)
      if (!current()) return
      rule.connections = listener.sockets.size
      this.trafficChanged()
    })
    const pipe = (opened: ClientChannel) => {
      stream = opened
      opened.on('error', (e: Error) => { failure(e); socket.destroy() })
      if (socket.destroyed || !current()) { opened.destroy(); return }
      opened.once('close', () => socket.destroy())
      socket.on('data', chunk => { if (current()) rule.uploaded += chunk.length })
      opened.on('data', (chunk: Buffer) => { if (current()) rule.downloaded += chunk.length })
      socket.pipe(opened).pipe(socket)
      if (rule.error) { rule.error = undefined; this.trafficChanged() }
    }
    if (incoming) {
      incoming.on('error', () => socket.destroy())
      incoming.once('close', () => socket.destroy())
      socket.setTimeout(8000, () => socket.destroy(new Error('TCP timeout')))
      socket.once('connect', () => { socket.setTimeout(0); pipe(incoming) })
      return
    }

    const dynamic = rule.mode === 'dynamic'
    const forward = async () => {
      const target = dynamic ? await socksTarget(socket) : { host: rule.remoteHost, port: rule.remotePort }
      if (!current() || socket.destroyed) return
      try {
        const opened = await openChannel(listener.client!, target.host, target.port, socket.remotePort ?? 0)
        if (dynamic && !socket.destroyed) reply(socket, 0)
        pipe(opened)
      } catch (error) {
        if (dynamic && !socket.destroyed) reply(socket, 5)
        throw error
      }
    }
    void forward().catch(e => {
      if (!socket.destroyed) {
        failure(e)
        socket.end(() => socket.destroy())
      }
    })
  }

  async start(id: string, automatic = false) {
    const rule = this.get(id)
    if (this.disposed || this.active.has(id)) return { ...rule }
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    if (!automatic) Object.assign(rule, metrics())
    const listener: Listener = { sockets: new Set(), sample: { time: Date.now(), up: rule.uploaded, down: rule.downloaded } }
    this.active.set(id, listener)
    const current = () => this.active.get(id) === listener
    rule.status = 'starting'
    rule.error = undefined
    rule.retryAt = undefined
    this.publish()
    try {
      const client = await this.ssh.forwardingClient(this.route(rule))
      if (!current()) { client.end(); return { ...rule } }
      listener.client = client
      const disconnected = () => { if (current()) this.finish(id, 'SSH_DISCONNECTED') }
      client.once('close', disconnected)
      client.once('end', disconnected)
      let bound: number
      if (rule.mode === 'remote') {
        client.on('tcp connection', (info, accept, reject) => {
          if (!current() || !bound || info.destPort !== bound || info.destIP !== loopback ||
              ![loopback, '::1', '::ffff:127.0.0.1'].includes(info.srcIP)) return reject()
          const incoming = accept()
          this.bridge(rule, listener, net.connect(rule.remotePort, loopback), incoming)
        })
        bound = await remoteListen(client, rule.localPort)
      } else {
        const server = net.createServer(socket => this.bridge(rule, listener, socket))
        listener.server = server
        await listen(server, rule.localPort)
        if (!current()) { server.close(); return { ...rule } }
        server.on('error', e => { if (current()) this.finish(id, e.message) })
        bound = (server.address() as net.AddressInfo).port
      }
      if (!current()) return { ...rule }
      rule.boundPort = bound
      rule.startedAt = Date.now()
      rule.status = 'running'
      listener.sample.time = rule.startedAt
      this.sampling ??= setInterval(this.sample, 1000)
      this.publish()
      this.audit(rule, '启动端口转发', !automatic)
      return { ...rule }
    } catch (e) {
      if (current()) this.finish(id, (e as Error).message)
      throw e
    }
  }

  private audit(rule: PortForwardStatus, action: string, confirmed: boolean) {
    const target = rule.mode === 'dynamic' ? 'SOCKS5' : rule.remoteHost + ':' + rule.remotePort
    this.opLog.log({ module: 'ssh', connectionId: rule.connectionId, connectionName: this.conns.get(rule.connectionId)?.name,
      action, target: rule.mode + ' ' + loopback + ':' + (rule.boundPort ?? rule.localPort) + ' → ' + target,
      result: rule.error ? 'failure' : 'success', userConfirmed: confirmed })
  }

  private finish(id: string, error?: string, confirmed = false) {
    const listener = this.active.get(id)
    if (!listener && !this.timers.has(id)) return false
    this.active.delete(id)
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    if (!this.active.size) { clearInterval(this.sampling); this.sampling = undefined }
    const rule = this.get(id)
    if (listener) {
      if (listener.server?.listening) listener.server.close()
      for (const socket of listener.sockets) socket.destroy()
      if (rule.mode === 'remote' && rule.boundPort && !error) {
        try { listener.client?.unforwardIn(loopback, rule.boundPort) } catch { /* already closed */ }
      }
      listener.client?.end()
    }
    if (rule.startedAt && Date.now() - rule.startedAt > 60000) rule.retries = 0
    const previous = { ...rule, error }
    Object.assign(rule, { status: error ? 'error' : 'stopped', error, connections: 0, boundPort: undefined,
      startedAt: undefined, retryAt: undefined, uploadRate: 0, downloadRate: 0 })
    const delay = retryDelays[rule.retries]
    if (error && rule.reconnect && delay && !this.disposed &&
        !['bind', 'authentication', 'fingerprint', 'policy'].includes(issueCode(error))) {
      rule.status = 'retrying'
      rule.retryAt = Date.now() + delay
      rule.retries++
      this.timers.set(id, setTimeout(() => { void this.start(id, true).catch(() => {}) }, delay))
    }
    if (error) this.notice(rule)
    this.publish()
    this.audit(previous, error ? '端口转发异常' : '停止端口转发', confirmed)
    return true
  }

  stop(id: string) { return this.finish(id, undefined, true) }

  restart(id: string) {
    this.stop(id)
    return this.start(id)
  }

  startSaved() {
    for (const rule of this.rules.values()) {
      if (rule.autoStart) void this.start(rule.id, true).catch(() => {})
    }
  }

  stopByConnection(connectionId: string) {
    for (const rule of this.rules.values()) {
      if (rule.connectionId === connectionId || rule.jumpIds.includes(connectionId)) this.finish(rule.id)
    }
  }

  forgetConnection(connectionId: string) {
    this.stopByConnection(connectionId)
    for (const rule of this.rules.values()) {
      if (rule.connectionId === connectionId || rule.jumpIds.includes(connectionId)) this.remove(rule.id)
    }
  }

  stopAll() {
    this.disposed = true
    clearTimeout(this.trafficUpdate)
    for (const id of [...this.active.keys(), ...this.timers.keys()]) this.finish(id)
  }
}
