import type { Terminal, IMarker } from '@xterm/xterm'
import { createStore } from 'zustand'
import { integrationLine, powerShellLine } from '@shared/terminalIntegration'
import { classifyShellCommand } from '@shared/shellRisk'
import { cleanRecord, environmentBadge, oscPath, safePath, sampleMetrics, sensitive, profile } from '@shared/terminal'
import { redactText } from '@shared/redaction'
import { useApp } from '../store/appStore'
import { api } from '../lib/utils'
import { error } from '../studio/state'
import { tr } from '../lib/dbText'

export type Block = { command: string; output: string; ms: number; code: number; at: number }
export type Frame = { ms: number; line: string }
export type Panel = 'commands' | 'blocks' | 'files' | 'ops' | 'record' | 'settings' | 'broadcast' | null
type Metrics = ReturnType<typeof sampleMetrics> & { down: number; up: number; at: number }
interface State {
  cwd: string
  panel: Panel
  draft: string
  selectedPath: string
  recording: boolean
  frames: Frame[]
  at: number
  phase: 'connecting' | 'ready' | 'exited' | 'error'
  monitoring: boolean
  metrics?: Metrics
  latency?: number
  follow: boolean
  enhanced: boolean
  hint: string
  last?: Block
  retry: number
}
// Keep transcript data window-local, bounded across hosts as well as per host.
const recent = new Map<string, Block[]>()
export const live = new Map<string, Session>()
export function scrub(text: string) {
  return redactText(cleanRecord(text), useApp.getState().settings.aiRedaction).text
}
export function tokenRisk(text: string, cid?: string) {
  const app = useApp.getState(),
    conn = app.connOf(cid)
  const env = environmentBadge(app.envOf(conn?.environmentId))
  const risk = classifyShellCommand(text, {
    rules: app.settings.shellDangerRules,
    isProduction: env.prod,
    denyHighRiskInProduction: app.settings.shellDenyHighRiskInProduction
  })
  return { risk, env, conn }
}
export class Session {
  readonly state = createStore<State>(() => ({
    cwd: '',
    panel: null,
    draft: '',
    selectedPath: '',
    recording: false,
    frames: [],
    at: 0,
    phase: 'connecting',
    monitoring: false,
    follow: false,
    enhanced: false,
    hint: '',
    retry: 0
  }))
  readonly set = this.state.setState
  readonly get = this.state.getState
  private marker?: IMarker
  private col = 0
  private transaction?: { at: number; command: string; lines: string[]; chars: number }
  private started = 0
  private lastCwdCheck = 0
  private recording: Frame[] = []
  private size = 0
  private locked = false
  private term?: Terminal
  private candidate = ''
  reconnect = () => {}
  hover = ''
  intentional = false
  constructor(
    readonly id: string,
    readonly cid: string | undefined,
    readonly shell: string
  ) {}
  get prefs() {
    return profile(useApp.getState().settings, this.cid)
  }
  get conn() {
    return useApp.getState().connOf(this.cid)
  }
  get scope() {
    return this.cid || 'local:' + this.shell
  }
  get history() {
    return recent.get(this.scope) || []
  }
  get name() {
    return this.conn?.name || this.shell
  }
  get position() {
    return this.marker && this.marker.line >= 0 ? { row: this.marker.line, col: this.col } : undefined
  }
  attach(term: Terminal) {
    this.term = term
    live.set(this.id, this)
    this.intentional = false
    this.set({ phase: 'connecting', at: 0, enhanced: false, monitoring: false, metrics: undefined, hint: '', latency: undefined, cwd: '' })
    const listeners = [
      term.parser.registerOscHandler(7, (s) => {
        if (this.prefs.mode === 'native' || term.buffer.active.type === 'alternate') return false
        const dir = oscPath(s)
        if (dir) this.directory(dir)
        return true
      }),
      term.parser.registerOscHandler(133, (s) => {
        if (this.prefs.mode === 'native' || term.buffer.active.type === 'alternate') return false
        const [event, status] = s.split(';')
        if (event === 'B') {
          this.marker?.dispose()
          this.marker = term.registerMarker()
          this.col = term.buffer.active.cursorX
          this.set({ enhanced: true })
        } else if (event === 'D') {
          this.finish(Number(status || 0))
        } else if (event === 'C' || event === 'A') {
          this.marker?.dispose()
          this.marker = undefined
        }
        return true
      }),
      term.onLineFeed(() => this.onLine()),
      term.onData((data) => void this.input(data).catch(error)),
      term.onSelectionChange(() => {
        if (this.prefs.mode !== 'native' && this.prefs.autoCopy && term.hasSelection())
          void navigator.clipboard.writeText(term.getSelection()).catch(() => {})
      }),
      term.onWriteParsed(() => this.suggest()),
      api.terminal.onMonitor((msg) => {
        if (msg.termId !== this.id) return
        if (msg.stopped) {
          this.set({ monitoring: false })
          if (msg.error) error(new Error(msg.error))
          return
        }
        if (msg.output) {
          const m = sampleMetrics(msg.output),
            prev = this.get().metrics,
            at = Date.now()
          const dt = prev ? Math.max(1, (at - prev.at) / 1000) : 1
          this.set({
            metrics: { ...m, at, down: prev ? Math.max(0, (m.rx - prev.rx) / dt) : 0, up: prev ? Math.max(0, (m.tx - prev.tx) / dt) : 0 }
          })
        }
      })
    ]
    term.attachCustomKeyEventHandler((e) => {
      if (
        e.type === 'keydown' &&
        e.key === 'ArrowRight' &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.metaKey &&
        this.candidate &&
        this.get().hint &&
        this.line() === this.candidate
      ) {
        e.preventDefault()
        const rest = this.get().hint
        this.set({ hint: '' })
        void this.input(rest).catch(error)
        return false
      }
      return true
    })
    return () => {
      listeners.forEach((l) => (typeof l === 'function' ? l() : l.dispose()))
      this.marker?.dispose()
      this.marker = undefined
      this.term = undefined
      this.transaction = undefined
      if (live.get(this.id) === this) live.delete(this.id)
      if (this.get().recording) this.stopRecord()
    }
  }
  exit() {
    this.set({ phase: 'exited', monitoring: false, hint: '', metrics: undefined })
    if (this.get().recording) this.stopRecord()
    this.transaction = undefined
  }
  ready() {
    this.set({ phase: 'ready', at: Date.now(), retry: 0 })
    if (!this.cid && this.prefs.mode !== 'native') void this.refreshDirectory()
  }
  async refreshDirectory() {
    const t = this.term
    if (this.cid) {
      const probe = await api.terminal.probe(this.id)
      if (this.term !== t) return
      this.set({ latency: probe.ms })
      if (!this.get().cwd) this.directory(probe.home)
    } else {
      const cwd = await api.terminal.cwd(this.id).catch(() => null)
      if (t && t === this.term && cwd) this.directory(cwd)
    }
  }
  directory(path: string) {
    if (!safePath(path) || path === this.get().cwd) return
    this.set({ cwd: path })
    if (this.cid && this.get().follow) {
      const st = useApp.getState()
      for (const t of st.tabs)
        if (t.type === 'sftp' && t.params.connectionId === this.cid && t.params.followTerminal === this.id) st.updateTabParams(t.id, { path })
    }
  }
  private line() {
    const b = this.term?.buffer.active,
      pos = this.position
    if (!b || !pos || b.type !== 'normal') return ''
    const end = b.baseY + b.cursorY
    if (end < pos.row || end - pos.row > 12) return ''
    let s = ''
    for (let n = pos.row; n <= end; n++) s += b.getLine(n)?.translateToString(n === end, n === pos.row ? pos.col : 0) || ''
    return s
  }
  private suggest() {
    const b = this.term?.buffer.active
    const atEnd = this.position && b && !b.getLine(b.baseY + b.cursorY)?.translateToString(true, b.cursorX)
    const typed = this.position && atEnd && this.prefs.mode !== 'native' && this.prefs.suggestions ? this.line() : ''
    this.candidate = typed
    const suffix = (typed && this.history.find((b) => b.command.startsWith(typed) && b.command !== typed)?.command.slice(typed.length)) || ''
    if (this.get().hint !== suffix) this.set({ hint: suffix })
  }
  private onLine() {
    const b = this.term?.buffer.active,
      block = this.transaction
    if (!b || b.type !== 'normal' || (!this.get().recording && (!block || block.chars >= 24000))) return
    const raw = b.getLine(b.baseY + b.cursorY - 1)?.translateToString(true) || ''
    const line = scrub(raw)
    if (block && block.chars < 24000) {
      block.lines.push(line)
      block.chars += line.length + 1
    }
    if (this.get().recording) {
      this.size += line.length + 1
      this.recording.push({ ms: Date.now() - this.started, line })
      if (this.size >= 500000 || this.recording.length >= 5000) this.stopRecord()
    }
  }
  startRecord() {
    this.recording = []
    this.size = 0
    this.started = Date.now()
    this.set({ recording: true, frames: [] })
  }
  stopRecord() {
    this.set({ recording: false, frames: this.recording.slice() })
  }
  private finish(code: number) {
    const entry = this.transaction
    this.transaction = undefined
    if (!entry || !Number.isInteger(code)) return
    const block = { command: entry.command, ms: Date.now() - entry.at, output: entry.lines.slice(1).join('\n'), at: entry.at, code }
    const list = [block, ...this.history].slice(0, 60)
    recent.delete(this.scope)
    recent.set(this.scope, list)
    if (recent.size > 20) recent.delete(recent.keys().next().value!)
    this.set({ last: block })
    const threshold = this.prefs.notifySeconds
    if (threshold && block.ms >= threshold * 1000) {
      useApp.getState().toast(code ? 'warning' : 'success', this.name + ' · ' + code + ' · ' + (block.ms / 1000).toFixed(1) + 's')
      if (!document.hasFocus()) void api.terminal.notify(this.id, block.ms, code).catch(() => {})
    }
  }
  clear() {
    recent.delete(this.scope)
    this.set({ last: undefined, hint: '' })
  }
  async monitor() {
    const enabled = !this.get().monitoring
    this.set({ monitoring: enabled, metrics: undefined })
    try {
      await api.terminal.monitor(this.id, enabled)
    } catch (e) {
      this.set({ monitoring: false })
      error(e)
    }
  }
  async install(ps: boolean) {
    const t = this.term,
      conn = this.conn,
      app = useApp.getState()
    if (!t || t.buffer.active.type !== 'normal' || this.get().phase !== 'ready' || this.prefs.mode !== 'deep' || this.locked) return
    const env = environmentBadge(app.envOf(conn?.environmentId))
    const line = ps ? powerShellLine : integrationLine(this.prefs.prompt, env.code)
    this.locked = true
    let ok = false
    try {
      ok = await app.confirm({
        title: tr('启用当前会话的 Shell 集成', 'Enable integration for this shell'),
        message: [env.code, this.name, ps ? 'PowerShell 7' : 'Bash / Zsh'].filter(Boolean).join(' · '),
        details: [line],
        requireCheck: tr('已看到空闲且无输入的 Shell 提示符', 'I see an idle shell prompt with no pending input')
      })
    } finally {
      this.locked = false
    }
    if (!ok || this.term !== t || this.conn?.updatedAt !== conn?.updatedAt || this.prefs.mode !== 'deep' || t.buffer.active.type !== 'normal')
      return
    await this.input(line + '\r', true, true)
    t.focus()
  }
  async input(data: string, explicit = false, approved = false) {
    const t = this.term,
      app = useApp.getState()
    if (!t || !data || this.locked || this.get().phase !== 'ready') return
    const paste = data.replace(/^\x1b\[200~/, '').replace(/\x1b\[201~$/, '')
    const multi = !explicit && paste.length > 1 && /[\r\n]/.test(paste)
    const enter = data === '\r' || data === '\n'
    const b = t.buffer.active
    const shell = b.type === 'normal'
    if (explicit && !shell) {
      app.toast('warning', tr('请先退出全屏程序', 'Exit the full-screen program first'))
      return
    }
    const visible = shell && enter ? this.line() : ''
    if (enter || multi || explicit) {
      // Use echoed cells only. Never build a password or history log from keystrokes.
      if (explicit && this.position && this.line().trim()) {
        app.toast('warning', tr('请先清空提示符中的输入', 'Clear the pending input first'))
        return
      }
      const command =
        explicit || multi
          ? paste.replace(/\r\n?/g, '\n')
          : visible || (shell ? b.getLine(b.baseY + b.cursorY)?.translateToString(true) || '' : '')
      const { risk, env, conn } = tokenRisk(command, this.cid)
      if (risk.blocked) {
        app.toast('error', risk.reasons.join(' · '))
        return
      }
      if (!approved && (explicit || multi || risk.requiresConfirm)) {
        this.locked = true
        try {
          const ok = await app.confirm({
            title: multi ? tr('确认多行粘贴', 'Confirm multiline paste') : tr('确认终端命令', 'Confirm terminal command'),
            message: [env.code, this.name, conn?.config.host].filter(Boolean).join(' · '),
            details: [...risk.reasons, scrub(command).slice(0, 4000)],
            tone: risk.requiresConfirm ? 'danger' : 'primary',
            requireText: env.prod && risk.requiresConfirm ? this.name : undefined
          })
          if (!ok || this.term !== t || this.get().phase !== 'ready' || this.conn?.updatedAt !== conn?.updatedAt) return
        } finally {
          this.locked = false
        }
      }
      const entry = explicit ? command.trim() : visible.trim()
      if (
        this.prefs.mode !== 'native' &&
        !approved &&
        !multi &&
        this.position &&
        entry &&
        entry.length < 2000 &&
        !entry.includes('\n') &&
        !sensitive(entry) &&
        scrub(entry) === entry &&
        !entry.includes('__wb_')
      ) {
        this.transaction = { command: entry, at: Date.now(), lines: [], chars: 0 }
      }
      if (enter || explicit) {
        this.marker?.dispose()
        this.marker = undefined
        this.set({ hint: '' })
        if (!this.cid && !this.get().enhanced && this.prefs.mode !== 'native') {
          const check = ++this.lastCwdCheck
          setTimeout(() => {
            if (this.term === t && this.lastCwdCheck === check) void this.refreshDirectory()
          }, 350)
        }
      }
    }
    await api.terminal.write(this.id, data)
  }
  async submit(command: string) {
    if (!command.trim()) return
    await this.input(command.replace(/\r?\n/g, '\r') + '\r', true)
    this.term?.focus()
  }
}
