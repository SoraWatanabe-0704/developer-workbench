import { app, dialog } from 'electron'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lookup } from 'node:dns/promises'
import { createConnection } from 'node:net'
import { join, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { CronExpressionParser } from 'cron-parser'
import { initialLibrary, mask, httpUrl, type Action, type Job, type Schedule, type Library, type Snapshot } from '../../../shared/studio'
import type { AppContext } from '../../appContext'
import { approvedSshExec, type ApproveCommand } from '../ssh/approvedExec'
import { debugServer, portNumber, readBounded } from './debugServer'

const portOpen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createConnection(portNumber(port), '127.0.0.1')
    const end = (ok: boolean) => {
      s.destroy()
      resolve(ok)
    }
    s.setTimeout(1800)
      .once('timeout', () => end(false))
      .once('connect', () => end(true))
      .once('error', () => end(false))
  })
const next = (cron: string) => CronExpressionParser.parse(cron).next().getTime()
// Keep the original resource IDs so project links and API items survive a local recovery.
const tables = [
  'environments',
  'connections',
  'nacos_profiles',
  'resource_links',
  'ai_providers',
  'api_collections',
  'api_items',
  'api_environments',
  'ssh_forwards',
  'favorites'
] as const
const feed = process.env.WORKBENCH_UPDATE_URL
export class StudioRuntime {
  private jobs: Job[] = []
  private stops = new Map<string, () => void>()
  private folder = join(app.getPath('userData'), 'snapshots')
  private schedules: Schedule[]
  private timer: NodeJS.Timeout
  private update = '未检查'
  private updating = false
  constructor(private ctx: AppContext) {
    this.schedules = ctx.settings.getSettingRaw<Schedule[]>('studio.schedule', [])
    this.timer = setInterval(() => this.tick(), 5000)
    this.timer.unref()
    app.once('before-quit', () => this.close())
  }
  close() {
    clearInterval(this.timer)
    for (const stop of this.stops.values()) stop()
  }
  private save() {
    this.ctx.settings.setSettingRaw('studio.schedule', this.schedules)
  }
  private tick() {
    for (const s of this.schedules) {
      if (s.paused || !s.next || s.next > Date.now()) continue
      s.next = next(s.cron)
      this.save()
      void this.task(s.kind + (s.port ? ' ' + s.port : ''), async () => {
        if (s.kind === 'backup') return this.backup()
        if (s.kind === 'update') return this.checkUpdate(false)
        if (!(await portOpen(s.port!))) throw Error('本地端口未监听')
        return '正常'
      })
        .then(
          (res) => (s.last = String(res)),
          (err) => (s.last = String(err))
        )
        .finally(() => this.save())
    }
  }
  private async task<T>(name: string, fn: (job: Job) => Promise<T>) {
    const job: Job = { name, id: randomUUID(), time: Date.now(), state: 'running', detail: '' }
    this.jobs = [job, ...this.jobs.filter((j, i) => i < 99 || j.state === 'running')]
    try {
      const result = await fn(job)
      if (!job.stop && job.state === 'running') job.state = 'done'
      return result
    } catch (e) {
      job.state = 'error'
      job.detail = mask(String(e))
      throw e
    }
  }
  private track(job: Job, stop: () => void) {
    job.stop = true
    this.stops.set(job.id, stop)
    return (failure = false) => {
      this.stops.delete(job.id)
      job.stop = false
      job.state = failure ? 'error' : 'stopped'
    }
  }
  private library() {
    const raw = this.ctx.settings.getSettingRaw<string>('studio.library', '')
    return raw ? (JSON.parse(this.ctx.secure.decrypt(raw)) as { library: Library; revision: number }) : { library: initialLibrary, revision: 0 }
  }
  addProjectConnections(projectId: string, ids: Set<string>) {
    const { library, revision } = this.library()
    const project = library.projects.find(p => p.id === projectId)
    if (!project) throw Error('项目已删除，请刷新后再导入')
    const connections = new Set(project.connections)
    for (const id of ids) connections.add(id)
    if (connections.size === project.connections.length) return
    project.connections = Array.from(connections)
    this.store(library, revision)
  }
  private store(library: Library, revision: number) {
    const data = JSON.stringify({ library, revision: revision + 1 })
    if (data.length > 5000000) throw Error('个人库超过 5M 字符，请清理历史')
    this.ctx.settings.setSettingRaw('studio.library', this.ctx.secure.encrypt(data))
    this.ctx.settings.setSettingRaw('studio.cost', Number(library.limit) || 0)
    this.ctx.broadcast('studio:changed', revision + 1)
    return revision + 1
  }
  private async files() {
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 })
    return (await fs.readdir(this.folder))
      .filter((f) => /^\d{13}-[a-f0-9-]+\.wb$/.test(f))
      .sort()
      .reverse()
  }
  private async backup() {
    const rows = Object.fromEntries(tables.map((table) => [table, this.ctx.db.all('SELECT * FROM ' + table)]))
    const data = this.ctx.secure.encrypt(
      JSON.stringify({ version: 1, rows, settings: this.ctx.settings.get(), library: this.library().library })
    )
    const id = Date.now() + '-' + randomUUID() + '.wb'
    await this.files()
    const file = join(this.folder, id)
    await fs.writeFile(file + '.tmp', data, { mode: 0o600, flag: 'wx' })
    await fs.rename(file + '.tmp', file)
    for (const old of (await this.files()).slice(10)) await fs.rm(join(this.folder, old), { force: true })
    return id
  }
  private async confirm(title: string, detail: string) {
    const r = await dialog.showMessageBox({ type: 'warning', message: title, detail, buttons: ['取消', '确认'], defaultId: 0, cancelId: 0 })
    if (r.response !== 1) throw Error('已取消')
  }
  private async checkUpdate(install: boolean) {
    if (!app.isPackaged || !feed?.startsWith('https://')) throw Error('需要打包版本和 HTTPS 发布源 WORKBENCH_UPDATE_URL')
    if (this.updating) throw Error('更新检查进行中')
    this.updating = true
    try {
      const { autoUpdater } = await import('electron-updater')
      autoUpdater.setFeedURL({ provider: 'generic', url: feed })
      autoUpdater.autoDownload = false
      autoUpdater.autoInstallOnAppQuit = false
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) return (this.update = '已是最新版本')
      this.update = '可更新到 ' + result.updateInfo.version
      if (install) {
        await this.confirm('下载并重启？请先保存工作', this.update)
        await autoUpdater.downloadUpdate()
        autoUpdater.quitAndInstall()
      }
      return this.update
    } finally {
      this.updating = false
    }
  }
  async run(a: Action, approve: ApproveCommand): Promise<unknown> {
    const ctx = this.ctx
    switch (a.type) {
      case 'load':
        return this.library()
      case 'save':
        if (this.library().revision !== a.revision) throw Error('其他窗口已更新，请重新载入')
        return this.store(a.library, a.revision)
      case 'status':
        return {
          jobs: this.jobs.map((j) => ({ ...j, detail: j.detail.slice(-350) })),
          schedules: this.schedules,
          backups: await this.files(),
          memory: Math.round(process.memoryUsage().rss / 1048576),
          update: this.update,
          feed: !!feed && app.isPackaged
        } satisfies Snapshot
      case 'read':
        return this.jobs.find((j) => j.id === a.id)?.detail || ''
      case 'stop':
        this.stops.get(a.id)?.()
        return true
      case 'schedule': {
        const s = a.schedule
        if (s.kind === 'port') portNumber(s.port!)
        if (s.cron.trim().split(/\s+/).length !== 5) throw Error('请使用五段 Cron')
        s.next = next(s.cron)
        this.schedules = [s, ...this.schedules.filter((x) => x.id !== s.id)]
        this.save()
        return true
      }
      case 'unschedule':
        this.schedules = this.schedules.filter((x) => x.id !== a.id)
        this.save()
        return true
      case 'backup':
        return this.task('本地快照', () => this.backup())
      case 'restore': {
        if (!(await this.files()).includes(a.id)) throw Error('不存在的快照')
        const data = JSON.parse(ctx.secure.decrypt(await fs.readFile(join(this.folder, a.id), 'utf8')))
        await this.confirm(
          '合并恢复配置并替换个人库？',
          '恢复缺失的资源，保留相同 ID 的现有记录，替换应用设置和个人库。恢复前会创建本地快照，请先保存工作，完成后重启。'
        )
        await this.backup()
        if (data.version !== 1 || !data.rows || !data.library) throw Error('不支持的备份版本')
        const result = ctx.db.db.transaction(() => {
          const counts: Record<string, number> = {}
          for (const table of tables) {
            counts[table] = 0
            const fields = ctx.db.all<{ name: string }>('PRAGMA table_info(' + table + ')').map((c) => c.name)
            for (const row of data.rows[table] ?? []) {
              const cols = fields.filter((f) => Object.hasOwn(row, f))
              if (!cols.includes('id')) throw Error('无效的备份记录')
              const names = cols.map((c) => '"' + c + '"').join(',')
              const insert =
                'INSERT INTO ' + table + ' (' + names + ') VALUES (' + cols.map(() => '?').join(',') + ') ON CONFLICT(id) DO NOTHING'
              counts[table] += ctx.db.run(insert, ...cols.map((f) => row[f])).changes
            }
          }
          const { knownHosts: _, ...settings } = data.settings
          ctx.settings.update(settings)
          this.store(data.library, this.library().revision)
          return counts
        })()
        ctx.broadcast('connections:changed', null)
        ctx.broadcast('settings:changed', ctx.settings.get())
        return result
      }
      case 'install':
      case 'update':
        return this.task('应用更新', () => this.checkUpdate(a.type === 'install'))
      case 'dns':
        return lookup(a.target, { all: true })
      case 'request':
        return this.task(a.method + ' ' + httpUrl(a.url).host, async () => {
          if (!['GET', 'POST', 'PUT'].includes(a.method)) throw Error('method')
          if (a.method !== 'GET') await this.confirm('确认提交变更？', a.method + ' ' + mask(a.url.split('?')[0]))
          const res = await fetch(httpUrl(a.url), {
            method: a.method,
            headers: a.headers,
            body: a.body,
            redirect: 'error',
            signal: AbortSignal.timeout(15000)
          })
          const text = (await readBounded(res)).toString()
          if (!res.ok) throw Error('HTTP ' + res.status + ' ' + mask(text.slice(0, 300)))
          return text
        })
      case 'mock':
      case 'proxy':
        return this.task(a.type + ' · 127.0.0.1:' + a.port, async (job) => {
          if (a.type === 'proxy') await this.confirm('仅向此目标转发本机调试请求（含 Authorization）', httpUrl(a.url).origin)
          const server = debugServer(
            a.port,
            a.rules,
            a.type === 'proxy' ? a.url : '',
            (line) => (job.detail = (job.detail + mask(line) + '\n').slice(-65536))
          )
          await new Promise<void>((resolve, reject) => server.once('error', reject).listen(a.port, '127.0.0.1', resolve))
          const finish = this.track(job, () => {
            server.close()
            server.closeAllConnections()
            finish()
          })
          return job.id
        })
      case 'service':
        return this.task('服务 · ' + a.service.name, async (job) => {
          const s = a.service
          if (!s.name || !isAbsolute(s.cwd) || !s.command || !Array.isArray(s.args) || !s.args.every((x) => typeof x === 'string'))
            throw Error('需要服务名、绝对工作目录、命令和字符串参数数组')
          const running = (name: string) => this.jobs.some((j) => j.name === '服务 · ' + name && j.stop)
          if (running(s.name)) throw Error('已运行')
          if (s.deps.some((d) => !running(d))) throw Error('请先启动依赖 ' + s.deps.join(', '))
          if (s.port && (await portOpen(s.port))) throw Error('端口已占用')
          await this.confirm(
            '启动本地进程？',
            s.cwd + '\n' + JSON.stringify([s.command, ...s.args]) + '\n环境变量 ' + Object.keys(s.env).join(', ')
          )
          const child = spawn(s.command, s.args, {
            cwd: s.cwd,
            env: { ...process.env, ...s.env },
            shell: false,
            detached: process.platform !== 'win32',
            stdio: ['ignore', 'pipe', 'pipe']
          })
          const log = (s: string) => (job.detail = mask((job.detail + s).slice(-65536)))
          child.stdout.on('data', log)
          child.stderr.on('data', log)
          const finish = this.track(job, () => {
            if (child.pid && process.platform !== 'win32') {
              try {
                process.kill(-child.pid, 'SIGTERM')
              } catch {
                child.kill()
              }
            } else child.kill()
          })
          child.on('error', (e) => {
            log(e.message)
            finish(true)
          })
          child.on('close', (code) => {
            log('\nexit ' + code)
            finish(!!code || job.state === 'error')
          })
          return job.id
        })
      case 'git':
      case 'docker':
        return this.task(a.type + ' ' + a.target.slice(0, 60), async () => {
          const cmd = a.args || []
          const git = a.type === 'git'
          const choices: Record<string, string[]> = git
            ? {
                status: ['status', '--short', '--branch'],
                log: ['log', '--oneline', '-40'],
                diff: ['diff', '--no-ext-diff', '--no-textconv'],
                staged: ['diff', '--cached', '--no-ext-diff', '--no-textconv'],
                show: ['show','--no-ext-diff','--no-textconv','--stat'],
                branches: ['branch', '-avv']
              }
            : {
                ps: ['ps', '-a'],
                stats: ['stats', '--no-stream'],
                images: ['images'],
                network: ['network', 'ls'],
                volume: ['volume', 'ls'],
                compose: ['compose', 'ls'],
                logs: ['logs', '--tail', '250'],
                start: ['start'],
                stop: ['stop'],
                restart: ['restart']
              }
          if (!Object.hasOwn(choices, cmd[0])) throw Error('未知操作')
          const args = [...choices[cmd[0]]]
          if(git&&cmd[0]==='show'){
            if(!/^[a-f0-9]{7,40}$/i.test(cmd[1]))throw Error('Invalid commit')
            args.push(cmd[1])
          }
          if (!git && ['logs', 'start', 'stop', 'restart'].includes(cmd[0])) {
            if (!/^[\w][\w.-]*$/.test(a.target)) throw Error('需要容器 ID 或名称')
            args.push(a.target)
            if (cmd[0] !== 'logs' && !a.ssh) await this.confirm('Docker', args.join(' '))
          }
          if (!git && a.ssh) {
            const res = await approvedSshExec(ctx, a.ssh, 'docker ' + args.join(' '), true, false, approve)
            return mask(res.stdout + res.stderr)
          }
          if (git && !isAbsolute(a.target)) throw Error('需要本地仓库绝对路径')
          const { stdout, stderr } = await promisify(execFile)(
            git ? 'git' : 'docker',
            git ? ['--no-pager', '-c', 'core.fsmonitor=false', ...args] : args,
            { cwd: git ? a.target : undefined, timeout: 20000, maxBuffer: 2097152 }
          )
          return mask(stdout + stderr)
        })
    }
  }
}
