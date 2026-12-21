import { appendFileSync, existsSync, mkdirSync, statSync, renameSync } from 'fs'
import { join } from 'path'

/**
 * 本地运行日志（按大小轮转）。
 * 注意：调用方不得传入明文密码/Token；这里再做一次常识性过滤。
 */
export class FileLogger {
  private logFile: string
  private maxSize = 5 * 1024 * 1024 // 5MB

  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true })
    this.logFile = join(dir, 'workbench.log')
    this.rotateIfNeeded()
  }

  getLogFilePath(): string {
    return this.logFile
  }

  private rotateIfNeeded(): void {
    try {
      if (existsSync(this.logFile) && statSync(this.logFile).size > this.maxSize) {
        renameSync(this.logFile, join(this.dir, `workbench-${Date.now()}.log`))
      }
    } catch {
      /* ignore */
    }
  }

  private write(level: string, scope: string, message: string, meta?: unknown): void {
    this.rotateIfNeeded()
    let line = `${new Date().toISOString()} [${level}] [${scope}] ${message}`
    if (meta !== undefined) {
      try {
        line += ' ' + (typeof meta === 'string' ? meta : JSON.stringify(meta))
      } catch {
        /* ignore */
      }
    }
    line = line.replace(/(password|passwd|token|apiKey|secret|authorization)\s*[:=]\s*["']?[^"'\s,}]+/gi, '$1=***')
    try {
      appendFileSync(this.logFile, line + '\n', 'utf8')
    } catch {
      /* ignore */
    }
  }

  info(scope: string, message: string, meta?: unknown): void {
    this.write('INFO', scope, message, meta)
  }

  warn(scope: string, message: string, meta?: unknown): void {
    this.write('WARN', scope, message, meta)
  }

  error(scope: string, message: string, meta?: unknown): void {
    this.write('ERROR', scope, message, meta)
  }
}