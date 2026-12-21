import { Client, type ConnectConfig } from 'ssh2'
import { readFileSync } from 'fs'

export interface SshEndpointOptions {
  host: string
  port: number
  username: string
  authType: 'password' | 'privateKey'
  password?: string
  privateKeyPath?: string
  privateKeyPem?: string
  passphrase?: string
  keepAliveInterval?: number
  timeoutMs?: number
}

export class SshHostKeyError extends Error {
  constructor(
    public reason: 'unknown' | 'mismatch',
    public host: string,
    public port: number,
    public fingerprint: string,
    public previous?: string
  ) {
    super(reason === 'unknown' ? `首次连接 ${host}:${port}，需要确认主机指纹` : `主机指纹不匹配 ${host}:${port}，可能存在中间人攻击`)
    this.name = 'SshHostKeyError'
  }
}

function resolvePrivateKey(opts: SshEndpointOptions): string {
  if (opts.privateKeyPem && opts.privateKeyPem.includes('BEGIN')) return opts.privateKeyPem
  if (opts.privateKeyPath) {
    const content = readFileSync(opts.privateKeyPath, 'utf8')
    return content
  }
  if (opts.privateKeyPem) return opts.privateKeyPem
  throw new Error('未配置 SSH 私钥（请填写私钥路径或私钥内容）')
}

function buildAuth(opts: SshEndpointOptions): Partial<ConnectConfig> {
  if (opts.authType === 'privateKey') {
    return {
      privateKey: resolvePrivateKey(opts),
      passphrase: opts.passphrase || undefined
    }
  }
  return { password: opts.password || '' }
}

/**
 * 建立 SSH 连接（支持跳板机 / 主机指纹校验）
 * 首次连接必须校验主机指纹：未知指纹或指纹变化都会拒绝连接并抛出 SshHostKeyError，
 * 需由用户在界面确认信任后写入 knownHosts 再重连。
 */
export async function connectSshClient(
  opts: SshEndpointOptions,
  knownHosts: Record<string, string>,
  jump?: SshEndpointOptions,
  onStatus?: (status: 'connecting' | 'connected' | 'disconnected' | 'error', message?: string) => void
): Promise<{ client: Client; jumpClient?: Client }> {
  let jumpClient: Client | undefined
  if (jump) {
    const jumpRes = await openSingleClient(jump, knownHosts, undefined, onStatus)
    jumpClient = jumpRes.client
  }
  try {
    const { client } = await openSingleClient(opts, knownHosts, jumpClient, onStatus)
    return { client, jumpClient }
  } catch (e) {
    try {
      jumpClient?.end()
    } catch {
      /* ignore */
    }
    throw e
  }
}

function openSingleClient(
  opts: SshEndpointOptions,
  knownHosts: Record<string, string>,
  sock: Client | undefined,
  onStatus?: (status: 'connecting' | 'connected' | 'disconnected' | 'error', message?: string) => void
): Promise<{ client: Client }> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    let hostKeyInfo: { status: 'ok' | 'unknown' | 'mismatch'; fingerprint: string; previous?: string } | null = null
    let settled = false
    const hostKey = `${opts.host}:${opts.port}`

    onStatus?.('connecting')
    client.on('ready', () => {
      if (settled) return
      settled = true
      onStatus?.('connected')
      resolve({ client })
    })
    client.on('error', (err: Error) => {
      if (settled) {
        onStatus?.('error', err.message)
        return
      }
      settled = true
      if (hostKeyInfo && hostKeyInfo.status !== 'ok') {
        reject(new SshHostKeyError(hostKeyInfo.status, opts.host, opts.port, hostKeyInfo.fingerprint, hostKeyInfo.previous))
      } else {
        reject(err)
      }
    })
    client.on('close', () => {
      onStatus?.('disconnected')
    })
    client.on('end', () => {
      onStatus?.('disconnected')
    })

    const config: ConnectConfig = {
      host: opts.host,
      port: opts.port,
      username: opts.username,
      readyTimeout: opts.timeoutMs ?? 15000,
      keepaliveInterval: opts.keepAliveInterval ?? 15000,
      keepaliveCountMax: 3,
      hostHash: 'sha256',
      hostVerifier: (hash: string) => {
        // ssh2 在指定 hostHash 时传入的是摘要字符串
        const fp = `SHA256:${hash}`
        const known = knownHosts[hostKey]
        if (!known) {
          hostKeyInfo = { status: 'unknown', fingerprint: fp }
          return false
        }
        if (known !== fp) {
          hostKeyInfo = { status: 'mismatch', fingerprint: fp, previous: known }
          return false
        }
        hostKeyInfo = { status: 'ok', fingerprint: fp }
        return true
      },
      ...buildAuth(opts)
    }
    if (sock) {
      config.sock = sock as unknown as never
    }
    try {
      client.connect(config)
    } catch (e) {
      if (!settled) {
        settled = true
        reject(e as Error)
      }
    }
  })
}

/** 将连接配置拆解为目标/跳板机端点的辅助函数 */
export function pickEndpointSecrets(secrets: Record<string, string>, prefix: string): { password?: string; passphrase?: string; privateKeyPem?: string } {
  return {
    password: secrets[`${prefix}password`],
    passphrase: secrets[`${prefix}passphrase`],
    privateKeyPem: secrets[`${prefix}privateKeyPem`]
  }
}