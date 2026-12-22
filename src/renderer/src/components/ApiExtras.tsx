import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Play, Send, Square, Terminal, Trash2, X } from 'lucide-react'
import type { ApiCollection, ApiRequestConfig, ApiStreamEvent, ApiVarEnvironment, CollectionRunResult } from '@shared/types'
import { api, cn, errMsg, fmtDuration, uid } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Badge, Button, Empty, Field, Input, Modal, Select, Spinner } from './ui'

interface StreamRow extends ApiStreamEvent {
  dir?: 'in' | 'out'
  ts: number
}

/** WebSocket / SSE 调试面板（作为 ApiClient 的响应区替代视图） */
export function ApiStreamPanel({ tabId, mode, cfg, activeEnv, collectionId }: {
  tabId: string
  mode: 'ws' | 'sse'
  cfg: ApiRequestConfig
  activeEnv: string | null
  collectionId: string
}): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const currentStream = useRef<string | null>(null)
  const [rows, setRows] = useState<StreamRow[]>([])
  const [active, setActive] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [input, setInput] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const off = api.api.onStreamEvent((ev) => {
      if (ev.id !== currentStream.current) return
      setRows((prev) => [...prev.slice(-999), { ...ev, ts: Date.now() }])
      if (ev.type === 'open') {
        setConnecting(false)
        setActive(true)
      }
      if (ev.type === 'close' || ev.type === 'error') {
        currentStream.current = null
        setActive(false)
        setConnecting(false)
      }
    })
    return off
  }, [])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [rows])

  // 组件卸载 / 切换模式时断开连接
  useEffect(() => {
    setActive(false)
    setConnecting(false)
    setRows([])
    return () => {
      const streamId = currentStream.current
      currentStream.current = null
      if (!streamId) return
      if (mode === 'ws') void api.api.wsClose(streamId).catch(() => undefined)
      else void api.api.streamCancel(streamId).catch(() => undefined)
    }
  }, [mode, tabId])

  const connect = async (): Promise<void> => {
    if (!cfg.url.trim()) {
      toast('warning', mode === 'ws' ? uiText('ApiExtras.EnterAWsOrWssUrl') : uiText('ApiExtras.EnterAnSseUrl'))
      return
    }
    if (currentStream.current) return
    const streamId = mode + ':' + tabId + ':' + uid('s_')
    currentStream.current = streamId
    setConnecting(true)
    setRows([])
    try {
      if (mode === 'ws') {
        await api.api.wsConnect({
          wsId: streamId,
          url: cfg.url,
          headers: cfg.headers.filter((h) => h.enabled && h.key.trim()).map((h) => ({ key: h.key, value: h.value })),
          environmentId: activeEnv
        })
      } else {
        let inheritedAuth = cfg.auth.type !== 'inherit' ? cfg.auth : undefined
        let collectionVariables = undefined as ApiCollection['variables'] | undefined
        if (collectionId) {
          try {
            const cols = await api.api.listCollections()
            const col = cols.find((c) => c.id === collectionId)
            collectionVariables = col?.variables
            if (!inheritedAuth && col?.auth && col.auth.type !== 'inherit') inheritedAuth = col.auth
          } catch {
            /* ignore */
          }
        }
        if (currentStream.current !== streamId) return
        await api.api.streamStart({ streamId, request: { ...cfg, auth: inheritedAuth ?? { type: 'none' } }, inheritedAuth, environmentId: activeEnv, collectionVariables })
      }
    } catch (e) {
      if (currentStream.current !== streamId) return
      currentStream.current = null
      setConnecting(false)
      toast('error', errMsg(e))
    }
  }

  const stop = async (): Promise<void> => {
    const streamId = currentStream.current
    if (!streamId) return
    currentStream.current = null
    setConnecting(false)
    setActive(false)
    try {
      if (mode === 'ws') await api.api.wsClose(streamId)
      else await api.api.streamCancel(streamId)
    } catch {
      /* ignore */
    }
  }

  const sendMessage = async (): Promise<void> => {
    const streamId = currentStream.current
    if (!streamId || !input.trim() || !active) return
    try {
      await api.api.wsSend(streamId, input)
      if (currentStream.current !== streamId) return
      setRows((prev) => [...prev.slice(-999), { id: streamId, type: 'message', dir: 'out', data: input, ts: Date.now() }])
      setInput('')
    } catch (e) {
      toast('error', uiText('Common.SendFailed') + errMsg(e))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-panel/60 px-2">
        <span className="text-[12px] font-semibold">{mode === 'ws' ? 'WebSocket' : 'SSE'}</span>
        <Badge color={active ? 'green' : 'gray'}>{active ? uiText('ApiExtras.Connected') : connecting ? uiText('Common.Connecting') : uiText('Common.Disconnected')}</Badge>
        <span className="text-[11px] text-muted-foreground">{mode === 'ws' ? uiText('ApiExtras.PressEnterToSendAText') : uiText('ApiExtras.StreamSseEventsInRealTime')}</span>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="xs" icon={<Trash2 size={11} />} disabled={rows.length === 0} onClick={() => setRows([])}>{uiText('Common.Clear')}</Button>
          {active || connecting ? (
            <Button variant="danger" size="xs" icon={<Square size={11} />} onClick={() => void stop()}>{mode === 'ws' ? uiText('Common.Disconnect') : uiText('ApiExtras.Stop')}</Button>
          ) : (
            <Button variant="primary" size="xs" icon={<Play size={11} />} loading={connecting} onClick={() => void connect()}>{mode === 'ws' ? uiText('Common.Connect') : uiText('ApiExtras.Listen')}</Button>
          )}
        </div>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto bg-card p-2.5">
        {rows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
            {mode === 'ws' ? <Send size={20} /> : <Play size={20} />}
            {mode === 'ws' ? uiText('ApiExtras.ConnectToStartAWebsocketSession') : uiText('ApiExtras.StartListeningForSseEvents')}
          </div>
        ) : (
          <div className="space-y-1.5">
            {rows.map((r, i) => (
              <div key={i} className={cn('rounded-lg border px-2.5 py-1.5 text-[12px]', r.type === 'error' ? 'border-destructive/30 bg-destructive/8' : r.type === 'open' ? 'border-emerald-500/30 bg-emerald-500/8' : r.type === 'close' ? 'border-border bg-panel' : r.dir === 'out' ? 'border-primary/30 bg-primary/5' : 'border-border bg-panel')}>
                <div className="mb-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                  <Badge color={r.dir === 'out' ? 'blue' : r.type === 'error' ? 'red' : r.type === 'open' ? 'green' : r.type === 'close' ? 'gray' : 'purple'}>
                    {r.dir === 'out' ? uiText('ApiExtras.Send') : r.type === 'open' ? uiText('ApiExtras.Connected2', r.code ? ' · ' + r.code : '') : r.type === 'close' ? uiText('ApiExtras.Closed', r.code ? ' · ' + r.code : '') : r.type === 'error' ? uiText('Common.Error') : uiText('ApiExtras.Message')}
                  </Badge>
                  <span className="ml-auto tabular-nums">{new Date(r.ts).toLocaleTimeString()}</span>
                </div>
                {r.error ? <div className="text-destructive">{r.error}</div> : <pre className="selectable whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed">{r.data ?? ''}</pre>}
              </div>
            ))}
          </div>
        )}
      </div>
      {mode === 'ws' && (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-border bg-panel p-2">
          <input
            className="field field-mono min-w-0 flex-1 text-[12px]"
            placeholder={active ? uiText('ApiExtras.MessageToSend') : uiText('ApiExtras.ConnectToSend')}
            disabled={!active}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendMessage()
              }
            }}
          />
          <Button variant="primary" size="sm" icon={<Send size={12} />} disabled={!active || !input.trim()} onClick={() => void sendMessage()}>{uiText('Common.Send')}</Button>
        </div>
      )}
    </div>
  )
}

/** Collection Runner 弹窗 */
export function ApiRunnerModal({ open, collectionId, collectionName, onClose }: {
  open: boolean
  collectionId: string
  collectionName?: string
  onClose: () => void
}): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [envs, setEnvs] = useState<ApiVarEnvironment[]>([])
  const [envId, setEnvId] = useState('')
  const [stopOnFailure, setStopOnFailure] = useState(false)
  const [delayMs, setDelayMs] = useState('0')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<CollectionRunResult | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [loadedName, setLoadedName] = useState('')

  useEffect(() => {
    if (!open) return
    setResult(null)
    void Promise.all([api.api.listEnvironments(), api.api.getActiveEnv(), api.api.listCollections()]).then(([list, act, cols]) => {
      setEnvs(list)
      setEnvId(act ?? '')
      setLoadedName(cols.find((c) => c.id === collectionId)?.name ?? '')
    }).catch(() => undefined)
  }, [open, collectionId])

  const run = async (): Promise<void> => {
    setRunning(true)
    setResult(null)
    setExpanded({})
    try {
      const res = await api.api.runCollection({
        collectionId,
        environmentId: envId || null,
        stopOnFailure,
        delayMs: Math.max(0, Number(delayMs) || 0)
      })
      setResult(res)
      toast(res.failed === 0 ? 'success' : 'error', res.failed === 0 ? uiText('ApiExtras.AllRequestsPassed', res.passed) : uiText('ApiExtras.PassedFailed', res.passed, res.failed))
    } catch (e) {
      toast('error', uiText('ApiExtras.RunFailed') + errMsg(e))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Collection Runner · ${collectionName || loadedName || uiText('ApiExtras.Collection')}`} width={900}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
          <Button variant="primary" size="md" loading={running} icon={<Play size={13} />} onClick={() => void run()}>{uiText('ApiExtras.Run')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={uiText('Common.Environment')} className="w-[200px]">
            <Select value={envId} onChange={(e) => setEnvId(e.target.value)}>
              <option value="">{uiText('Common.None')}</option>
              {envs.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isProduction ? uiText('Common.Production') : ''}</option>)}
            </Select>
          </Field>
          <Field label={uiText('ApiExtras.DelayMs')} className="w-[130px]">
            <Input className="h-8" value={delayMs} onChange={(e) => setDelayMs(e.target.value)} />
          </Field>
          <label className="mb-1.5 flex items-center gap-1.5 text-[12px]"><input type="checkbox" className="accent-[var(--primary)]" checked={stopOnFailure} onChange={(e) => setStopOnFailure(e.target.checked)} />  {uiText('ApiExtras.StopOnFailure')}</label>
          <div className="mb-1.5 text-[11.5px] text-muted-foreground">{uiText('ApiExtras.RunRequestsInFolderOrderAnd')}</div>
        </div>
        {running && <div className="flex items-center gap-2 rounded-lg border border-border bg-panel p-3 text-[12.5px] text-muted-foreground"><Spinner size={13} />  {uiText('ApiExtras.RunningCollection')}</div>}
        {result && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge color={result.failed === 0 ? 'green' : 'red'}>{uiText('Common.Passed')} {result.passed} / {result.total}</Badge>
              {result.failed > 0 && <Badge color="red">{uiText('Common.Failed')} {result.failed}</Badge>}
              <span className="text-[11.5px] text-muted-foreground">{uiText('Common.TotalTime')} {fmtDuration(result.durationMs)}</span>
            </div>
            <div className="max-h-[380px] overflow-auto rounded-lg border border-border">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-panel text-[11px] text-muted-foreground">
                  <tr>
                    <th className="w-8 px-2 py-1.5"></th>
                    <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Name')}</th>
                    <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Method')}</th>
                    <th className="px-2 py-1.5 text-left font-medium">URL</th>
                    <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Status')}</th>
                    <th className="px-2 py-1.5 text-left font-medium">Tests</th>
                    <th className="px-2 py-1.5 text-right font-medium">{uiText('Common.Duration')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((it, i) => (
                    <FragmentRow key={i} it={it} expanded={!!expanded[i]} onToggle={() => setExpanded({ ...expanded, [i]: !expanded[i] })} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {!result && !running && <Empty icon={<Play size={24} />} title={uiText('ApiExtras.Ready')} desc={uiText('ApiExtras.ChooseAnEnvironmentAndRunThe')} />}
      </div>
    </Modal>
  )
}

function FragmentRow({ it, expanded, onToggle }: { it: CollectionRunResult['items'][number]; expanded: boolean; onToggle: () => void }): React.JSX.Element {
  const passedTests = it.tests.filter((t) => t.passed).length
  return (
    <>
      <tr className={cn('cursor-pointer border-t border-border hover:bg-muted/40', !it.ok && 'bg-destructive/5')} onClick={onToggle}>
        <td className="px-2 py-1.5 text-center text-muted-foreground">{expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</td>
        <td className="max-w-[180px] truncate px-2 py-1.5 font-medium">{it.name}</td>
        <td className="px-2 py-1.5 font-mono font-bold">{it.method}</td>
        <td className="max-w-[260px] truncate px-2 py-1.5 font-mono text-[11px] text-muted-foreground" title={it.url}>{it.url}</td>
        <td className="px-2 py-1.5">{it.status === null ? <Badge color="red">ERR</Badge> : <Badge color={it.ok ? 'green' : 'red'}>{it.status}</Badge>}</td>
        <td className="px-2 py-1.5">{it.tests.length > 0 ? <span className={passedTests === it.tests.length ? 'text-emerald-600' : 'text-destructive'}>{passedTests}/{it.tests.length}</span> : <span className="text-muted-foreground">—</span>}</td>
        <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{fmtDuration(it.durationMs)}</td>
      </tr>
      {expanded && (
        <tr className="border-t border-border bg-panel/50">
          <td></td>
          <td colSpan={6} className="px-2 py-2">
            {it.error && <div className="mb-1.5 text-destructive">{uiText('AiPanel.Error')}{it.error}</div>}
            {it.tests.length === 0 && !it.error && <div className="text-[11.5px] text-muted-foreground">{uiText('ApiExtras.NoAssertions')}</div>}
            <div className="space-y-1">
              {it.tests.map((t, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11.5px]">
                  {t.passed ? <Check size={12} className="mt-[2px] text-emerald-600" /> : <X size={12} className="mt-[2px] text-destructive" />}
                  <span className="font-medium">{t.name}</span>
                  {t.error && <span className="font-mono text-destructive">{t.error}</span>}
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

/** 从 cURL 命令导入请求 */
export function CurlImportModal({ open, onClose, onImported }: {
  open: boolean
  onClose: () => void
  onImported: (request: Partial<ApiRequestConfig>) => void
}): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const parsedRef = useRef<Partial<ApiRequestConfig> | null>(null)

  useEffect(() => {
    if (open) {
      setText('')
      setWarnings([])
      parsedRef.current = null
    }
  }, [open])

  const parse = async (): Promise<void> => {
    if (!text.trim()) return toast('warning', uiText('ApiExtras.PasteACurlCommand'))
    setBusy(true)
    try {
      const res = await api.api.curlImport(text)
      if (!res.ok || !res.request) {
        setWarnings(res.warnings)
        toast('error', res.error || uiText('ApiExtras.ParseFailed'))
        return
      }
      parsedRef.current = res.request
      setWarnings(res.warnings)
      toast('success', uiText('ApiExtras.ReadyToImport'))
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('ApiExtras.ImportCurl')} width={720}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Cancel')}</Button>
          <Button variant="outline" size="md" onClick={() => void parse()}>{uiText('ApiExtras.Parse')}</Button>
          <Button
            variant="primary"
            size="md"
            disabled={!parsedRef.current}
            onClick={() => {
              if (!parsedRef.current) return
              onImported(parsedRef.current)
              toast('success', uiText('ApiExtras.ImportedIntoEditorReviewBeforeSaving'))
              onClose()
            }}
          >
            {uiText('ApiExtras.ImportToCurrentRequest')}</Button>
        </>
      }
    >
      <div className="space-y-2">
        <div className="text-[12px] text-muted-foreground">{uiText('ApiExtras.PasteACommandCopiedWithCopy')}</div>
        <textarea
          autoFocus
          className="field h-[200px] resize-none py-2 font-mono text-[11.5px]"
          placeholder={`curl 'https://api.example.com/users?page=1' \\\n  -H 'Authorization: Bearer token' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{"name":"alice"}'`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11.5px] text-amber-700 dark:text-amber-400">
            {warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
          </div>
        )}
      </div>
    </Modal>
  )
}
