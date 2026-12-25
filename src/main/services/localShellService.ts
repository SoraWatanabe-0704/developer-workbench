import { EventEmitter } from 'events'
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'child_process'
import { readlinkSync } from 'fs'
import type { TerminalCreateRequest } from '../../shared/types'

interface LocalTermEntry {
  initialCwd: string
  shellFile: string
  pty?: { write(data: string): void; resize(cols: number, rows: number): void; kill(): void; onData(cb: (d: string) => void): void; onExit(cb: (e: { exitCode: number }) => void): void; pid: number }
  child?: ChildProcessWithoutNullStreams
}

/** 本地 Shell / PowerShell 终端（优先使用 node-pty 提供完整 PTY 体验，不可用时回退到 child_process） */
export class LocalShellService extends EventEmitter {
  private terms = new Map<string, LocalTermEntry>()

  has(termId: string): boolean {
    return this.terms.has(termId)
  }

  private async resolveLiveCwd(entry: LocalTermEntry): Promise<string | null> {
    const pid = entry.pty?.pid ?? entry.child?.pid
    if (!pid) return null
    if (process.platform === 'linux') {
      try {
        return readlinkSync(`/proc/${pid}/cwd`)
      } catch {
        return null
      }
    }
    if (process.platform === 'darwin') {
      return await new Promise((resolve) => {
        execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 }, (err, stdout) => {
          if (err) return resolve(null)
          const line = stdout.split(/\r?\n/).find((l) => l.startsWith('n'))
          resolve(line ? line.slice(1) : null)
        })
      })
    }
    return null
  }

  /** 获取本地终端当前工作目录（尽量读取 shell 进程实时 cwd，失败回退初始目录） */
  async getCwd(termId: string): Promise<string | null> {
    const entry = this.terms.get(termId)
    if (!entry) return null
    const live = await this.resolveLiveCwd(entry)
    return live || entry.initialCwd
  }

  /** 供本地终端 Agent 执行单条受控命令，在终端当前目录运行并返回 stdout/stderr/退出码 */
  exec(termId: string, command: string, timeoutMs = 60000): Promise<{ cwd: string; stdout: string; stderr: string; code: number; durationMs: number; timedOut: boolean }> {
    return new Promise(async (resolve) => {
      const entry = this.terms.get(termId)
      if (!entry) {
        resolve({ cwd: '', stdout: '', stderr: '本地终端未连接或已关闭', code: -1, durationMs: 0, timedOut: false })
        return
      }
      const cwd = (await this.getCwd(termId)) || entry.initialCwd
      const started = Date.now()
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let settled = false
      let timer: NodeJS.Timeout | null = null
      const finish = (code: number, extraErr?: string): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        resolve({
          cwd,
          stdout: stdout.slice(-20000),
          stderr: (stderr + (extraErr ? `\n${extraErr}` : '')).slice(-20000),
          code,
          durationMs: Date.now() - started,
          timedOut
        })
      }
      const shellFile = entry.shellFile
      const isWin = process.platform === 'win32'
      const lower = shellFile.toLowerCase()
      const args = isWin
        ? lower.includes('powershell') || lower.includes('pwsh')
          ? ['-NoProfile', '-Command', command]
          : ['/d', '/s', '/c', command]
        : ['-lc', command]
      let child: ChildProcessWithoutNullStreams
      try {
        child = spawn(shellFile, args, { cwd, env: this.buildEnv(), windowsHide: true })
      } catch (e) {
        finish(-1, (e as Error).message)
        return
      }
      timer = setTimeout(() => {
        timedOut = true
        try {
          child.kill('SIGTERM')
        } catch {
          /* ignore */
        }
        setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            /* ignore */
          }
        }, 800)
        finish(-1, `命令执行超时（${Math.round(timeoutMs / 1000)} 秒）`)
      }, timeoutMs)
      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < 40000) stdout += d.toString('utf8')
      })
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < 40000) stderr += d.toString('utf8')
      })
      child.on('error', (err) => finish(-1, err.message))
      child.on('close', (code) => finish(code ?? -1))
    })
  }

  private defaultShell(kind?: string): { file: string; args: string[] } {
    if (process.platform === 'win32') {
      if (kind === 'pwsh') return { file: 'pwsh.exe', args:['-NoLogo'] }
      if (kind === 'powershell') return { file: 'powershell.exe', args: ['-NoLogo'] }
      if (kind === 'cmd') return { file: process.env.COMSPEC || 'cmd.exe', args: [] }
      return { file: 'powershell.exe', args: ['-NoLogo'] }
    }
    if (kind === 'bash') return { file: '/bin/bash', args: ['-l'] }
    if (kind === 'zsh') return { file: '/bin/zsh', args: ['-l'] }
    return { file: process.env.SHELL || '/bin/bash', args: ['-l'] }
  }

  /** 构造终端子进程环境：强制 UTF-8 locale，避免 macOS GUI 启动时继承 C/POSIX locale 导致中文文件名/输出乱码 */
  private buildEnv(): Record<string, string> {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    if (process.platform !== 'win32') {
      const cur = env.LC_ALL || env.LC_CTYPE || env.LANG || ''
      if (!/utf-?8/i.test(cur)) {
        const loc = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8'
        env.LANG = loc
        env.LC_CTYPE = loc
        if (env.LC_ALL && !/utf-?8/i.test(env.LC_ALL)) env.LC_ALL = loc
        else if (!env.LC_ALL) env.LC_ALL = loc
      }
    }
    return env
  }

  create(req: TerminalCreateRequest): void {
    const { file: shell, args: shellArgs } = this.defaultShell(req.shell)
    const cwd = req.cwd || process.env.HOME || process.env.USERPROFILE || process.cwd()
    const env = this.buildEnv()
    if (req.color && !('NO_COLOR' in env)) {
      if(process.platform==='darwin'){
        env.CLICOLOR ??= '1'
        env.LSCOLORS ??= 'Exgxfxdxcxegedabagacad'
      }
      env.LS_COLORS ??= 'di=01;34:ln=36:or=31:ex=32:*.tar=33:*.gz=33:*.zip=33:*.png=35:*.jpg=35:*.yml=33:*.yaml=33:*.json=33'
    }
    let ptyModule: typeof import('node-pty') | null = null
    let ptyError: unknown = null
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      ptyModule = require('node-pty')
    } catch (err) {
      ptyModule = null
      ptyError = err
    }
    if (ptyModule) {
      try {
        const p = ptyModule.spawn(shell, shellArgs, {
          name: 'xterm-256color',
          cols: req.cols || 120,
          rows: req.rows || 30,
          cwd,
          env
        })
        p.onData((data: string) => this.terms.get(req.termId)?.pty===p && this.emit('data', { termId: req.termId, data }))
        p.onExit((e: { exitCode: number }) => {
          if (this.terms.get(req.termId)?.pty!==p) return
          this.terms.delete(req.termId)
          this.emit('exit', { termId: req.termId, exitCode: e.exitCode })
        })
        this.terms.set(req.termId, { initialCwd: cwd, shellFile: shell, pty: p })
        return
      } catch (err) {
        ptyError = err
        /* 回退到 child_process */
      }
    }
    const fallbackArgs = process.platform === 'win32' || shellArgs.includes('-i') ? shellArgs : [...shellArgs, '-i']
    const child = spawn(shell, fallbackArgs, {
      cwd,
      env,
      stdio: 'pipe'
    })
    if (ptyError) {
      const reason = ptyError instanceof Error ? ptyError.message : String(ptyError)
      this.emit('data', { termId: req.termId, data: `\r\n\x1b[33m[本地终端] PTY 初始化失败，已回退到基础交互模式：${reason}\x1b[0m\r\n` })
    }
    child.stdout.on('data', (d: Buffer) => this.terms.get(req.termId)?.child===child && this.emit('data', { termId: req.termId, data: d.toString('utf8') }))
    child.stderr.on('data', (d: Buffer) => this.terms.get(req.termId)?.child===child && this.emit('data', { termId: req.termId, data: d.toString('utf8') }))
    child.on('exit', (code) => {
      if(this.terms.get(req.termId)?.child!==child)return
      this.terms.delete(req.termId)
      this.emit('exit', { termId: req.termId, exitCode: code })
    })
    child.on('error', (err) => {
      if(this.terms.get(req.termId)?.child!==child)return
      this.emit('data', { termId: req.termId, data: `\r\n[本地终端错误] ${err.message}\r\n` })
    })
    this.terms.set(req.termId, { initialCwd: cwd, shellFile: shell, child })
  }

  write(termId: string, data: string): void {
    const t = this.terms.get(termId)
    if (!t) return
    if (t.pty) t.pty.write(data)
    else t.child?.stdin.write(data.replace(/\r/g,'\n'))
  }

  resize(termId: string, cols: number, rows: number): void {
    const t = this.terms.get(termId)
    if (t?.pty) {
      try {
        t.pty.resize(cols, rows)
      } catch {
        /* ignore */
      }
    }
  }

  close(termId: string): void {
    const t = this.terms.get(termId)
    if (!t) return
    this.terms.delete(termId)
    try {
      if (t.pty) t.pty.kill()
      else t.child?.kill()
    } catch {
      /* ignore */
    }
  }

  closeAll(): void {
    for (const id of [...this.terms.keys()]) this.close(id)
  }
}