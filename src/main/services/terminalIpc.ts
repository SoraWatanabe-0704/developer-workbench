import { Notification, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { monitorCommand } from '../../shared/terminal'
import type { TerminalCreateRequest } from '../../shared/types'
import type { AppContext } from '../appContext'
import { approvedSshExec, type ApproveCommand } from './ssh/approvedExec'

type Session = { sender: WebContents; connectionId?: string; watch?: AbortController; lastNotice?: number }
type Handler = (event: IpcMainInvokeEvent, ...args: never[]) => unknown
export function registerTerminals(
  ctx: AppContext,
  h: (name: string, fn: Handler) => void,
  approvalFor: (e: IpcMainInvokeEvent) => ApproveCommand
) {
  const sessions = new Map<string, Session>()
  const observed = new WeakSet<WebContents>()
  function owner(event: IpcMainInvokeEvent, id: string) {
    const session = sessions.get(id)
    if (!session || session.sender !== event.sender) throw Error('终端已关闭或属于其他窗口')
    return session
  }
  function release(id: string) {
    const session = sessions.get(id)
    sessions.delete(id)
    session?.watch?.abort()
    ctx.terminalRouter.close(id)
  }
  function emit(channel: string, p: { termId: string }) {
    const s = sessions.get(p.termId)
    if (!s) return
    if (!s.sender.isDestroyed()) s.sender.send(channel, p)
    if (channel === 'terminal:exit') {
      s.watch?.abort()
      sessions.delete(p.termId)
    }
  }
  for (const [service, prefix] of [
    [ctx.ssh, 'terminal-'],
    [ctx.localShell, '']
  ] as const) {
    service.on(prefix + 'data', (p) => emit('terminal:data', p))
    service.on(prefix + 'exit', (p) => emit('terminal:exit', p))
  }
  h('terminal:create', async ({ sender }, req: TerminalCreateRequest) => {
    const id = req.termId
    if (!id || sessions.has(id)) throw Error('终端 ID 已在使用')
    const s: Session = { sender, connectionId: req.kind === 'ssh' ? req.connectionId : undefined }
    sessions.set(id, s)
    if (!observed.has(sender)) {
      observed.add(sender)
      const cleanup = () => {
        for (const [key, v] of sessions) if (v.sender === sender) release(key)
      }
      sender.once('destroyed', cleanup)
      sender.on('render-process-gone', cleanup)
      sender.on('did-start-navigation', (_e, _url, inPlace, main) => {
        if (main && !inPlace) cleanup()
      })
    }
    try {
      if (req.kind === 'ssh') {
        if (!req.connectionId) throw Error('缺少 SSH 连接')
        const { connection, secrets } = ctx.requireSsh(req.connectionId)
        await ctx.ssh.openShell(req, connection, secrets, () => sessions.get(id) === s)
      } else ctx.localShell.create(req)
      return true
    } catch (e) {
      if (sessions.get(id) === s) sessions.delete(id)
      throw e
    }
  })
  h('terminal:write', (e, id: string, data: string) => {
    owner(e, id)
    ctx.terminalRouter.write(id, data)
    return true
  })
  h('terminal:resize', (e, id: string, cols: number, rows: number) => {
    if (sessions.get(id)?.sender === e.sender) ctx.terminalRouter.resize(id, cols, rows)
    return true
  })
  h('terminal:close', (e, id: string) => {
    if (sessions.get(id)?.sender === e.sender) release(id)
    return true
  })
  h('terminal:cwd', (e, id: string) => (owner(e, id).connectionId ? null : ctx.localShell.getCwd(id)))
  h('terminal:reveal', async (_e, path: string) => {
    if (!isAbsolute(path) || !(await stat(path)).isDirectory()) throw Error('请选择本地目录')
    return shell.openPath(path)
  })
  h('terminal:notify', (e, id: string, ms: number, code: number) => {
    const s = owner(e, id)
    if (!Number.isFinite(ms) || !Number.isInteger(code) || ms < 1000 || !Notification.isSupported() || Date.now() - (s.lastNotice || 0) < 10000)
      return false
    s.lastNotice = Date.now()
    new Notification({
      title: 'Developer Workbench · ' + (s.connectionId ? 'SSH' : 'Terminal'),
      body: 'Exit ' + code + ' · ' + Math.round(ms / 1000) + 's'
    }).show()
    return true
  })
  h('terminal:probe', async (e, id: string) => {
    const cid = owner(e, id).connectionId
    if (!cid) throw Error('SSH only')
    const { connection, secrets } = ctx.requireSsh(cid)
    const sftp = await ctx.ssh.getSftp(connection, secrets)
    const start = performance.now()
    const home = await new Promise<string>((resolve, reject) => sftp.realpath('.', (err, path) => (err ? reject(err) : resolve(path))))
    return { home, ms: Math.round(performance.now() - start) }
  })
  h('terminal:monitor', async (e, id: string, enabled: boolean) => {
    const session = owner(e, id),
      cid = session.connectionId
    session.watch?.abort()
    if (!cid || !enabled) return false
    const controller = new AbortController()
    session.watch = controller
    const current = () => !controller.signal.aborted && sessions.get(id) === session && !session.sender.isDestroyed()
    const { connection } = ctx.requireSsh(cid)
    const prompt = approvalFor(e)
    const valid = () => current() && ctx.requireSsh(cid).connection.updatedAt === connection.updatedAt && !!ctx.ssh.getShellForTerm(id)
    // One explicit, time-limited approval covers only this immutable read-only sampler.
    const until = Date.now() + 300000
    let granted = false
    const poll = async () => {
      if (!current()) return
      try {
        if (Date.now() >= until) {
          session.sender.send('terminal:monitor', { termId: id, stopped: true })
          return
        }
        if (!valid()) throw Error('监控已结束')
        const result = await approvedSshExec(ctx, cid, monitorCommand, true, false, async (target, command, reasons) => {
          if (!granted) granted = await prompt(target, command, ['每 10 秒采样一次，最多 5 分钟 · Every 10 s for up to 5 min', ...reasons])
          return granted && valid() && Date.now() < until && command === monitorCommand
        })
        if (!current()) return
        session.sender.send('terminal:monitor', { termId: id, output: result.stdout.slice(-16384) })
        const timer = setTimeout(() => {
          controller.signal.removeEventListener('abort', cancel)
          void poll()
        }, 10000)
        const cancel = () => clearTimeout(timer)
        controller.signal.addEventListener('abort', cancel, { once: true })
      } catch (err) {
        if (current()) session.sender.send('terminal:monitor', { termId: id, stopped: true, error: String(err) })
      }
    }
    void poll()
    return true
  })
}
