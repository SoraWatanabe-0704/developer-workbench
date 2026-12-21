import net from 'net'
import { EventEmitter } from 'events'
import type { AddressInfo } from 'net'
import type { Connection, PortForwardRule, PortForwardStatus } from '../../shared/types'
import type { SshService } from './sshService'
import type { ConnectionManager, OperationLogger } from './coreStores'

interface ForwardEntry {
  rule: PortForwardRule
  server: net.Server
  status: PortForwardStatus['status']
  error?: string
  connections: number
}

/** SSH 本地端口转发（-L）：把本地端口通过已建立的 SSH 连接转发到远程主机端口 */
export class SshPortForwardManager extends EventEmitter {
  private forwards = new Map<string, ForwardEntry>()

  constructor(
    private ssh: SshService,
    private conns: ConnectionManager,
    private opLog: OperationLogger
  ) {
    super()
  }

  list(): PortForwardStatus[] {
    return [...this.forwards.values()].map((f) => ({
      ...f.rule,
      status: f.status,
      error: f.error,
      connections: f.connections
    }))
  }

  private emitStatus(f: ForwardEntry): void {
    this.emit('status', { ...f.rule, status: f.status, error: f.error, connections: f.connections } as PortForwardStatus)
  }

  async start(rule: PortForwardRule): Promise<PortForwardStatus> {
    if (this.forwards.has(rule.id)) return this.list().find((f) => f.id === rule.id)!
    const cws = this.conns.getWithSecrets(rule.connectionId)
    if (!cws) throw new Error('SSH 连接不存在')
    if (cws.connection.kind !== 'ssh') throw new Error('端口转发仅支持 SSH 连接')
    const localHost = rule.localHost?.trim() || '127.0.0.1'
    const localPort = Number(rule.localPort) || 0
    const remoteHost = rule.remoteHost?.trim()
    const remotePort = Number(rule.remotePort) || 0
    if (!remoteHost) throw new Error('远程主机不能为空')
    if (remotePort < 1 || remotePort > 65535) throw new Error('远程端口需在 1-65535 之间')
    if (localPort < 0 || localPort > 65535) throw new Error('本地端口需在 0-65535 之间')

    const connection: Connection = cws.connection
    const secrets = cws.secrets
    const session = await this.ssh.connect(connection, secrets)

    const entry: ForwardEntry = { rule: { ...rule, localHost, localPort }, server: null as unknown as net.Server, status: 'running', connections: 0 }
    const server = net.createServer((socket) => {
      entry.connections++
      this.emitStatus(entry)
      const cleanup = (): void => {
        entry.connections = Math.max(0, entry.connections - 1)
        this.emitStatus(entry)
      }
      socket.on('close', cleanup)
      socket.on('error', () => {
        try {
          socket.destroy()
        } catch {
          /* ignore */
        }
      })
      session.client.forwardOut(socket.remoteAddress || '127.0.0.1', socket.remotePort || 0, remoteHost, remotePort, (err, stream) => {
        if (err) {
          entry.error = `转发失败：${err.message}`
          socket.destroy()
          return
        }
        socket.pipe(stream).pipe(socket)
        socket.on('error', () => stream.destroy())
        stream.on('error', () => socket.destroy())
        stream.on('close', () => socket.destroy())
      })
    })
    entry.server = server
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(localPort, localHost, () => resolve())
      })
    } catch (e) {
      entry.status = 'error'
      entry.error = (e as Error).message || String(e)
      throw e
    }
    const actualPort = (server.address() as AddressInfo).port
    entry.rule.localPort = actualPort
    server.on('close', () => {
      entry.status = 'stopped'
      this.emitStatus(entry)
    })
    this.forwards.set(rule.id, entry)
    this.emitStatus(entry)
    this.opLog.log({
      module: 'ssh',
      connectionId: rule.connectionId,
      connectionName: connection.name,
      action: '启动端口转发',
      target: `${localHost}:${actualPort} → ${remoteHost}:${remotePort}`,
      result: 'success',
      userConfirmed: true
    })
    return { ...entry.rule, status: entry.status, connections: entry.connections }
  }

  stop(id: string): boolean {
    const entry = this.forwards.get(id)
    if (!entry) return false
    this.forwards.delete(id)
    try {
      entry.server.close()
      // 关闭仍存活的连接由 net.Server 自行回收
    } catch {
      /* ignore */
    }
    entry.status = 'stopped'
    this.emitStatus(entry)
    this.opLog.log({ module: 'ssh', connectionId: entry.rule.connectionId, action: '停止端口转发', target: `${entry.rule.localHost}:${entry.rule.localPort}`, result: 'success', userConfirmed: true })
    return true
  }

  stopByConnection(connectionId: string): void {
    for (const [id, entry] of [...this.forwards.entries()]) {
      if (entry.rule.connectionId === connectionId) this.stop(id)
    }
  }

  stopAll(): void {
    for (const id of [...this.forwards.keys()]) this.stop(id)
  }
}
