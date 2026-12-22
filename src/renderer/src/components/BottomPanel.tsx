import { uiText } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { ChevronDown, Circle, ScrollText, SquareTerminal, Terminal as TerminalIcon, X } from 'lucide-react'
import { useApp } from '../store/appStore'
import { fmtTimeShort, relativeTime } from '../lib/utils'
import { openLocalTerminal, openSshTerminal } from '../lib/terminal'
import { Badge, Button, IconButton, cn } from './ui'

export function BottomPanel(): React.JSX.Element | null {
  const layout = useApp((s) => s.settings.layout)
  const updateLayout = useApp((s) => s.updateLayout)
  const recentLogs = useApp((s) => s.recentLogs)
  const tabs = useApp((s) => s.tabs)
  const setActiveTab = useApp((s) => s.setActiveTab)
  const connections = useApp((s) => s.connections)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const [filter, setFilter] = useState('')

  const terminalTabs = useMemo(() => tabs.filter((t) => t.type === 'terminal'), [tabs])
  const sshConns = useMemo(() => connections.filter((c) => c.kind === 'ssh'), [connections])
  const logs = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return recentLogs.filter((l) => !q || l.action.toLowerCase().includes(q) || (l.target ?? '').toLowerCase().includes(q) || (l.connectionName ?? '').toLowerCase().includes(q))
  }, [recentLogs, filter])

  if (!layout.bottomPanelOpen) return null

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startY = e.clientY
    const startH = layout.bottomPanelHeight
    const move = (ev: MouseEvent): void => updateLayout({ bottomPanelHeight: Math.min(window.innerHeight - 200, Math.max(120, startH + (startY - ev.clientY))) })
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const tab = layout.bottomPanelTab
  const tabsDef: { key: 'terminal' | 'output' | 'logs'; label: string; icon: React.ReactNode }[] = [
    { key: 'terminal', label: uiText('BottomPanel.Terminal'), icon: <SquareTerminal size={12} /> },
    { key: 'output', label: uiText('Common.Output'), icon: <Circle size={10} /> },
    { key: 'logs', label: uiText('BottomPanel.RecentActivity'), icon: <ScrollText size={12} /> }
  ]

  return (
    <div className="flex shrink-0 flex-col border-t border-border bg-panel" style={{ height: layout.bottomPanelHeight }}>
      <div onMouseDown={startResize} className="h-[4px] shrink-0 cursor-row-resize hover:bg-primary/30" />
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2">
        <div className="flex items-center gap-0.5">
          {tabsDef.map((t) => (
            <button
              key={t.key}
              onClick={() => updateLayout({ bottomPanelTab: t.key })}
              className={cn(
                'relative flex h-8 items-center gap-1.5 px-3 text-[12px] transition-colors',
                tab === t.key ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t.icon}
              {t.label}
              {tab === t.key && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t bg-primary" />}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {tab === 'logs' && (
            <input className="field-sm mr-1 w-[180px]" placeholder={uiText('BottomPanel.FilterActions')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          )}
          <IconButton size="sm" title={uiText('BottomPanel.Collapse')} onClick={() => updateLayout({ bottomPanelOpen: false })}>
            <ChevronDown size={15} />
          </IconButton>
          <IconButton size="sm" title={uiText('Common.ClosePanel')} onClick={() => updateLayout({ bottomPanelOpen: false, bottomPanelTab: 'terminal' })}>
            <X size={14} />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'terminal' && (
          <div className="flex h-full flex-wrap content-start gap-3 p-3">
            <div className="min-w-[220px] rounded-lg border border-border bg-card p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-medium">
                <TerminalIcon size={13} />  {uiText('BottomPanel.NewTerminal')}</div>
              <div className="flex flex-wrap gap-1.5">
                <Button size="xs" variant="primary" onClick={() => openLocalTerminal('bash')}>
                  {uiText('BottomPanel.LocalBash')}</Button>
                <Button size="xs" variant="outline" onClick={() => openLocalTerminal('zsh')} disabled={!tabs}>
                  Zsh
                </Button>
              </div>
              {sshConns.length > 0 && (
                <div className="mt-2.5">
                  <div className="mb-1 text-[11px] text-muted-foreground">{uiText('BottomPanel.SshServers')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {sshConns.map((c) => (
                      <Button key={c.id} size="xs" variant="outline" onClick={() => openSshTerminal(c)}>
                        {c.name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{uiText('BottomPanel.OpenMultipleSessionsInTerminalTabs')}</div>
            </div>
            <div className="min-w-[220px] flex-1">
              <div className="mb-1.5 text-[11px] text-muted-foreground">{uiText('BottomPanel.OpenTerminals')}{terminalTabs.length}）</div>
              {terminalTabs.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('BottomPanel.NoOpenTerminals')}</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {terminalTabs.map((t) => (
                    <button key={t.id} className="rounded-md border border-border bg-card px-2.5 py-1 text-[12px] hover:border-primary/50 hover:bg-accent" onClick={() => setActiveTab(t.id)}>
                      {t.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'output' && (
          <div className="selectable h-full overflow-auto p-2 font-mono text-[12px] leading-relaxed">
            {recentLogs.length === 0 ? (
              <div className="p-2 text-muted-foreground">{uiText('BottomPanel.RunAQueryCommandOrRequest')}</div>
            ) : (
              recentLogs.slice(0, 120).map((l) => (
                <div key={l.id} className="flex gap-2 whitespace-nowrap px-1.5 py-[1px] hover:bg-muted/60">
                  <span className="text-muted-foreground">{fmtTimeShort(l.ts)}</span>
                  <span className={cn('w-[68px] shrink-0 font-semibold', l.result === 'failure' ? 'text-destructive' : l.result === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')}>
                    [{l.module}]
                  </span>
                  <span className="text-foreground">{l.action}</span>
                  {l.target && <span className="text-muted-foreground">→ {l.target}</span>}
                  {l.detail && <span className="text-muted-foreground/80">· {l.detail.slice(0, 160)}</span>}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'logs' && (
          <div className="h-full overflow-auto p-2">
            {logs.length === 0 ? (
              <div className="p-2 text-[12px] text-muted-foreground">{uiText('BottomPanel.NoRecentActivity')}</div>
            ) : (
              <div className="space-y-1">
                {logs.slice(0, 100).map((l) => (
                  <div key={l.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-[12px] hover:bg-muted/60">
                    <span className="w-[148px] shrink-0 text-muted-foreground">{relativeTime(l.ts)}</span>
                    <Badge color={l.result === 'success' ? 'green' : l.result === 'failure' ? 'red' : l.result === 'cancelled' ? 'amber' : 'gray'}>{l.result}</Badge>
                    <Badge color="blue">{l.module}</Badge>
                    <span className="font-medium">{l.action}</span>
                    {l.target && <span className="truncate text-muted-foreground">{l.target}</span>}
                    {l.aiGenerated && <Badge color="purple">AI</Badge>}
                    {l.userConfirmed && <Badge color="teal">{uiText('Common.Confirmed')}</Badge>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}