import { resolveFont } from '@shared/fonts'
import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Columns2,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Server,
  SquareTerminal,
  Trash2,
  X
} from 'lucide-react'
import type { QueryFavorite, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, errMsg } from '../lib/utils'
import { Badge, Button, IconButton, Spinner } from '../components/ui'
import { appendTerminalOutput, clearTerminalOutput } from '../lib/terminalBuffer'

import { useStore } from 'zustand'
import { environmentBadge, palette, profile } from '@shared/terminal'
import { expand } from '@shared/studio'
import { project, error as report } from '../studio/state'
import { Session, live } from '../terminal/session'
import { decorate } from '../terminal/paint'
import { addLinks, upload } from '../terminal/paths'
import { SessionBar, Dock } from '../terminal/Controls'

interface PaneProps {
  tab: WorkspaceTab
  termId: string
  kind: 'local' | 'ssh'
  connectionId?: string
  shell: string
  active: boolean
  onActivate: () => void
  showSearch: boolean
}

function TerminalPane({ tab, termId, kind, connectionId, shell, active, onActivate, showSearch }: PaneProps): React.JSX.Element {
  const font = resolveFont(
    useApp((s) => s.settings),
    kind
  )
  const themeResolved = useApp((s) => s.themeResolved)
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const activeRef = useRef(active)
  const fitRef = useRef<FitAddon | null>(null)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const settings = useApp((s) => s.settings)
  const session = useMemo(() => new Session(termId, connectionId, shell), [termId, connectionId, shell])
  const phase = useStore(session.state, (s) => s.phase)
  const prefs = useMemo(() => profile(settings, connectionId), [settings.terminalOptions, connectionId])
  const cwd = tab.params.terminalCwd
  const dark = themeResolved === 'dark'
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const retryTimes = useRef<number[]>([])
  session.reconnect = () => {
    retryTimes.current = []
    session.set({ retry: 0 })
    setAttempt((a) => a + 1)
  }

  // Update the existing renderer without reopening the PTY or SSH channel.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options = {
      fontSize: font.size,
      fontFamily: font.family,
      fontWeight: font.weight,
      lineHeight: font.lineHeight || 1
    }
    const frame = requestAnimationFrame(() => {
      if (containerRef.current?.clientWidth) fitRef.current?.fit()
    })
    return () => cancelAnimationFrame(frame)
  }, [font.size, font.family, font.weight, font.lineHeight])

  useEffect(() => {
    activeRef.current = active
    if (!active) return
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit()
      } catch {
        /* ignore */
      }
      try {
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
    session.set({ phase: 'connecting' })
    setError(null)
    const term = new XTerm({
      cursorBlink: true,
      fontSize: font.size,
      fontFamily: font.family,
      fontWeight: font.weight,
      lineHeight: font.lineHeight || 1,
      theme: palette(prefs, dark).theme,
      scrollback: prefs.scrollback,
      allowProposedApi: true,
      convertEol: true
    })
    const fit = new FitAddon()
    const searchAddon = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(searchAddon)
    searchAddonRef.current = searchAddon
    try {
      term.loadAddon(
        new WebLinksAddon((e, url) => {
          if ((e.ctrlKey || e.metaKey) && /^https?:\/\//i.test(url)) window.open(url, '_blank')
        })
      )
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
        session.exit()
        if (p.lost) retry()
      }
    })
    const detach = session.attach(term)
    const links = addLinks(term, session)
    let timer: ReturnType<typeof setTimeout> | undefined
    function retry() {
      retryTimes.current = retryTimes.current.filter((at) => Date.now() - at < 60000)
      const n = retryTimes.current.length
      if (n >= 3 || !connectionId || session.prefs.mode === 'native' || !session.prefs.autoReconnect || session.intentional) return
      retryTimes.current.push(Date.now())
      session.set({ retry: n + 1 })
      timer = setTimeout(
        () => {
          if (!disposed && !session.intentional && session.prefs.autoReconnect) setAttempt((a) => a + 1)
        },
        2000 * 2 ** n
      )
    }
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
        await api.terminal.create({ termId, kind, connectionId, shell, cwd, color: prefs.mode !== 'native', cols: term.cols, rows: term.rows })
        if (!disposed && session.get().phase === 'connecting') {
          void api.terminal.resize(termId, term.cols, term.rows).catch(() => undefined)
          session.ready()
          if (activeRef.current) term.focus()
        }
      } catch (e) {
        if (!disposed) {
          setError(errMsg(e))
          session.set({ phase: 'error' })
          if (session.get().retry && /ECONN|TIMEOUT|timed out|ENET|EHOST/i.test(errMsg(e))) retry()
        }
      }
    })()

    return () => {
      disposed = true
      ro.disconnect()
      offData()
      offExit()
      clearTimeout(timer)
      detach()
      links.dispose()
      resizeDisp.dispose()
      void api.terminal.close(termId).catch(() => undefined)
      clearTerminalOutput(termId)
      term.dispose()
      termRef.current = null
      searchAddonRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId, kind, connectionId, shell, attempt, cwd])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options = { theme: palette(prefs, dark).theme, cursorStyle: prefs.cursor, scrollback: prefs.scrollback }
    if (prefs.mode !== 'native') return decorate(term, prefs, dark, () => session.position)
  }, [session, attempt, dark, prefs])

  const find = (direction: 'next' | 'prev'): void => {
    const q = searchQuery.trim()
    if (!q) return
    if (direction === 'next') searchAddonRef.current?.findNext(q, { caseSensitive: false, incremental: false })
    else searchAddonRef.current?.findPrevious(q, { caseSensitive: false, incremental: false })
  }

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
      style={{ background: palette(prefs, dark).theme.background }}
      onMouseDown={onActivate}
      onFocusCapture={onActivate}
    >
      <SessionBar s={session} tab={tab} />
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
          <IconButton size="sm" title={uiText('Terminal.Previous')} onClick={() => find('prev')}>
            <ChevronUp size={13} />
          </IconButton>
          <IconButton size="sm" title={uiText('Terminal.Next')} onClick={() => find('next')}>
            <ChevronDown size={13} />
          </IconButton>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          data-font-scope={kind}
          ref={containerRef}
          className="absolute inset-0"
          onContextMenu={(e) => {
            const path = termRef.current?.getSelection() || session.hover
            if (!path || prefs.mode === 'native') return
            e.preventDefault()
            session.set({ panel: 'files', selectedPath: path })
          }}
          onDragOver={(e) => {
            if (connectionId && e.dataTransfer.types.includes('Files')) e.preventDefault()
          }}
          onDrop={(e) => {
            if (!connectionId || !e.dataTransfer.files.length) return
            e.preventDefault()
            const files = Array.from(e.dataTransfer.files, (f) => api.terminal.droppedPath(f)).filter(Boolean)
            if (files.length) void upload(session, session.get().cwd || '.', files).catch(report)
          }}
        />
        <Dock s={session} tab={tab} />
        {phase === 'connecting' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/5 text-[12.5px] text-muted-foreground">
            <Spinner size={14} /> {uiText('Terminal.Starting')}
            {kind === 'ssh' ? ' SSH ' : uiText('Terminal.Local')}
            {uiText('Terminal.Session')}
          </div>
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
              <Button variant="primary" size="sm" icon={<RefreshCw size={13} />} onClick={session.reconnect}>
                {uiText('Common.Retry')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => useApp.getState().setActiveModule('connections')}>
                {uiText('Terminal.ManageConnections')}
              </Button>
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
  const env = environmentBadge(useApp((s) => s.envOf(conn?.environmentId)))

  const splitTermId = `${termId}:split`
  const activeTermId = split && activePane === 'split' ? splitTermId : termId
  const snippetScope = kind === 'ssh' ? (connectionId ?? null) : null

  const loadSnippets = useCallback(async () => {
    try {
      setSnippets(
        (await api.favorites.list('shell', snippetScope)).filter(
          (f) => (f.connectionId === snippetScope || !f.connectionId) && !/^\[(cwd|check)\] /.test(f.name)
        )
      )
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
    void live.get(activeTermId)?.submit(expand(content, project()?.variables)).catch(report)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card" style={{ border: env.prod ? '1px solid ' + env.color : undefined }}>
      <div className="flex h-9 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden whitespace-nowrap border-b border-border bg-panel px-3">
        {env.code && (
          <strong className="rounded px-1.5 text-[11px]" style={{ color: env.color, background: env.color + '1c' }}>
            {env.code}
          </strong>
        )}
        {kind === 'ssh' ? <Server size={14} className="text-indigo-500" /> : <SquareTerminal size={14} className="text-teal-600" />}
        <span className="text-[12.5px] font-semibold">
          {kind === 'ssh' ? `SSH · ${conn?.name ?? connectionId ?? ''}` : uiText('AiPanel.LocalTerminal', shell)}
        </span>
        {kind === 'ssh' && conn && (
          <span className="text-[11.5px] text-muted-foreground">
            {conn.config.username}@{conn.config.host}:{conn.config.port}
          </span>
        )}
        {split && (
          <Badge color="blue">
            {uiText('Terminal.Split')} {activePane === 'split' ? uiText('Terminal.Right') : uiText('Terminal.Left')}
            {uiText('Terminal.Activate')}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          <IconButton size="sm" title={uiText('Terminal.FindInTerminal')} active={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
            <Search size={13} />
          </IconButton>
          <IconButton
            size="sm"
            title={split ? uiText('Terminal.CloseSplit') : uiText('Terminal.SplitHorizontallyWithANewTerminal')}
            active={split}
            onClick={() => {
              const next = !split
              setSplit(next)
              setActivePane(next ? 'split' : 'main')
            }}
          >
            <Columns2 size={13} />
          </IconButton>
          <IconButton size="sm" title={uiText('Terminal.Snippets')} active={snippetOpen} onClick={() => setSnippetOpen((v) => !v)}>
            <Bookmark size={13} />
          </IconButton>
          <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={() => live.get(activeTermId)?.reconnect()}>
            {uiText('Terminal.Reconnect')}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={<PlugZap size={12} />}
            onClick={async () => {
              try {
                const current = live.get(activeTermId)
                if (current) current.intentional = true
                await api.terminal.close(activeTermId)
                current?.exit()
                toast('info', uiText('Terminal.Disconnected'))
              } catch (e) {
                toast('error', errMsg(e))
              }
            }}
          >
            {uiText('Common.Disconnect')}
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1">
          <div className={split ? 'flex w-1/2 min-w-0 border-r border-border' : 'flex min-w-0 flex-1'}>
            <TerminalPane
              key={termId}
              tab={tab}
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
                key={splitTermId}
                tab={tab}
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
              <span className="flex items-center gap-1.5 text-[12px] font-semibold">
                <Bookmark size={13} /> {uiText('Terminal.Snippets')}
              </span>
              <IconButton size="sm" title={uiText('Common.Close')} onClick={() => setSnippetOpen(false)}>
                <X size={13} />
              </IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snippets.length === 0 && (
                <div className="p-2 text-center text-[11.5px] text-muted-foreground">{uiText('Terminal.SaveACommandAndClickThe')}</div>
              )}
              {snippets.map((s) => (
                <div key={s.id} className="mb-1.5 rounded-lg border border-border bg-card p-2">
                  <div className="flex items-center gap-1">
                    <button
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:text-primary"
                      title={uiText('Terminal.SendToActiveTerminal')}
                      onClick={() => runSnippet(s.content)}
                    >
                      {s.name}
                    </button>
                    <IconButton
                      size="sm"
                      title={uiText('Terminal.DeleteSnippet')}
                      onClick={async () => {
                        await api.favorites.remove(s.id).catch(() => undefined)
                        void loadSnippets()
                      }}
                    >
                      <Trash2 size={11} className="text-destructive" />
                    </IconButton>
                  </div>
                  <div className="mt-1 line-clamp-2 break-all font-mono text-[10.5px] text-muted-foreground">{s.content}</div>
                </div>
              ))}
            </div>
            <div className="shrink-0 space-y-1.5 border-t border-border p-2">
              <input
                className="field-sm w-full text-[11.5px]"
                placeholder={uiText('Terminal.SnippetName')}
                value={snipName}
                onChange={(e) => setSnipName(e.target.value)}
              />
              <textarea
                className="field-sm h-[54px] w-full resize-none py-1 font-mono text-[11px]"
                placeholder={uiText('Terminal.CommandEGDockerPsA') + ' · {{var}}'}
                value={snipCmd}
                onChange={(e) => setSnipCmd(e.target.value)}
              />
              <Button variant="primary" size="xs" icon={<Plus size={11} />} className="w-full" onClick={() => void saveSnippet()}>
                {uiText('Terminal.SaveSnippet')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
