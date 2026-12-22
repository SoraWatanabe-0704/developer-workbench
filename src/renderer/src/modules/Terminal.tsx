import { resolveFont } from '@shared/fonts'
import { uiText } from '../lib/i18n'
import { useEffect, useRef, useState, useCallback } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { AlertTriangle, Bookmark, ChevronDown, ChevronUp, Columns2, PlugZap, Plus, RefreshCw, Search, Server, SquareTerminal, Trash2, X } from 'lucide-react'
import type { QueryFavorite, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, errMsg } from '../lib/utils'
import { Badge, Button, IconButton, Spinner } from '../components/ui'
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

interface PaneProps {
  termId: string
  kind: 'local' | 'ssh'
  connectionId?: string
  shell: string
  active: boolean
  onActivate: () => void
  showSearch: boolean
}

function TerminalPane({ termId, kind, connectionId, shell, active, onActivate, showSearch }: PaneProps): React.JSX.Element {
  const font = resolveFont(useApp(s => s.settings), kind)
  const themeResolved = useApp((s) => s.themeResolved)
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const [phase, setPhase] = useState<'connecting' | 'ready' | 'error' | 'exited'>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const themeRef = useRef(themeResolved)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    themeRef.current = themeResolved
    if (termRef.current) termRef.current.options.theme = xtermTheme(themeResolved === 'dark')
  }, [themeResolved])

  // Update the existing renderer without reopening the PTY or SSH channel.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options = {
      fontSize: font.size, fontFamily: font.family, fontWeight: font.weight,
      lineHeight: font.lineHeight || 1
    }
    const frame = requestAnimationFrame(() => {
      if (containerRef.current?.clientWidth) fitRef.current?.fit()
    })
    return () => cancelAnimationFrame(frame)
  }, [font.size, font.family, font.weight, font.lineHeight])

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
      fontSize: font.size,
      fontFamily: font.family,
      fontWeight: font.weight,
      lineHeight: font.lineHeight || 1,
      theme: xtermTheme(themeRef.current === 'dark'),
      scrollback: 5000,
      allowProposedApi: true,
      convertEol: true
    })
    const fit = new FitAddon()
    const searchAddon = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(searchAddon)
    searchAddonRef.current = searchAddon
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
        const status = p.exitCode === null ? uiText('Terminal.ProcessExited') : uiText('Terminal.ExitWithCode', p.exitCode)
        term.write('\r\n\x1b[33m[' + status + ']\x1b[0m\r\n')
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
      if (!el.clientWidth || !el.clientHeight) return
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
          void api.terminal.resize(termId, term.cols, term.rows).catch(() => undefined)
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
      searchAddonRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId, kind, connectionId, shell, attempt])

  const reconnect = (): void => {
    setAttempt((a) => a + 1)
  }

  const find = (direction: 'next' | 'prev'): void => {
    const q = searchQuery.trim()
    if (!q) return
    if (direction === 'next') searchAddonRef.current?.findNext(q, { caseSensitive: false, incremental: false })
    else searchAddonRef.current?.findPrevious(q, { caseSensitive: false, incremental: false })
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" style={{ background: themeResolved === 'dark' ? '#12141b' : '#ffffff' }} onMouseDown={onActivate}>
      {showSearch && (
        <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border bg-panel px-2">
          <Search size={13} className="text-muted-foreground" />
          <input
            autoFocus
            className="field-sm h-6 min-w-0 flex-1 max-w-[280px] text-[11.5px]"
            placeholder={uiText('Terminal.SearchOutputEnterForNextShift')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                find(e.shiftKey ? 'prev' : 'next')
              }
            }}
          />
          <IconButton size="sm" title={uiText('Terminal.Previous')} onClick={() => find('prev')}><ChevronUp size={13} /></IconButton>
          <IconButton size="sm" title={uiText('Terminal.Next')} onClick={() => find('next')}><ChevronDown size={13} /></IconButton>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div data-font-scope={kind} ref={containerRef} className="absolute inset-0" />
        {phase === 'connecting' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/5 text-[12.5px] text-muted-foreground">
            <Spinner size={14} />  {uiText('Terminal.Starting')}{kind === 'ssh' ? ' SSH ' : uiText('Terminal.Local')}{uiText('Terminal.Session')}</div>
        )}
        {phase === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card/95 p-6 text-center">
            <AlertTriangle size={26} className="text-destructive" />
            <div className="text-[13.5px] font-medium">{uiText('Terminal.CannotOpenTerminal')}</div>
            <div className="max-w-[480px] break-all text-[12.5px] text-muted-foreground">{error}</div>
            {error?.includes('指纹') || error?.includes('host key') || error?.includes('Host key') || error?.includes('主机') ? (
              <div className="text-[12px] text-muted-foreground">{uiText('Terminal.EditTheSshConnectionAndTest')}</div>
            ) : null}
            <div className="flex gap-2">
              <Button variant="primary" size="sm" icon={<RefreshCw size={13} />} onClick={reconnect}>
                {uiText('Common.Retry')}</Button>
              <Button variant="outline" size="sm" onClick={() => useApp.getState().setActiveModule('connections')}>
                {uiText('Terminal.ManageConnections')}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function TerminalView({ tab, active = true }: { tab: WorkspaceTab; active?: boolean }): React.JSX.Element {
  const termId = tab.params.path || tab.params.title || tab.id
  const kind = tab.params.termKind ?? 'local'
  const connectionId = tab.params.connectionId
  const shell = tab.params.shell ?? 'bash'
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const conn = connections.find((c) => c.id === connectionId)

  const [split, setSplit] = useState(false)
  const [activePane, setActivePane] = useState<'main' | 'split'>('main')
  const [searchOpen, setSearchOpen] = useState(false)
  const [snippetOpen, setSnippetOpen] = useState(false)
  const [snippets, setSnippets] = useState<QueryFavorite[]>([])
  const [snipName, setSnipName] = useState('')
  const [snipCmd, setSnipCmd] = useState('')
  const [reconnectNonce, setReconnectNonce] = useState(0)

  const splitTermId = `${termId}:split`
  const activeTermId = split && activePane === 'split' ? splitTermId : termId
  const snippetScope = kind === 'ssh' ? connectionId ?? null : null

  const loadSnippets = useCallback(async () => {
    try {
      setSnippets(await api.favorites.list('shell', snippetScope))
    } catch {
      setSnippets([])
    }
  }, [snippetScope])

  useEffect(() => {
    if (snippetOpen) void loadSnippets()
  }, [snippetOpen, loadSnippets])

  const saveSnippet = async (): Promise<void> => {
    if (!snipName.trim() || !snipCmd.trim()) return toast('warning', uiText('Terminal.EnterANameAndCommand'))
    try {
      await api.favorites.save({ module: 'shell', connectionId: snippetScope, name: snipName.trim(), content: snipCmd.trim() })
      setSnipName('')
      setSnipCmd('')
      void loadSnippets()
      toast('success', uiText('Terminal.SnippetSaved'))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const runSnippet = (content: string): void => {
    void api.terminal.write(activeTermId, content + '\r').catch(() => undefined)
  }


  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        {kind === 'ssh' ? <Server size={14} className="text-indigo-500" /> : <SquareTerminal size={14} className="text-teal-600" />}
        <span className="text-[12.5px] font-semibold">{kind === 'ssh' ? `SSH · ${conn?.name ?? connectionId ?? ''}` : uiText('AiPanel.LocalTerminal', shell)}</span>
        {kind === 'ssh' && conn && (
          <span className="text-[11.5px] text-muted-foreground">
            {conn.config.username}@{conn.config.host}:{conn.config.port}
          </span>
        )}
        {split && <Badge color="blue">{uiText('Terminal.Split')} {activePane === 'split' ? uiText('Terminal.Right') : uiText('Terminal.Left')}{uiText('Terminal.Activate')}</Badge>}
        <div className="ml-auto flex items-center gap-1">
          <IconButton size="sm" title={uiText('Terminal.FindInTerminal')} active={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
            <Search size={13} />
          </IconButton>
          <IconButton size="sm" title={split ? uiText('Terminal.CloseSplit') : uiText('Terminal.SplitHorizontallyWithANewTerminal')} active={split} onClick={() => { setSplit((v) => !v); setActivePane('main') }}>
            <Columns2 size={13} />
          </IconButton>
          <IconButton size="sm" title={uiText('Terminal.Snippets')} active={snippetOpen} onClick={() => setSnippetOpen((v) => !v)}>
            <Bookmark size={13} />
          </IconButton>
          <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={() => setReconnectNonce((n) => n + 1)}>
            {uiText('Terminal.Reconnect')}</Button>
          <Button
            variant="ghost"
            size="xs"
            icon={<PlugZap size={12} />}
            onClick={async () => {
              try {
                if (kind === 'ssh' && connectionId) await api.ssh.disconnect(connectionId)
                else await api.terminal.close(activeTermId)
                toast('info', uiText('Terminal.Disconnected'))
              } catch (e) {
                toast('error', errMsg(e))
              }
            }}
          >
            {uiText('Common.Disconnect')}</Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1">
          <div className={split ? 'flex w-1/2 min-w-0 border-r border-border' : 'flex min-w-0 flex-1'}>
            <TerminalPane
              key={`${termId}:${reconnectNonce}`}
              termId={termId}
              kind={kind}
              connectionId={connectionId}
              shell={shell}
              active={active && activePane === 'main'}
              onActivate={() => setActivePane('main')}
              showSearch={searchOpen}
            />
          </div>
          {split && (
            <div className="flex w-1/2 min-w-0">
              <TerminalPane
                key={`${splitTermId}:${reconnectNonce}`}
                termId={splitTermId}
                kind={kind}
                connectionId={connectionId}
                shell={shell}
                active={active && activePane === 'split'}
                onActivate={() => setActivePane('split')}
                showSearch={searchOpen}
              />
            </div>
          )}
        </div>

        {snippetOpen && (
          <div className="flex w-[250px] shrink-0 flex-col border-l border-border bg-panel">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-2.5">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold"><Bookmark size={13} />  {uiText('Terminal.Snippets')}</span>
              <IconButton size="sm" title={uiText('Common.Close')} onClick={() => setSnippetOpen(false)}><X size={13} /></IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snippets.length === 0 && <div className="p-2 text-center text-[11.5px] text-muted-foreground">{uiText('Terminal.SaveACommandAndClickThe')}</div>}
              {snippets.map((s) => (
                <div key={s.id} className="mb-1.5 rounded-lg border border-border bg-card p-2">
                  <div className="flex items-center gap-1">
                    <button className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:text-primary" title={uiText('Terminal.SendToActiveTerminal')} onClick={() => runSnippet(s.content)}>{s.name}</button>
                    <IconButton size="sm" title={uiText('Terminal.DeleteSnippet')} onClick={async () => { await api.favorites.remove(s.id).catch(() => undefined); void loadSnippets() }}><Trash2 size={11} className="text-destructive" /></IconButton>
                  </div>
                  <div className="mt-1 line-clamp-2 break-all font-mono text-[10.5px] text-muted-foreground">{s.content}</div>
                </div>
              ))}
            </div>
            <div className="shrink-0 space-y-1.5 border-t border-border p-2">
              <input className="field-sm w-full text-[11.5px]" placeholder={uiText('Terminal.SnippetName')} value={snipName} onChange={(e) => setSnipName(e.target.value)} />
              <textarea className="field-sm h-[54px] w-full resize-none py-1 font-mono text-[11px]" placeholder={uiText('Terminal.CommandEGDockerPsA')} value={snipCmd} onChange={(e) => setSnipCmd(e.target.value)} />
              <Button variant="primary" size="xs" icon={<Plus size={11} />} className="w-full" onClick={() => void saveSnippet()}>{uiText('Terminal.SaveSnippet')}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
