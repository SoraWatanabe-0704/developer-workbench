import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'fs'
import { dirname, join } from 'path'

/**
 * 凭证加密存储
 * - Electron 环境：优先使用系统密钥设施（Windows DPAPI / macOS Keychain，通过 safeStorage）
 * - 不可用时回退：AES-256-GCM + 本地随机密钥文件（0600 权限）
 * 密文格式：  ss:<base64>  |  aes:<iv>:<tag>:<data>
 */
export class SecureStorage {
  private key: Buffer | null = null
  private keyFile: string
  private useSafeStorage = false

  constructor(userDataDir: string) {
    this.keyFile = join(userDataDir, '.workbench.key')
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const electron = require('electron')
      const ss = electron?.safeStorage
      if (ss && typeof ss.isEncryptionAvailable === 'function' && ss.isEncryptionAvailable()) {
        this.useSafeStorage = true
      }
    } catch {
      // 非 Electron 环境（如单元测试）走 AES 回退
    }
  }

  isUsingSystemKeychain(): boolean {
    return this.useSafeStorage
  }

  private getKey(): Buffer {
    if (this.key) return this.key
    mkdirSync(dirname(this.keyFile), { recursive: true })
    if (existsSync(this.keyFile)) {
      const raw = readFileSync(this.keyFile)
      if (raw.length >= 32) {
        this.key = raw.subarray(0, 32)
        return this.key
      }
    }
    const key = randomBytes(32)
    writeFileSync(this.keyFile, key, { mode: 0o600 })
    try {
      chmodSync(this.keyFile, 0o600)
    } catch {
      /* ignore */
    }
    this.key = key
    return key
  }

  encrypt(plain: string): string {
    if (this.useSafeStorage) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { safeStorage } = require('electron')
        return 'ss:' + safeStorage.encryptString(plain).toString('base64')
      } catch {
        // 回退到 AES
      }
    }
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.getKey(), iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `aes:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`
  }

  decrypt(payload: string | null | undefined): string {
    if (!payload) return ''
    if (payload.startsWith('ss:')) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { safeStorage } = require('electron')
      return safeStorage.decryptString(Buffer.from(payload.slice(3), 'base64'))
    }
    if (payload.startsWith('aes:')) {
      const [, ivB64, tagB64, dataB64] = payload.split(':')
      const decipher = createDecipheriv('aes-256-gcm', this.getKey(), Buffer.from(ivB64, 'base64'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
    }
    throw new Error('未知的密文格式')
  }

  encryptJSON(obj: Record<string, string>): string {
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== null && v !== '') clean[k] = String(v)
    }
    return this.encrypt(JSON.stringify(clean))
  }

  decryptJSON(payload: string | null | undefined): Record<string, string> {
    if (!payload) return {}
    try {
      const text = this.decrypt(payload)
      if (!text) return {}
      const parsed = JSON.parse(text)
      return typeof parsed === 'object' && parsed ? (parsed as Record<string, string>) : {}
    } catch {
      return {}
    }
  }
}

/** 指纹脱敏：只保留首尾用于日志/展示 */
export function maskSecret(value: string | undefined | null): string {
  if (!value) return ''
  if (value.length <= 4) return '****'
  return value.slice(0, 2) + '****' + value.slice(-2)
}

/** 对任意文本做凭证脱敏，避免写入日志 */
export function redactSecrets(text: string, secrets: (string | undefined | null)[]): string {
  let out = text
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('***')
    }
  }
  return out
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}