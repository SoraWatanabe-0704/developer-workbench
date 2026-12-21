import { EventEmitter } from 'events'
import { createReadStream, createWriteStream, existsSync, statSync, unlinkSync } from 'fs'
import { basename, posix as pathPosix } from 'path'
import type { SFTPWrapper, Stats } from 'ssh2'
import type { Connection, RemoteFileReadResult, RemoteFileWriteRequest, SftpEntry, SftpListResult, TransferProgress } from '../../shared/types'
import type { SshService } from './sshService'

function formatPermissions(mode: number): string {
  const type = mode & 0o170000
  const prefix = type === 0o040000 ? 'd' : type === 0o120000 ? 'l' : '-'
  const bits = ['r', 'w', 'x', 'r', 'w', 'x', 'r', 'w', 'x']
  let out = prefix
  for (let i = 0; i < 9; i++) {
    out += mode & (1 << (8 - i)) ? bits[i] : '-'
  }
  return out
}

function entryType(mode: number): SftpEntry['type'] {
  const t = mode & 0o170000
  if (t === 0o040000) return 'directory'
  if (t === 0o120000) return 'symlink'
  return 'file'
}

function toEntry(basePath: string, name: string, attrs: Stats): SftpEntry {
  const mode = attrs.mode ?? 0
  const path = basePath === '/' ? `/${name}` : `${basePath.replace(/\/+$/, '')}/${name}`
  return {
    name,
    path,
    type: entryType(mode),
    size: attrs.size ?? 0,
    mtime: attrs.mtime ? attrs.mtime * 1000 : null,
    mode,
    permissions: formatPermissions(mode)
  }
}

function normalizeRemote(path: string): string {
  if (!path) return '/'
  const p = pathPosix.normalize(path.replace(/\\/g, '/'))
  return p.startsWith('/') ? p : '/' + p
}

/** SFTP 远程文件管理（默认使用 SFTP；本地与远程路径严格区分） */
export class SftpService extends EventEmitter {
  private cancelled = new Set<string>()

  constructor(private ssh: SshService) {
    super()
  }

  private async sftpOf(connection: Connection, secrets: Record<string, string>): Promise<SFTPWrapper> {
    return this.ssh.getSftp(connection, secrets)
  }

  async list(connection: Connection, secrets: Record<string, string>, rawPath: string): Promise<SftpListResult> {
    const sftp = await this.sftpOf(connection, secrets)
    const path = normalizeRemote(rawPath || '.')
    const list = await new Promise<{ filename: string; attrs: Stats }[]>((resolve, reject) => {
      sftp.readdir(path, (err, items) => (err ? reject(err) : resolve(items)))
    })
    const entries = list
      .filter((it) => it.filename !== '.' && it.filename !== '..')
      .map((it) => toEntry(path, it.filename, it.attrs))
      .sort((a, b) => {
        if (a.type === 'directory' && b.type !== 'directory') return -1
        if (a.type !== 'directory' && b.type === 'directory') return 1
        return a.name.localeCompare(b.name)
      })
    const parent = path === '/' ? null : pathPosix.dirname(path)
    return { path, entries, parent }
  }

  async stat(connection: Connection, secrets: Record<string, string>, rawPath: string): Promise<SftpEntry> {
    const sftp = await this.sftpOf(connection, secrets)
    const path = normalizeRemote(rawPath)
    const attrs = await new Promise<Stats>((resolve, reject) => sftp.stat(path, (err, st) => (err ? reject(err) : resolve(st))))
    const parent = pathPosix.dirname(path)
    return toEntry(parent === '/' && path === '/' ? '/' : parent, pathPosix.basename(path) || '/', attrs)
  }

  async mkdir(connection: Connection, secrets: Record<string, string>, rawPath: string): Promise<void> {
    const sftp = await this.sftpOf(connection, secrets)
    await new Promise<void>((resolve, reject) => sftp.mkdir(normalizeRemote(rawPath), (err) => (err ? reject(err) : resolve())))
  }

  async rename(connection: Connection, secrets: Record<string, string>, oldPath: string, newPath: string): Promise<void> {
    const sftp = await this.sftpOf(connection, secrets)
    await new Promise<void>((resolve, reject) => sftp.rename(normalizeRemote(oldPath), normalizeRemote(newPath), (err) => (err ? reject(err) : resolve())))
  }

  async delete(connection: Connection, secrets: Record<string, string>, rawPath: string, recursive = true): Promise<void> {
    const sftp = await this.sftpOf(connection, secrets)
    const path = normalizeRemote(rawPath)
    const attrs = await new Promise<Stats>((resolve, reject) => sftp.lstat(path, (err, st) => (err ? reject(err) : resolve(st))))
    const type = entryType(attrs.mode ?? 0)
    if (type === 'directory') {
      if (recursive) {
        const children = await new Promise<{ filename: string; attrs: Stats }[]>((resolve, reject) => sftp.readdir(path, (err, items) => (err ? reject(err) : resolve(items))))
        for (const child of children) {
          if (child.filename === '.' || child.filename === '..') continue
          await this.delete(connection, secrets, pathPosix.join(path, child.filename), true)
        }
      }
      await new Promise<void>((resolve, reject) => sftp.rmdir(path, (err) => (err ? reject(err) : resolve())))
    } else {
      await new Promise<void>((resolve, reject) => sftp.unlink(path, (err) => (err ? reject(err) : resolve())))
    }
  }

  /** 分段读取远程文件（大文件不一次性加载） */
  async readFileChunk(connection: Connection, secrets: Record<string, string>, rawPath: string, offset = 0, length = 256 * 1024): Promise<RemoteFileReadResult> {
    const sftp = await this.sftpOf(connection, secrets)
    const path = normalizeRemote(rawPath)
    const st = await new Promise<Stats>((resolve, reject) => sftp.stat(path, (err, s) => (err ? reject(err) : resolve(s))))
    const size = st.size ?? 0
    const start = Math.max(0, Math.min(offset, size))
    const toRead = Math.min(length, Math.max(0, size - start))
    const buf = Buffer.alloc(toRead)
    if (toRead > 0) {
      const handle = await new Promise<Buffer>((resolve, reject) => sftp.open(path, 'r', (err, fd) => (err ? reject(err) : resolve(fd))))
      try {
        let filled = 0
        while (filled < toRead) {
          const n = await new Promise<number>((resolve, reject) =>
            sftp.read(handle, buf, filled, toRead - filled, start + filled, (err, bytesRead) => (err ? reject(err) : resolve(bytesRead)))
          )
          if (n <= 0) break
          filled += n
        }
      } finally {
        await new Promise<void>((resolve) => sftp.close(handle, () => resolve()))
      }
    }
    const slice = buf.subarray(0, Math.min(toRead, buf.length))
    const binary = slice.includes(0)
    return {
      path,
      content: binary ? '' : slice.toString('utf8'),
      size,
      offset: start,
      length: toRead,
      truncated: start + toRead < size,
      mtime: st.mtime ? st.mtime * 1000 : null,
      binary
    }
  }

  private async readFull(connection: Connection, secrets: Record<string, string>, path: string, maxBytes = 20 * 1024 * 1024): Promise<Buffer> {
    const chunks: Buffer[] = []
    let offset = 0
    for (;;) {
      const chunk = await this.readFileChunk(connection, secrets, path, offset, 512 * 1024)
      const buf = Buffer.from(chunk.content, 'utf8')
      chunks.push(buf)
      offset += chunk.length
      if (!chunk.truncated || offset >= maxBytes) break
    }
    return Buffer.concat(chunks)
  }

  async writeFile(connection: Connection, secrets: Record<string, string>, req: RemoteFileWriteRequest): Promise<{ mtime: number | null }> {
    const sftp = await this.sftpOf(connection, secrets)
    const path = normalizeRemote(req.path)
    // 外部变更检测
    let statMtime: number | null = null
    try {
      const st = await new Promise<Stats>((resolve, reject) => sftp.stat(path, (err, s) => (err ? reject(err) : resolve(s))))
      statMtime = st.mtime ? st.mtime * 1000 : null
      if (!req.force && req.expectedMtime && statMtime && Math.abs(statMtime - req.expectedMtime) > 2000) {
        throw new Error('REMOTE_FILE_CHANGED: 文件在服务器上已被外部修改，请刷新后重试或强制保存')
      }
    } catch (e) {
      if ((e as Error).message.startsWith('REMOTE_FILE_CHANGED')) throw e
      // 文件不存在则新建
    }
    const buf = Buffer.from(req.content, 'utf8')
    const handle = await new Promise<Buffer>((resolve, reject) => sftp.open(path, 'w', (err, fd) => (err ? reject(err) : resolve(fd))))
    try {
      let written = 0
      while (written < buf.length) {
        const n = await new Promise<number>((resolve, reject) =>
          sftp.write(handle, buf, written, buf.length - written, written, (err) => (err ? reject(err) : resolve(buf.length - written)))
        )
        written += n
      }
    } finally {
      await new Promise<void>((resolve) => sftp.close(handle, () => resolve()))
    }
    const st = await new Promise<Stats>((resolve, reject) => sftp.stat(path, (err, s) => (err ? reject(err) : resolve(s))))
    return { mtime: st.mtime ? st.mtime * 1000 : null }
  }

  async writeLocalText(path: string, content: string): Promise<void> {
    const { writeFileSync } = await import('fs')
    writeFileSync(path, content, 'utf8')
  }

  async readLocalText(path: string, offset = 0, length = 256 * 1024): Promise<RemoteFileReadResult> {
    const { openSync, fstatSync, readSync, closeSync } = await import('fs')
    const fd = openSync(path, 'r')
    try {
      const st = fstatSync(fd)
      const start = Math.max(0, Math.min(offset, st.size))
      const toRead = Math.min(length, Math.max(0, st.size - start))
      const buf = Buffer.alloc(toRead)
      if (toRead > 0) readSync(fd, buf, 0, toRead, start)
      const binary = buf.includes(0)
      return {
        path,
        content: binary ? '' : buf.toString('utf8'),
        size: st.size,
        offset: start,
        length: toRead,
        truncated: start + toRead < st.size,
        mtime: st.mtimeMs,
        binary
      }
    } finally {
      closeSync(fd)
    }
  }

  async localStat(path: string): Promise<SftpEntry | null> {
    if (!existsSync(path)) return null
    const st = statSync(path)
    return {
      name: basename(path) || path,
      path,
      type: st.isDirectory() ? 'directory' : 'file',
      size: st.size,
      mtime: st.mtimeMs,
      mode: st.mode,
      permissions: formatPermissions(st.mode)
    }
  }

  /** 列出本地目录（用于双栏文件管理器的本地面板） */
  async listLocal(rawPath: string): Promise<SftpListResult> {
    const fs = await import('fs')
    const pathMod = await import('path')
    const os = await import('os')
    let p = (rawPath || os.homedir()).trim()
    if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = pathMod.join(os.homedir(), p.slice(1))
    p = pathMod.resolve(p)
    const names = fs.readdirSync(p, { withFileTypes: true })
    const entries: SftpEntry[] = []
    for (const d of names) {
      try {
        const full = pathMod.join(p, d.name)
        const st = fs.statSync(full)
        const mode = st.mode
        entries.push({
          name: d.name,
          path: full,
          type: d.isDirectory() ? 'directory' : d.isSymbolicLink() ? 'symlink' : 'file',
          size: st.size,
          mtime: st.mtimeMs,
          mode,
          permissions: formatPermissions(mode)
        })
      } catch {
        /* 忽略无权限条目 */
      }
    }
    entries.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name))
    return { path: p, entries, parent: pathMod.dirname(p) === p ? null : pathMod.dirname(p) }
  }

  async search(connection: Connection, secrets: Record<string, string>, rootPath: string, keyword: string, maxResults = 100): Promise<SftpEntry[]> {
    const kw = keyword.toLowerCase()
    const results: SftpEntry[] = []
    const queue: string[] = [normalizeRemote(rootPath)]
    let visited = 0
    while (queue.length && results.length < maxResults && visited < 2000) {
      const dir = queue.shift()!
      visited++
      let list: SftpListResult
      try {
        list = await this.list(connection, secrets, dir)
      } catch {
        continue
      }
      for (const e of list.entries) {
        if (e.name.toLowerCase().includes(kw)) results.push(e)
        if (e.type === 'directory' && results.length < maxResults) queue.push(e.path)
      }
    }
    return results
  }

  cancelTransfer(id: string): void {
    this.cancelled.add(id)
  }

  private emitProgress(p: TransferProgress): void {
    this.emit('progress', p)
  }

  async upload(connection: Connection, secrets: Record<string, string>, localPath: string, remotePath: string, transferId: string): Promise<void> {
    const sftp = await this.sftpOf(connection, secrets)
    const total = existsSync(localPath) ? statSync(localPath).size : 0
    const fileName = basename(localPath)
    const started = Date.now()
    this.emitProgress({ id: transferId, connectionId: connection.id, direction: 'upload', fileName, localPath, remotePath, transferred: 0, total, percent: 0, status: 'running' })
    try {
      await new Promise<void>((resolve, reject) => {
        const rs = createReadStream(localPath)
        const ws = sftp.createWriteStream(remotePath)
        let transferred = 0
        let lastEmit = 0
        rs.on('data', (chunk: Buffer | string) => {
          if (this.cancelled.has(transferId)) {
            rs.destroy()
            ws.destroy()
            reject(new Error('CANCELLED'))
            return
          }
          transferred += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
          const now = Date.now()
          if (now - lastEmit > 80 || transferred >= total) {
            lastEmit = now
            this.emitProgress({
              id: transferId,
              connectionId: connection.id,
              direction: 'upload',
              fileName,
              localPath,
              remotePath,
              transferred,
              total,
              percent: total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 100,
              status: 'running'
            })
          }
        })
        rs.on('error', reject)
        ws.on('error', reject)
        ws.on('close', () => resolve())
        rs.pipe(ws)
      })
      this.cancelled.delete(transferId)
      this.emitProgress({ id: transferId, connectionId: connection.id, direction: 'upload', fileName, localPath, remotePath, transferred: total, total, percent: 100, status: 'done' })
    } catch (e) {
      const cancelled = (e as Error).message === 'CANCELLED' || this.cancelled.has(transferId)
      this.cancelled.delete(transferId)
      this.emitProgress({
        id: transferId,
        connectionId: connection.id,
        direction: 'upload',
        fileName,
        localPath,
        remotePath,
        transferred: 0,
        total,
        percent: 0,
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? undefined : (e as Error).message
      })
      if (!cancelled) throw e
    }
    void started
  }

  async download(connection: Connection, secrets: Record<string, string>, remotePath: string, localPath: string, transferId: string): Promise<void> {
    const sftp = await this.sftpOf(connection, secrets)
    const fileName = pathPosix.basename(remotePath)
    let total = 0
    try {
      const st = await new Promise<Stats>((resolve, reject) => sftp.stat(remotePath, (err, s) => (err ? reject(err) : resolve(s))))
      total = st.size ?? 0
    } catch {
      total = 0
    }
    this.emitProgress({ id: transferId, connectionId: connection.id, direction: 'download', fileName, localPath, remotePath, transferred: 0, total, percent: 0, status: 'running' })
    try {
      await new Promise<void>((resolve, reject) => {
        const rs = sftp.createReadStream(remotePath)
        const ws = createWriteStream(localPath)
        let transferred = 0
        let lastEmit = 0
        rs.on('data', (chunk: Buffer | string) => {
          if (this.cancelled.has(transferId)) {
            rs.destroy()
            ws.destroy()
            reject(new Error('CANCELLED'))
            return
          }
          transferred += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
          const now = Date.now()
          if (now - lastEmit > 80 || transferred >= total) {
            lastEmit = now
            this.emitProgress({
              id: transferId,
              connectionId: connection.id,
              direction: 'download',
              fileName,
              localPath,
              remotePath,
              transferred,
              total,
              percent: total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0,
              status: 'running'
            })
          }
        })
        rs.on('error', reject)
        ws.on('error', reject)
        ws.on('finish', () => resolve())
        rs.pipe(ws)
      })
      this.cancelled.delete(transferId)
      this.emitProgress({ id: transferId, connectionId: connection.id, direction: 'download', fileName, localPath, remotePath, transferred: total, total, percent: 100, status: 'done' })
    } catch (e) {
      const cancelled = (e as Error).message === 'CANCELLED' || this.cancelled.has(transferId)
      this.cancelled.delete(transferId)
      try {
        if (existsSync(localPath)) unlinkSync(localPath)
      } catch {
        /* ignore */
      }
      this.emitProgress({
        id: transferId,
        connectionId: connection.id,
        direction: 'download',
        fileName,
        localPath,
        remotePath,
        transferred: 0,
        total,
        percent: 0,
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? undefined : (e as Error).message
      })
      if (!cancelled) throw e
    }
  }
}