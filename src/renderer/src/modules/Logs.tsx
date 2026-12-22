import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, FileClock, Filter, RefreshCw, Trash2 } from 'lucide-react'
import type { OperationLogEntry } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtTime } from '../lib/utils'
import { Badge, Button, Empty, Select, Spinner } from '../components/ui'

const PAGE_SIZE = 100

const RESULT_META: Record<OperationLogEntry['result'], { label: string; color: 'green' | 'red' | 'amber' | 'blue' }> = {
  success: { get label() { return uiText('Common.Success') }, color: 'green' },
  failure: { get label() { return uiText('Common.Failed') }, color: 'red' },
  cancelled: { get label() { return uiText('Common.Canceled') }, color: 'amber' },
  pending: { get label() { return uiText('Logs.Pending') }, color: 'blue' }
}

const MODULE_LABEL: Record<string, string> = {
  sql: 'SQL',
  get database() { return uiText('Logs.Databases') },
  get connections() { return uiText('Common.Connections') },
  ssh: 'SSH',
  get terminal() { return uiText('Logs.Terminal') },
  sftp: 'SFTP',
  redis: 'Redis',
  es: 'Elasticsearch',
  kafka: 'Kafka',
  elasticsearch: 'Elasticsearch',
  api: 'API Client',
  get ai() { return uiText('Logs.AiAssistant') },
  get settings() { return uiText('Logs.Settings') },
  get backup() { return uiText('Logs.BackupAndRestore') },
  get environment() { return uiText('Common.Environments') },
  get environments() { return uiText('Common.Environments') }
}

function moduleLabel(m: string): string {
  return MODULE_LABEL[m] ?? m
}

export function Logs(): React.JSX.Element {
  const logsPath = useApp((s) => s.logsPath)
  const recentLogs = useApp((s) => s.recentLogs)
  const toast = useApp((s) => s.toast)

  const [entries, setEntries] = useState<OperationLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [total, setTotal] = useState<number>(0)
  const [hasMore, setHasMore] = useState(false)
  const [moduleFilter, setModuleFilter] = useState('')
  const [resultFilter, setResultFilter] = useState('')
  const [range, setRange] = useState('all')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [aiOnly, setAiOnly] = useState(false)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const knownIds = useRef<Set<string>>(new Set())
  const offsetRef = useRef(0)

  // 页内筛选：操作日志是整页（不占 Tab），侧栏点击不同类型只更新 store 里的 logsPath
  useEffect(() => {
    const path = logsPath ?? ''
    if (path === 'ai') {
      setAiOnly(true)
      setModuleFilter('')
    } else if (path) {
      setAiOnly(false)
      setModuleFilter(path)
    } else {
      setAiOnly(false)
      setModuleFilter('')
    }
    setExpanded(new Set())
  }, [logsPath])

  const since = useMemo((): number | undefined => {
    const now = new Date()
    if (range === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    if (range === '7d') return Date.now() - 7 * 86400000
    if (range === '30d') return Date.now() - 30 * 86400000
    return undefined
  }, [range])

  const baseQuery = useMemo(
    () => ({ module: moduleFilter || undefined, result: resultFilter || undefined, since }),
    [moduleFilter, resultFilter, since]
  )
  const baseQueryRef = useRef(baseQuery)
  baseQueryRef.current = baseQuery
  const aiOnlyRef = useRef(aiOnly)
  aiOnlyRef.current = aiOnly

  const reload = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [list, cnt] = await Promise.all([api.logs.list({ ...baseQueryRef.current, limit: PAGE_SIZE, offset: 0 }), api.logs.count()])
      const filtered = aiOnlyRef.current ? list.filter((l) => l.aiGenerated) : list
      knownIds.current = new Set(filtered.map((l) => l.id))
      offsetRef.current = filtered.length
      setEntries(filtered)
      setTotal(cnt)
      setHasMore(list.length === PAGE_SIZE)
    } catch (e) {
      toast('error', uiText('Logs.CannotLoadLogs') + errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void reload()
  }, [baseQuery, aiOnly, reload])

  const loadMore = async (): Promise<void> => {
    setLoadingMore(true)
    try {
      const list = await api.logs.list({ ...baseQueryRef.current, limit: PAGE_SIZE, offset: offsetRef.current })
      const filtered = aiOnlyRef.current ? list.filter((l) => l.aiGenerated) : list
      for (const l of filtered) knownIds.current.add(l.id)
      offsetRef.current += list.length
      setEntries((prev) => [...prev, ...filtered.filter((l) => !prev.some((p) => p.id === l.id))])
      setHasMore(list.length === PAGE_SIZE)
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setLoadingMore(false)
    }
  }

  // 实时追加（监听主进程广播 + store 里的最近日志）
  const matchesFilters = useCallback((l: OperationLogEntry): boolean => {
    const q = baseQueryRef.current
    if (q.module && l.module !== q.module) return false
    if (q.result && l.result !== q.result) return false
    if (q.since && l.ts < q.since) return false
    if (aiOnlyRef.current && !l.aiGenerated) return false
    return true
  }, [])

  useEffect(() => {
    const off = api.events.onOperationLog((entry) => {
      if (knownIds.current.has(entry.id)) return
      knownIds.current.add(entry.id)
      setTotal((t) => t + 1)
      if (autoRefresh && matchesFilters(entry)) setEntries((prev) => [entry, ...prev].slice(0, 2000))
    })
    return off
  }, [autoRefresh, matchesFilters])

  // 若 store 中 recentLogs 更新但事件已错过（例如页面刚打开），忽略

  const exportLogs = async (format: 'json' | 'csv'): Promise<void> => {
    try {
      const text = await api.logs.exportText(format, baseQuery)
      const p = await api.dialog.pickSavePath(`workbench-logs.${format}`, [{ name: format.toUpperCase(), extensions: [format] }])
      if (!p) return
      await api.file.writeText(p, text)
      toast('success', uiText('Common.ExportedTo', p))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    }
  }

  const toggle = (id: string): void => {
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  const modules = useMemo(() => {
    const set = new Set<string>(Object.keys(MODULE_LABEL))
    for (const l of entries) set.add(l.module)
    return [...set]
  }, [entries])

  const stat = useMemo(() => {
    let success = 0, failure = 0, cancelled = 0, ai = 0, confirmed = 0
    for (const e of entries) {
      if (e.result === 'success') success++
      else if (e.result === 'failure') failure++
      else if (e.result === 'cancelled') cancelled++
      if (e.aiGenerated) ai++
      if (e.userConfirmed) confirmed++
    }
    return { success, failure, cancelled, ai, confirmed }
  }, [entries])

  const clearVisible = (): void => {
    setExpanded(new Set())
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-col border-b border-border bg-panel">
        <div className="flex h-10 items-center gap-2 px-4">
          <FileClock size={16} className="shrink-0 text-primary" />
          <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold">{uiText('Common.ActivityLog')}</span>
          <Badge color="gray" className="shrink-0 whitespace-nowrap">{uiText('Common.Total')} {total}  {uiText('Common.Entries')}</Badge>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} loading={loading} onClick={() => void reload()}>{uiText('Common.Refresh')}</Button>
            <Button variant="ghost" size="sm" icon={<Download size={13} />} onClick={() => void exportLogs('csv')}>{uiText('Common.ExportCsv')}</Button>
            <Button variant="ghost" size="sm" icon={<Download size={13} />} onClick={() => void exportLogs('json')}>{uiText('Common.ExportJson')}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/60 px-4 py-1.5">
          <div className="w-[130px] shrink-0">
            <Select
              className="h-7 w-full text-[12px]"
              value={moduleFilter}
              onChange={(e) => {
                const v = e.target.value
                setModuleFilter(v)
                setAiOnly(false)
                useApp.getState().setLogsPath(v)
              }}
            >
              <option value="">{uiText('Logs.AllModules')}</option>
              {modules.map((m) => (
                <option key={m} value={m}>{moduleLabel(m)}</option>
              ))}
            </Select>
          </div>
          <div className="w-[120px] shrink-0">
            <Select className="h-7 w-full text-[12px]" value={resultFilter} onChange={(e) => setResultFilter(e.target.value)}>
              <option value="">{uiText('Logs.AllResults')}</option>
              {Object.entries(RESULT_META).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </Select>
          </div>
          <div className="w-[120px] shrink-0">
            <Select className="h-7 w-full text-[12px]" value={range} onChange={(e) => setRange(e.target.value)}>
              <option value="all">{uiText('Logs.AllTime')}</option>
              <option value="today">{uiText('Logs.Today')}</option>
              <option value="7d">{uiText('Logs.LastDays')}</option>
              <option value="30d">{uiText('Logs.LastDays2')}</option>
            </Select>
          </div>
          <div className="mx-0.5 h-5 w-px shrink-0 bg-border" />
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground">
            <input type="checkbox" className="accent-[var(--primary)]" checked={aiOnly} onChange={(e) => setAiOnly(e.target.checked)} />  {uiText('Logs.AiOnly')}</label>
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] text-muted-foreground" title={uiText('Logs.ShowNewActivityAtTheTop')}>
            <input type="checkbox" className="accent-[var(--primary)]" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />  {uiText('Logs.LiveUpdates')}</label>
        </div>
      </div>

      {/* 统计条 */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-panel/50 px-4 py-2 text-[12px]">
        <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-muted-foreground"><Filter size={12} />  {uiText('Logs.Loaded')} {entries.length}  {uiText('Common.Entries')}</span>
        <span className="shrink-0 whitespace-nowrap text-emerald-600">{uiText('Common.Success')} {stat.success}</span>
        <span className="shrink-0 whitespace-nowrap text-destructive">{uiText('Common.Failed')} {stat.failure}</span>
        <span className="shrink-0 whitespace-nowrap text-amber-600">{uiText('Common.Canceled')} {stat.cancelled}</span>
        <span className="shrink-0 whitespace-nowrap text-primary">{uiText('Common.AiGenerated')} {stat.ai}</span>
        <span className="shrink-0 whitespace-nowrap text-violet-600">{uiText('Logs.ConfirmedByUser')} {stat.confirmed}</span>
        <span className="ml-auto hidden min-w-0 truncate whitespace-nowrap text-muted-foreground lg:inline" title={uiText('Logs.ReviewLogsBeforeExportingAiAnd')}>{uiText('Logs.ReviewLogsBeforeExportingAiAnd')}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && entries.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('Logs.LoadingLogs')}</div>
        ) : entries.length === 0 ? (
          <Empty icon={<FileClock size={28} />} title={uiText('Logs.NoActivity')} desc={uiText('Logs.DatabaseSshRedisAndApiActivity')} />
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-[11.5px] text-muted-foreground shadow-[0_1px_0_var(--border)]">
              <tr>
                <th className="w-[26px] px-1 py-2"></th>
                <th className="w-[140px] px-2 py-2 text-left font-medium">{uiText('Common.Time')}</th>
                <th className="w-[96px] px-2 py-2 text-left font-medium">{uiText('Common.Modules')}</th>
                <th className="px-2 py-2 text-left font-medium">{uiText('Common.Actions')}</th>
                <th className="px-2 py-2 text-left font-medium">{uiText('Logs.Target')}</th>
                <th className="w-[140px] px-2 py-2 text-left font-medium">{uiText('Logs.ConnectionEnvironment')}</th>
                <th className="w-[86px] px-2 py-2 text-left font-medium">{uiText('Common.Result')}</th>
                <th className="w-[100px] px-2 py-2 text-left font-medium">{uiText('Logs.Tags')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const open = expanded.has(e.id)
                const rm = RESULT_META[e.result] ?? { label: e.result, color: 'gray' as const }
                return (
                  <FragmentRow key={e.id}>
                    <tr className={cn('cursor-pointer border-t border-border hover:bg-muted/40', e.result === 'failure' && 'bg-destructive/4')} onClick={() => toggle(e.id)}>
                      <td className="px-1 py-2 text-center text-muted-foreground">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
                      <td className="whitespace-nowrap px-2 py-2 font-mono text-[11.5px] text-muted-foreground">{fmtTime(e.ts)}</td>
                      <td className="px-2 py-2"><span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium">{moduleLabel(e.module)}</span></td>
                      <td className="px-2 py-2 font-medium">{e.action}</td>
                      <td className="max-w-[320px] truncate px-2 py-2 font-mono text-[11.5px]" title={e.target ?? ''}>{e.target || '—'}</td>
                      <td className="px-2 py-2 text-[11.5px] text-muted-foreground">
                        {e.connectionName || '—'}
                        {e.environment && <span className="ml-1 rounded bg-accent px-1 py-0.5 text-[10.5px] text-accent-foreground">{e.environment}</span>}
                      </td>
                      <td className="px-2 py-2"><Badge color={rm.color}>{rm.label}</Badge></td>
                      <td className="px-2 py-2">
                        <div className="flex gap-1">
                          {e.aiGenerated && <Badge color="purple">{uiText('Common.AiGenerated')}</Badge>}
                          {e.userConfirmed && <Badge color="blue">{uiText('Common.Confirmed')}</Badge>}
                        </div>
                      </td>
                    </tr>
                    {open && (
                      <tr className="border-t border-border bg-panel/60">
                        <td colSpan={8} className="px-4 py-3">
                          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                            <div className="space-y-1 text-[12px]">
                              <div><span className="text-muted-foreground">{uiText('Logs.LogId')}</span><span className="font-mono text-[11.5px]">{e.id}</span></div>
                              <div><span className="text-muted-foreground">{uiText('Logs.Timestamp')}</span><span className="font-mono text-[11.5px]">{new Date(e.ts).toLocaleString()}</span></div>
                              <div><span className="text-muted-foreground">{uiText('Logs.Connection')}</span>{e.connectionName || '—'}{e.connectionId ? <span className="ml-1 font-mono text-[11px] text-muted-foreground">({e.connectionId})</span> : null}</div>
                              <div><span className="text-muted-foreground">{uiText('Logs.Environment')}</span>{e.environment || '—'}</div>
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {e.aiGenerated && <Badge color="purple">{uiText('Logs.AiGenerated2')}</Badge>}
                                {e.userConfirmed && <Badge color="blue">{uiText('Logs.ConfirmedByUser2')}</Badge>}
                                {!e.aiGenerated && !e.userConfirmed && <Badge color="gray">{uiText('Logs.Manual')}</Badge>}
                              </div>
                            </div>
                            <div>
                              <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('Logs.Details')}</div>
                              <pre className="selectable max-h-[260px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-2.5 font-mono text-[11.5px] leading-relaxed">{e.detail || uiText('Logs.NoDetails')}</pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                )
              })}
            </tbody>
          </table>
        )}
        {hasMore && (
          <div className="flex justify-center py-3">
            <Button variant="outline" size="sm" loading={loadingMore} onClick={() => void loadMore()}>{uiText('Logs.LoadMore')} {entries.length}  {uiText('Logs.Entries')}</Button>
          </div>
        )}
      </div>

      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-panel px-4 py-1 text-[11.5px] text-muted-foreground">
        <span className="shrink-0">{uiText('Logs.Filters')}{moduleFilter ? moduleLabel(moduleFilter) : uiText('Logs.AllModules')} · {resultFilter ? RESULT_META[resultFilter as OperationLogEntry['result']]?.label : uiText('Logs.AllResults')} · {range === 'all' ? uiText('Logs.AllTime') : range === 'today' ? uiText('Logs.Today') : range === '7d' ? uiText('Logs.LastDays') : uiText('Logs.LastDays2')}{aiOnly ? uiText('Logs.AiOnly2') : ''}</span>
        <button className="ml-auto flex items-center gap-1 hover:text-foreground" onClick={clearVisible}><Trash2 size={11} />  {uiText('Logs.CollapseAll')}</button>
      </div>
    </div>
  )
}

function FragmentRow({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <>{children}</>
}