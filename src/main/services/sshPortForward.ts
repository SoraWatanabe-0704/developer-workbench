import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { ClientChannel } from 'ssh2'
import type { PortForwardRule, PortForwardStatus } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'
import type { SshService, SshSession } from './sshService'
import type { ConnectionManager, OperationLogger } from './coreStores'

const loopback = '127.0.0.1'
interface Listener {
  server: net.Server
  sockets: Set<net.Socket>
  session?: SshSession
}

function validatePort(port: number, min: number) {
  if (!Number.isInteger(port) || port < min || port > 65535) throw new Error('Invalid port')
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

// A probe and a real connection both use the same SSH channel type and remote DNS.
function channel(session: SshSession, host: string, port: number, source: number): Promise<ClientChannel> {
  return new Promise<ClientChannel>((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      done = true
      reject(new Error('TCP timeout'))
    }, 8000)
    try {
      session.client.forwardOut(loopback, source, host, port, (err, stream) => {
        clearTimeout(timer)
        if (err) return reject(err)
        if (done) return stream.destroy()
        resolve(stream)
      })
    } catch (e) {
      clearTimeout(timer)
      reject(e)
    }
  })
}

/** Saved local (-L) rules never carry session credentials or a running state across launches. */
export class SshPortForwardManager extends EventEmitter {
  private rules = new Map<string, PortForwardStatus>()
  private listenersById = new Map<string, Listener>()

  constructor(
    private ssh: SshService,
    private conns: ConnectionManager,
    private opLog: OperationLogger,
    private db: LocalDatabase
  ) {
    super()
    for (const rule of db.all<PortForwardRule>(
      'SELECT id, name, connection_id AS connectionId, local_port AS localPort, remote_host AS remoteHost, remote_port AS remotePort FROM ssh_forwards ORDER BY rowid'
    )) {
      this.rules.set(rule.id, { ...rule, localHost: loopback, status: 'stopped', connections: 0 })
    }
    ssh.on('status', ({ connectionId, status }) => {
      if (status !== 'disconnected') return
      for (const [id, listener] of this.listenersById) {
        if (listener.session && listener.session.connectionId === connectionId && listener.session.status === 'disconnected') {
          this.finish(id, 'SSH_DISCONNECTED')
        }
      }
    })
  }

  list(): PortForwardStatus[] {
    return Array.from(this.rules.values(), rule => ({ ...rule }))
  }

  private publish() {
    this.emit('status', this.list())
  }

  private get(id: string) {
    const rule = this.rules.get(id)
    if (!rule) throw new Error('Unknown forwarding rule')
    return rule
  }

  private target(input: PortForwardRule) {
    const target = this.conns.getWithSecrets(input.connectionId)
    if (target?.connection.kind !== 'ssh') throw new Error('SSH connection unavailable')
    if (!input.remoteHost.trim() || /[\s/\\\0]/.test(input.remoteHost.trim()) || input.remoteHost.length > 255) throw new Error('Invalid target host')
    validatePort(input.remotePort, 1)
    return target
  }

  save(input: PortForwardRule) {
    this.target(input)
    validatePort(input.localPort, 0)
    if (input.id) this.get(input.id)
    if (this.listenersById.has(input.id)) throw new Error('Stop forwarding before editing')
    const name = input.name.trim()
    if (!name || name.length > 100) throw new Error('Invalid rule name')
    const rule: PortForwardStatus = {
      id: input.id || randomUUID(), name, connectionId: input.connectionId, localHost: loopback,
      localPort: input.localPort, remoteHost: input.remoteHost.trim(), remotePort: input.remotePort,
      connections: 0, status: 'stopped'
    }
    this.db.run(input.id
      ? 'UPDATE ssh_forwards SET connection_id=?, name=?, local_port=?, remote_host=?, remote_port=? WHERE id=?'
      : 'INSERT INTO ssh_forwards (connection_id,name,local_port,remote_host,remote_port,id) VALUES (?,?,?,?,?,?)',
      rule.connectionId, name, rule.localPort, rule.remoteHost, rule.remotePort, rule.id)
    this.rules.set(rule.id, rule)
    this.publish()
    return { ...rule }
  }

  remove(id: string) {
    this.get(id)
    if (this.listenersById.has(id)) throw new Error('Stop forwarding before deleting')
    this.db.run('DELETE FROM ssh_forwards WHERE id=?', id)
    this.rules.delete(id)
    this.publish()
    return true
  }

  async checkPort(port: number) {
    validatePort(port, 0)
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
    const { connection, secrets } = this.target(input)
    const session = await this.ssh.connect(connection, secrets)
    const start = Date.now()
    const stream = await channel(session, input.remoteHost.trim(), input.remotePort, 0)
    stream.on('error', () => stream.destroy())
    stream.close()
    return Date.now() - start
  }

  async start(id: string) {
    const rule = this.get(id)
    if (this.listenersById.has(id)) return { ...rule }
    const { connection, secrets } = this.target(rule)
    const server = net.createServer()
    const listener: Listener = { server, sockets: new Set() }
    this.listenersById.set(id, listener)
    const current = () => this.listenersById.get(id) === listener
    rule.status = 'starting'
    rule.error = undefined
    this.publish()
    try {
      const session = await this.ssh.connect(connection, secrets)
      if (!current()) return { ...rule }
      listener.session = session
      if (session.status !== 'connected') throw new Error('SSH_DISCONNECTED')
      server.on('connection', socket => {
        if (!current()) return socket.destroy()
        listener.sockets.add(socket)
        rule.connections = listener.sockets.size
        this.publish()
        let stream: ClientChannel | undefined
        socket.on('error', () => socket.destroy())
        socket.once('close', () => {
          stream?.destroy()
          listener.sockets.delete(socket)
          if (!current()) return
          rule.connections = listener.sockets.size
          this.publish()
        })
        void channel(session, rule.remoteHost, rule.remotePort, socket.remotePort ?? 0).then(opened => {
          stream = opened
          stream.on('error', () => socket.destroy())
          if (!current() || socket.destroyed) return stream.destroy()
          stream.once('close', () => socket.destroy())
          socket.pipe(stream).pipe(socket)
          if (rule.error) { rule.error = undefined; this.publish() }
        }).catch(e => {
          if (current()) rule.error = e.message
          socket.destroy()
        })
      })
      await listen(server, rule.localPort)
      if (!current()) { server.close(); return { ...rule } }
      server.on('error', e => { if (current()) this.finish(id, e.message) })
      rule.boundPort = (server.address() as net.AddressInfo).port
      rule.startedAt = Date.now()
      rule.status = 'running'
      this.publish()
      this.audit(rule, '启动端口转发', true)
      return { ...rule }
    } catch (e) {
      if (current()) this.finish(id, (e as Error).message)
      throw e
    }
  }

  private audit(rule: PortForwardStatus, action: string, confirmed: boolean) {
    this.opLog.log({ module: 'ssh', connectionId: rule.connectionId, connectionName: this.conns.get(rule.connectionId)?.name,
      action, target: loopback + ':' + (rule.boundPort ?? rule.localPort) + ' → ' + rule.remoteHost + ':' + rule.remotePort,
      result: rule.status === 'error' ? 'failure' : 'success', userConfirmed: confirmed })
  }

  private finish(id: string, error?: string, confirmed = false) {
    const listener = this.listenersById.get(id)
    if (!listener) return false
    this.listenersById.delete(id)
    if (listener.server.listening) listener.server.close()
    for (const socket of listener.sockets) socket.destroy()
    const rule = this.get(id)
    const previous = { ...rule }
    Object.assign(rule, { status: error ? 'error' : 'stopped', error, connections: 0, boundPort: undefined, startedAt: undefined })
    this.publish()
    this.audit({ ...previous, status: rule.status }, error ? '端口转发异常' : '停止端口转发', confirmed)
    return true
  }

  stop(id: string) { return this.finish(id, undefined, true) }

  restart(id: string) {
    this.stop(id)
    return this.start(id)
  }

  stopByConnection(connectionId: string) {
    for (const rule of this.rules.values()) if (rule.connectionId === connectionId) this.finish(rule.id)
  }

  // SQLite deletes the saved rows via ON DELETE CASCADE.
  forgetConnection(connectionId: string) {
    this.stopByConnection(connectionId)
    for (const rule of this.rules.values()) if (rule.connectionId === connectionId) this.rules.delete(rule.id)
    this.publish()
  }

  stopAll() {
    for (const id of this.listenersById.keys()) this.finish(id)
  }
}
