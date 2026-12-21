import { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { AlertTriangle, PlugZap, RefreshCw, Server, SquareTerminal } from 'lucide-react'
import type { WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, errMsg } from '../lib/utils'
import { Badge, Button, Spinner } from '../components/ui'
import { appendTerminalOutput, clearTerminalOutput } from '../lib/terminalBuffer'

function xtermTheme(dark: boolean): Record<string, string> {
  return dark
    ? {
        background: '#12141b',
        foreground: '#e2e8f0',
        cursor: '#60a5fa',
        selectionBackground: '#1e3a5f',
        black: '#0f172a',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e2e8f0'
      }
    : {
        background: '#ffffff',
        foreground: '#0f172a',
        cursor: '#2563eb',
        selectionBackground: '#bfdbfe',
        black: '#0f172a',
        red: '#dc2626',
        green: '#16a34a',
        yellow: '#d97706',
        blue: '#2563eb',
        magenta: '#9333ea',
        cyan: '#0891b2',
        white: '#e2e8f0'
      }
}

export function TerminalView({ tab, active = true }: { tab: WorkspaceTab; active?: boolean }): React.JSX.Element {
  const termId = tab.params.path || tab.params.title || tab.id
  const kind = tab.params.termKind ?? 'local'
  const connectionId = tab.params.connectionId
  const shell = tab.params.shell ?? 'bash'
  const connections = useApp((s) => s.connections)
  const themeResolved = useApp((s) => s.themeResolved)
  const toast = useApp((s) => s.toast)
  const conn = connections.find((c) => c.id === connectionId)

  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [phase, setPhase] = useState<'connecting' | 'ready' | 'error' | 'exited'>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const themeRef = useRef(themeResolved)

  // 主题切换
  useEffect(() => {
    themeRef.current = themeResolved
    if (termRef.current) termRef.current.options.theme = xtermTheme(themeResolved === 'dark')
  }, [themeResolved])

  // 从隐藏标签页切回时：重新按容器尺寸 fit 并聚焦（会话本身一直保留，不重建）
  useEffect(() => {
    if (!active) return
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit()
        termRef.current?.focus()
      } catch {
        /* ignore */
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [active])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    setPhase('connecting')
    setError(null)
    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
      theme: xtermTheme(themeRef.current === 'dark'),
      scrollback: 5000,
      allowProposedApi: true,
      convertEol: true
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    try {
      term.loadAddon(new WebLinksAddon())
    } catch {
      /* ignore */
    }
    term.open(el)
    fitRef.current = fit
    termRef.current = term
    try {
      fit.fit()
    } catch {
      /* ignore */
    }

    let disposed = false
    const offData = api.events.onTerminalData((p) => {
      if (p.termId === termId && !disposed) {
        appendTerminalOutput(termId, p.data)
        term.write(p.data)
      }
    })
    const offExit = api.events.onTerminalExit((p) => {
      if (p.termId === termId && !disposed) {
        term.write(`\r\n\x1b[33m[进程已退出${p.exitCode !== null ? '，退出码 ' + p.exitCode : ''}]\x1b[0m\r\n`)
        setPhase('exited')
      }
    })
    const dataDisp = term.onData((data) => {
      void api.terminal.write(termId, data).catch(() => undefined)
    })
    const resizeDisp = term.onResize(({ cols, rows }) => {
      void api.terminal.resize(termId, cols, rows).catch(() => undefined)
    })

    const ro = new ResizeObserver(() => {
      try {
        fit.fit()
      } catch {
        /* ignore */
      }
    })
    ro.observe(el)

    void (async () => {
      try {
        await api.terminal.create({ termId, kind, connectionId, shell, cols: term.cols, rows: term.rows })
        if (!disposed) {
          setPhase('ready')
          term.focus()
        }
      } catch (e) {
        if (!disposed) {
          setError(errMsg(e))
          setPhase('error')
        }
      }
    })()

    return () => {
      disposed = true
      ro.disconnect()
      offData()
      offExit()
      dataDisp.dispose()
      resizeDisp.dispose()
      void api.terminal.close(termId).catch(() => undefined)
      clearTerminalOutput(termId)
      term.dispose()
      termRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId, kind, connectionId, shell, attempt])

  const reconnect = (): void => {
    setAttempt((a) => a + 1)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card" style={{ background: themeResolved === 'dark' ? '#12141b' : '#ffffff' }}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        {kind === 'ssh' ? <Server size={14} className="text-indigo-500" /> : <SquareTerminal size={14} className="text-teal-600" />}
        <span className="text-[12.5px] font-semibold">{kind === 'ssh' ? `SSH · ${conn?.name ?? connectionId ?? ''}` : `本地终端 · ${shell}`}</span>
        {kind === 'ssh' && conn && (
          <span className="text-[11.5px] text-muted-foreground">
            {conn.config.username}@{conn.config.host}:{conn.config.port}
          </span>
        )}
        <Badge color={phase === 'ready' ? 'green' : phase === 'connecting' ? 'amber' : 'red'}>
          {phase === 'ready' ? '已连接' : phase === 'connecting' ? '连接中' : phase === 'exited' ? '已退出' : '连接失败'}
        </Badge>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={reconnect}>
            重新连接
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={<PlugZap size={12} />}
            onClick={async () => {
              try {
                if (kind === 'ssh' && connectionId) await api.ssh.disconnect(connectionId)
                else await api.terminal.close(termId)
                toast('info', '已断开')
              } catch (e) {
                toast('error', errMsg(e))
              }
            }}
          >
            断开
          </Button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        {phase === 'connecting' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/5 text-[12.5px] text-muted-foreground">
            <Spinner size={14} /> 正在建立{kind === 'ssh' ? ' SSH ' : '本地 '}会话…
          </div>
        )}
        {phase === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card/95 p-6 text-center">
            <AlertTriangle size={26} className="text-destructive" />
            <div className="text-[13.5px] font-medium">无法创建终端会话</div>
            <div className="max-w-[480px] break-all text-[12.5px] text-muted-foreground">{error}</div>
            {error?.includes('指纹') || error?.includes('host key') || error?.includes('Host key') || error?.includes('主机') ? (
              <div className="text-[12px] text-muted-foreground">请先到「连接管理」编辑该 SSH 连接并点击「测试连接」，在指纹确认面板中信任主机指纹后再重试。</div>
            ) : null}
            <div className="flex gap-2">
              <Button variant="primary" size="sm" icon={<RefreshCw size={13} />} onClick={reconnect}>
                重试
              </Button>
              <Button variant="outline" size="sm" onClick={() => useApp.getState().setActiveModule('connections')}>
                前往连接管理
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}