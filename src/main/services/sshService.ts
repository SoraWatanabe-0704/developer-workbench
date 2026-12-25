import { EventEmitter } from 'events'
import type { Client, ClientChannel, SFTPWrapper } from 'ssh2'
import type { Connection, TerminalCreateRequest } from '../../shared/types'
import { connectSshClient, pickEndpointSecrets, type SshEndpointOptions } from './ssh/sshClient'
import type { SettingsService } from './settingsService'

interface ShellEntry {
  stream: ClientChannel
  termId: string
}

export interface SshSession {
  id: string
  connectionId: string
  client: Client
  jumpClient?: Client
  host: string
  port: number
  username: string
  connectedAt: number
  status: 'connected' | 'disconnected' | 'error'
  shells: Map<string, ShellEntry>
  sftp?: SFTPWrapper
}

export class SshService extends EventEmitter {
  private sessions = new Map<string, SshSession>()
  private pending = new Map<string, Promise<SshSession>>()
  private shellToSession = new Map<string, string>()

  constructor(private settings: SettingsService) {
    super()
  }

  buildEndpoint(connection: Connection, secrets: Record<string, string>): SshEndpointOptions {
    const c = connection.config
    return {
      host: c.host || '127.0.0.1',
      port: c.port || 22,
      username: c.username || 'root',
      authType: c.authType || 'password',
      password: secrets.password,
      privateKeyPath: c.privateKeyPath,
      privateKeyPem: secrets.privateKeyPem,
      passphrase: secrets.passphrase,
      keepAliveInterval: c.keepAliveInterval ?? 15000,
      timeoutMs: c.timeoutMs ?? 15000
    }
  }

  private endpoints(connection: Connection, secrets: Record<string, string>): [SshEndpointOptions | undefined, SshEndpointOptions] {
    const jump = connection.config.jumpHost
    const via: SshEndpointOptions | undefined = jump?.host ? {
      ...jump, ...pickEndpointSecrets(secrets, 'jumpHost.'), port: jump.port || 22,
      username: jump.username || 'root', authType: jump.authType || 'password', timeoutMs: connection.config.timeoutMs
    } : undefined
    return [via, this.buildEndpoint(connection, secrets)]
  }

  // Dedicated forwarding sessions keep remote listeners independent of terminal tabs.
  async forwardingClient(route: { connection: Connection; secrets: Record<string, string> }[]) {
    const endpoints = route.flatMap(({ connection, secrets }) => this.endpoints(connection, secrets))
      .filter((ep): ep is SshEndpointOptions => !!ep)
    const target = endpoints.pop()!
    return (await connectSshClient(target, this.settings.getKnownHosts(), endpoints)).client
  }

  async connect(connection: Connection, secrets: Record<string, string>): Promise<SshSession> {
    const existing = this.sessions.get(connection.id)
    if (existing && existing.status === 'connected') return existing
    // Several rules or terminals can request the same connection during the handshake.
    const pending = this.pending.get(connection.id)
    if (pending) return pending
    const opening = this.openSession(connection, secrets, () => this.pending.get(connection.id) === opening)
    this.pending.set(connection.id, opening)
    try { return await opening } finally {
      if (this.pending.get(connection.id) === opening) this.pending.delete(connection.id)
    }
  }

  private async openSession(connection: Connection, secrets: Record<string, string>, current: () => boolean): Promise<SshSession> {

    const [jump, target] = this.endpoints(connection, secrets)
    const { client, jumpClient } = await connectSshClient(target, this.settings.getKnownHosts(), jump, (status, message) => {
      this.emit('status', { connectionId: connection.id, status, message })
    })

    if (!current()) {
      client.end()
      jumpClient?.end()
      throw new Error('SSH connection cancelled')
    }
    const session: SshSession = {
      id: connection.id,
      connectionId: connection.id,
      client,
      jumpClient,
      host: target.host,
      port: target.port,
      username: target.username,
      connectedAt: Date.now(),
      status: 'connected',
      shells: new Map()
    }

    client.on('close', () => {
      this.handleDisconnect(session)
    })
    client.on('error', (err: Error) => {
      this.emit('status', { connectionId: connection.id, status: 'error', message: err.message })
    })
    client.on('end', () => {
      this.handleDisconnect(session)
    })

    this.sessions.set(connection.id, session)
    return session
  }

  private handleDisconnect(session: SshSession, intentional=false): void {
    if (session.status === 'disconnected') return
    session.status = 'disconnected'
    for (const [termId] of session.shells) {
      this.emit('terminal-exit', { termId, exitCode: null, lost:!intentional })
      this.shellToSession.delete(termId)
    }
    session.shells.clear()
    session.sftp = undefined
    try {
      session.jumpClient?.end()
    } catch {
      /* ignore */
    }
    if (this.sessions.get(session.connectionId) === session) this.sessions.delete(session.connectionId)
    this.emit('status', { connectionId: session.connectionId, status: 'disconnected' })
  }

  disconnect(connectionId: string): void {
    this.pending.delete(connectionId)
    const session = this.sessions.get(connectionId)
    if (!session) return
    try {
      session.client.end()
    } catch {
      /* ignore */
    }
    this.handleDisconnect(session,true)
  }

  disconnectAll(): void {
    this.pending.clear()
    for (const id of [...this.sessions.keys()]) this.disconnect(id)
  }

  isConnected(connectionId: string): boolean {
    return this.sessions.get(connectionId)?.status === 'connected'
  }

  getSession(connectionId: string): SshSession | undefined {
    return this.sessions.get(connectionId)
  }

  getShellForTerm(termId: string): ShellEntry | undefined {
    const connId = this.shellToSession.get(termId)
    if (!connId) return undefined
    return this.sessions.get(connId)?.shells.get(termId)
  }

  /** 一次性执行命令（AI 生成命令确认后执行 / 快速命令） */
  async exec(connection: Connection, secrets: Record<string, string>, command: string, timeoutMs = 30000): Promise<{ stdout: string; stderr: string; code: number | null; durationMs: number }> {
    const session = await this.connect(connection, secrets)
    const start = performance.now()
    return new Promise((resolve) => {
      let stdout = ''
      let stderr = ''
      let done = false
      const timer = setTimeout(() => {
        if (!done) {
          done = true
          resolve({ stdout, stderr: stderr + '\n[命令执行超时]', code: null, durationMs: performance.now() - start })
        }
      }, timeoutMs)
      session.client.exec(command, (err, stream) => {
        if (err) {
          clearTimeout(timer)
          if (!done) {
            done = true
            resolve({ stdout: '', stderr: err.message, code: -1, durationMs: performance.now() - start })
          }
          return
        }
        stream.on('data', (d: Buffer) => (stdout += d.toString('utf8')))
        stream.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')))
        stream.on('close', (code: number | null) => {
          clearTimeout(timer)
          if (!done) {
            done = true
            resolve({ stdout, stderr, code, durationMs: performance.now() - start })
          }
        })
      })
    })
  }

  /** 打开交互式 Shell（xterm.js 对接） */
  async openShell(req: TerminalCreateRequest, connection: Connection, secrets: Record<string, string>, current=()=>true): Promise<void> {
    const session = await this.connect(connection, secrets)
    return new Promise((resolve, reject) => {
      session.client.shell(
        { term: 'xterm-256color', cols: req.cols || 120, rows: req.rows || 30 },
        (err, stream) => {
          if (err) {
            reject(err)
            return
          }
          if(!current()||session.status!=='connected'){
            stream.close()
            reject(Error('SSH shell cancelled'))
            return
          }
          session.shells.set(req.termId, { stream, termId: req.termId })
          this.shellToSession.set(req.termId, session.connectionId)
          stream.on('data', (data: Buffer) => {
            if(session.shells.get(req.termId)?.stream===stream)this.emit('terminal-data', { termId: req.termId, data: data.toString('utf8') })
          })
          stream.stderr?.on('data', (data: Buffer) => {
            if(session.shells.get(req.termId)?.stream===stream)this.emit('terminal-data', { termId: req.termId, data: data.toString('utf8') })
          })
          stream.on('close', (code: number | null) => {
            if(session.shells.get(req.termId)?.stream!==stream)return
            session.shells.delete(req.termId)
            this.shellToSession.delete(req.termId)
            this.emit('terminal-exit', { termId: req.termId, exitCode: code ?? null,lost:code==null&&session.status!=='disconnected' })
          })
          resolve()
        }
      )
    })
  }

  writeTerminal(termId: string, data: string): void {
    const entry = this.getShellForTerm(termId)
    entry?.stream.write(data)
  }

  resizeTerminal(termId: string, cols: number, rows: number): void {
    const entry = this.getShellForTerm(termId)
    try {
      entry?.stream.setWindow(rows, cols, 0, 0)
    } catch {
      /* ignore */
    }
  }

  closeTerminal(termId: string): void {
    const entry = this.getShellForTerm(termId)
    try {
      entry?.stream.close()
    } catch {
      /* ignore */
    }
    if (entry) {
      const connId = this.shellToSession.get(termId)
      if (connId) this.sessions.get(connId)?.shells.delete(termId)
      this.shellToSession.delete(termId)
    }
  }

  /** 获取（或建立）SFTP 子系统 */
  async getSftp(connection: Connection, secrets: Record<string, string>): Promise<SFTPWrapper> {
    const session = await this.connect(connection, secrets)
    if (session.sftp) return session.sftp
    return new Promise((resolve, reject) => {
      session.client.sftp((err, sftp) => {
        if (err) {
          reject(err)
          return
        }
        session.sftp = sftp
        sftp.on('close', () => {
          session.sftp = undefined
        })
        resolve(sftp)
      })
    })
  }
}