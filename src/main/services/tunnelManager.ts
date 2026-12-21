import net from 'net'
import type { AddressInfo } from 'net'
import type { Connection, ConnectionConfig } from '../../shared/types'
import { connectSshClient, pickEndpointSecrets, type SshEndpointOptions } from './ssh/sshClient'
import type { SettingsService } from './settingsService'

interface TunnelEntry {
  key: string
  server: net.Server
  client: Awaited<ReturnType<typeof connectSshClient>>['client']
  port: number
}

/**
 * SSH 隧道管理器：对任意目标（MySQL/PG/Oracle/SQLServer/Redis/ES）统一提供本地端口转发。
 * 驱动统一连接 127.0.0.1:<本地端口>，流量经 SSH forwardOut 转发到目标。
 */
export class TunnelManager {
  private tunnels = new Map<string, TunnelEntry>()

  constructor(private settings: SettingsService) {}

  static buildSshEndpoint(cfg: ConnectionConfig['sshTunnel'], secrets: Record<string, string>, prefix: string, timeoutMs?: number): SshEndpointOptions {
    if (!cfg) throw new Error('未配置 SSH 隧道')
    const s = pickEndpointSecrets(secrets, prefix)
    return {
      host: cfg.host,
      port: cfg.port || 22,
      username: cfg.username || 'root',
      authType: cfg.authType || 'password',
      password: s.password,
      passphrase: s.passphrase,
      privateKeyPem: s.privateKeyPem,
      privateKeyPath: cfg.privateKeyPath,
      timeoutMs: timeoutMs ?? 15000
    }
  }

  async ensure(key: string, connection: Connection, secrets: Record<string, string>, targetHost: string, targetPort: number): Promise<{ host: string; port: number }> {
    const existing = this.tunnels.get(key)
    if (existing) return { host: '127.0.0.1', port: existing.port }

    const tunnelCfg = connection.config.sshTunnel
    if (!tunnelCfg?.enabled) return { host: targetHost, port: targetPort }

    const endpoint = TunnelManager.buildSshEndpoint(tunnelCfg, secrets, 'sshTunnel.', connection.config.timeoutMs)
    const { client } = await connectSshClient(endpoint, this.settings.getKnownHosts())
    const server = net.createServer((socket) => {
      client.forwardOut('127.0.0.1', 0, targetHost, targetPort, (err, stream) => {
        if (err) {
          socket.destroy()
          return
        }
        socket.pipe(stream).pipe(socket)
        socket.on('error', () => stream.destroy())
        stream.on('error', () => socket.destroy())
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const port = (server.address() as AddressInfo).port
    this.tunnels.set(key, { key, server, client, port })
    client.on('close', () => {
      this.close(key)
    })
    return { host: '127.0.0.1', port }
  }

  close(key: string): void {
    const t = this.tunnels.get(key)
    if (!t) return
    this.tunnels.delete(key)
    try {
      t.server.close()
    } catch {
      /* ignore */
    }
    try {
      t.client.end()
    } catch {
      /* ignore */
    }
  }

  closeAll(): void {
    for (const key of [...this.tunnels.keys()]) this.close(key)
  }
}