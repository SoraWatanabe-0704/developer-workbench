import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import {studio,inspect,aiDraft,download,useStudio,project,save} from '../studio/state'
import {expand} from '@shared/studio'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, Pause, Play, Radio, Send, Square } from 'lucide-react'
import { checkHeaders, checkQuery, prettyJson as pretty, type KafkaProgress, type KafkaQuery, type KafkaReceipt, type KafkaRow, type KafkaStop } from '@shared/kafka'
import { resolveFont } from '@shared/fonts'
import { useApp } from '../store/appStore'
import { api, cn, copyText, errMsg, fmtBytes, fmtTime } from '../lib/utils'
import { uiText as t } from '../lib/i18n'
import { Badge, Button, Input, Select } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'

interface Props { id: string; topic: string; count: number }
const initial = { mode: 'recent', offset: '0', partition: '', from: '', to: '', key: '', contains: '', header: '', headerValue: '', limit: '100', filter: '' }
const empty = { scanned: 0, bytes: 0, matched: 0 }
const options = (count: number) => Array.from({ length: count }, (_, i) => <option value={i} key={i}>{i}</option>)

function Details({ row,id,topic }: { row?: KafkaRow;id:string;topic:string }) {
  const [mode, setMode] = useState<'pretty' | 'raw' | 'headers'>('pretty')
  const toast = useApp(s => s.toast)
  const font = resolveFont(useApp(s => s.settings), 'kafka')
  if (!row) return <div className="flex flex-1 items-center justify-center text-muted-foreground">{t('K.selection')}</div>
  const raw = row.value ?? 'null'
  const text = mode === 'headers' ? JSON.stringify(row.headers, null, 2) : mode === 'raw' ? raw : pretty(raw)
  return <div className="flex min-h-0 flex-col overflow-hidden">
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
      <button onClick={()=>inspect(raw)}>JSON</button>
      <button onClick={()=>studio('compare',raw)}>Diff</button>
      <button onClick={()=>studio('clips',raw,'Kafka')}>★</button>
      <button onClick={()=>download('message.txt',raw)}>↓</button>
      <AiAction size="xs" onClick={()=>aiDraft('分析 Kafka 消息并生成 Java DTO 和测试消息\n'+raw)}>{aiText('AI.message')}</AiAction>
      <button disabled={row.truncated||row.value===null} title="仅复制完整消息正文" onClick={()=>useApp.getState().openTab({type:'kafka',title:topic,params:{connectionId:id,index:topic,sql:raw}})}>重发草稿</button>
      {(['pretty', 'raw', 'headers'] as const).map(key => <Button key={key} size="xs" variant={mode === key ? 'subtle' : 'ghost'}
        onClick={() => setMode(key)}>{key === 'headers' ? 'Headers · ' + row.headers.length : t(`K.${key}`)}</Button>)}
      <Button className="ml-auto" size="xs" variant="ghost" title={t('K.copy')} icon={<Copy size={13} />}
        onClick={() => void copyText(text).then(() => toast('success', t('Common.Copy'))).catch(e => toast('error', errMsg(e)))} />
    </div>
    <div className="shrink-0 truncate px-3 pt-2 font-mono text-[11px] text-muted-foreground" title={row.key ?? 'null'}>
      P{row.partition} · {row.offset} · {fmtBytes(row.bytes)} · Key {row.key ?? 'null'}
    </div>
    {row.truncated && <div className="px-3 text-amber-600">{t('K.truncate')}</div>}
    <pre data-font-scope="kafka" tabIndex={0} className="selectable min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all p-3"
      style={{ fontSize: font.size, fontFamily: font.family, fontWeight: font.weight, lineHeight: font.lineHeight || 1.5 }}>{text}</pre>
  </div>
}

export function KafkaMessages({ id, topic, count,lookup }: Props & {lookup?:string}) {
  const [form, setForm] = useState({...initial,contains:lookup||''})
  const [advanced, setAdvanced] = useState(!!lookup)
  const [json, setJson] = useState('')
  const [error, setError] = useState('')
  const [running, setRunning] = useState<'live' | 'query' | null>(null)
  const [reason, setReason] = useState<KafkaStop>()
  const [result, setResult] = useState<{ stats: typeof empty; rows: KafkaRow[] }>({ stats: empty, rows: [] })
  const [selected, select] = useState<KafkaRow>()
  const [frozen, freeze] = useState<KafkaRow[]>()
  const active = useRef<string>()
  // A progress event can arrive after the invoke promise resolves on a separate IPC channel.
  const displayed = useRef<string>()
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const rows = frozen ?? result.rows
  const patch = (v: Partial<typeof form>) => { setJson(''); setForm(s => ({ ...s, ...v })) }

  useEffect(() => {
    const off = api.kafka.onProgress(({ id: request, rows: batch, ...stats }: KafkaProgress) => {
      if (request !== displayed.current) return
      setResult(previous => {
        const combined = previous.rows.concat(batch)
        let bytes = 0, start = combined.length
        const cap = request.startsWith('live-') ? 4 * 1024 * 1024 : 16 * 1024 * 1024
        while (start && combined.length - start < 1000 && (bytes += combined[start - 1].bytes) <= cap) start--
        return { rows: combined.slice(start), stats }
      })
    })
    return () => {
      off()
      if (active.current) void api.kafka.stop(active.current).catch(() => undefined)
      active.current = undefined
    }
  }, [])
  useEffect(() => {
    if (running === 'live' && follow.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [rows, running])

  function visual(): KafkaQuery {
    return {
      topic, limit: Number(form.limit),
      ...(form.mode === 'recent' ? { latest: true } : {}),
      ...(form.mode === 'offset' ? { offset: form.offset } : {}),
      ...(form.mode === 'time' && form.from ? { from: new Date(form.from).toISOString() } : {}),
      ...(form.mode === 'time' && form.to ? { to: new Date(form.to).toISOString() } : {}),
      ...(form.partition !== '' ? { partitions: [Number(form.partition)] } : {}),
      ...(form.key ? { key: form.key } : {}),
      ...(form.contains ? { contains: form.contains } : {}),
      ...(form.header ? { headers: { [form.header]: form.headerValue } } : {}),
      ...(form.filter.trim() ? { filter: JSON.parse(form.filter) } : {})
    }
  }

  async function run(live: boolean) {
    if (active.current) return
    setError('')
    const request = (live ? 'live-' : 'query-') + crypto.randomUUID()
    try {
      const query: KafkaQuery = advanced ? JSON.parse(json) : visual()
      checkQuery(query)
      if (query.topic !== topic) throw new Error(t('K.select') + ' · ' + query.topic)
      if (live) {
        delete query.from
        delete query.to
        delete query.offset
        delete query.latest
      }
      setReason(undefined)
      setResult({ stats: empty, rows: [] })
      select(undefined)
      freeze(undefined)
      follow.current = true
      displayed.current = request
      active.current = request
      setRunning(live ? 'live' : 'query')
      const end = await api.kafka.browse(id, request, query, live)
      if (active.current === request) setReason(end)
    } catch (e) {
      setError(e instanceof SyntaxError ? t('K.invalid') : errMsg(e))
    } finally {
      if (active.current === request) {
        active.current = undefined
        setRunning(null)
        freeze(undefined)
      }
    }
  }

  return <div className="mq-browser flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
      <Button size="xs" disabled={!!running} variant={advanced ? 'ghost' : 'subtle'} onClick={() => setAdvanced(false)}>{t('K.visual')}</Button>
      <Button data-kafka-advanced size="xs" disabled={!!running} variant={advanced ? 'subtle' : 'ghost'} onClick={() => {
        try {
          if (!json) setJson(JSON.stringify(visual(), null, 2))
          setAdvanced(true)
          setError('')
        } catch { setError(t('K.invalid')) }
      }}>{t('K.advanced')}</Button>
      <Button size="xs" variant="ghost" disabled={!!running} onClick={() => { setForm(initial); setJson(''); setAdvanced(false); setError('') }}>{t('K.reset')}</Button>
      <div className="ml-auto flex gap-2">
        {!running ? <>
          <Button data-kafka-live variant="outline" icon={<Radio size={14} />} title={t('K.liveHint')} onClick={() => void run(true)}>{t('K.live')}</Button>
          <Button data-kafka-run variant="primary" icon={<Play size={13} />} onClick={() => void run(false)}>{t('K.query')}</Button>
        </> : <>
          {running === 'live' && <Button icon={<Pause size={12} />} onClick={() => freeze(frozen ? undefined : rows)}>{frozen ? t('K.resume') : t('K.pause')}</Button>}
          <Button data-kafka-stop variant="danger" icon={<Square size={12} />} onClick={() => {
            if (active.current) void api.kafka.stop(active.current).catch(e => setError(errMsg(e)))
          }}>{t('K.stop')}</Button>
        </>}
      </div>
    </div>
    {advanced ? <div className="mx-3 shrink-0 overflow-hidden rounded-lg border border-border">
      <CodeEditor fontScope="kafka" language="json" height={145} readOnly={!!running} value={json} onChange={setJson} />
    </div> : <fieldset disabled={!!running} className="grid shrink-0 grid-cols-4 gap-2 px-3">
      <Select aria-label="Partition" value={form.partition} onChange={e => patch({ partition: e.target.value })}>
        <option value="">{t('K.all')}</option>{options(count)}
      </Select>
      <Select value={form.mode} aria-label={t('K.range')} onChange={e => patch({ mode: e.target.value })}>
        <option value="recent">{t('K.recent')}</option><option value="first">{t('K.first')}</option>
        <option value="offset">Offset</option><option value="time">{t('K.time')}</option>
      </Select>
      <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="shrink-0">{t('K.count')}</span>
        <Input aria-label={t('K.count')} title={t('K.count')} type="number" min={1} max={1000} value={form.limit} onChange={e => patch({ limit: e.target.value })} />
      </label>
      <Input placeholder="Key" value={form.key} onChange={e => patch({ key: e.target.value })} />
      {form.mode === 'time' && <>
        <Input className="col-span-2" aria-label={t('K.start')} type="datetime-local" step="1" value={form.from} onChange={e => patch({ from: e.target.value })} />
        <Input className="col-span-2" aria-label={t('K.end')} type="datetime-local" step="1" value={form.to} onChange={e => patch({ to: e.target.value })} />
      </>}
      {form.mode === 'offset' && <Input className="col-span-4" placeholder={t('K.offset')} value={form.offset} onChange={e => patch({ offset: e.target.value })} />}
      <Input placeholder={t('K.headerHint')} value={form.header} onChange={e => patch({ header: e.target.value })} />
      <Input placeholder={t('K.headerValue')} value={form.headerValue} onChange={e => patch({ headerValue: e.target.value })} />
      <Input placeholder={t('K.content')} value={form.contains} onChange={e => patch({ contains: e.target.value })} />
      <Input placeholder={t('K.filter')} title='{"status":"PAID"}' value={form.filter} onChange={e => patch({ filter: e.target.value })} />
    </fieldset>}
    <div className="shrink-0 px-3 py-1.5 text-[11px] text-muted-foreground">
      {running === 'live' ? t('K.liveHint') : t('K.bound')}
      {!advanced && !running && form.mode === 'recent' && <span> {t('K.late')}</span>}
    </div>
    {error && <div role="alert" className="max-h-20 overflow-auto break-all px-3 pb-2 text-destructive">{error}</div>}
    <div className="mx-3 mb-3 flex min-h-[180px] flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <strong>{t('K.results')}</strong>
        <span className="text-xs text-muted-foreground">{t('K.stats', result.stats.scanned, result.stats.matched, rows.length)} · {fmtBytes(result.stats.bytes)}</span>
        <span className="ml-auto" />
        {running && <Badge color="teal">{frozen ? t('K.paused') : running === 'live' ? t('K.live') : t('K.running')}</Badge>}
        {reason && <Badge color={reason === 'budget' || reason === 'timeout' ? 'amber' : 'gray'}>{t(`K.${reason}`)}</Badge>}
      </div>
      <div className="mq-results grid min-h-0 flex-1 grid-cols-[minmax(0,1.45fr)_minmax(235px,1fr)]">
        <div ref={list} className="min-h-0 overflow-auto border-r border-border" onScroll={e => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}>
          <table className="mq-table"><thead><tr>{[t('K.timestamp'), 'P', 'Offset', 'Key', 'Value'].map(key => <th key={key}>{key}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.partition + ':' + row.offset} data-kafka-row
              className={cn('cursor-pointer hover:bg-muted', selected === row && 'bg-primary/10 text-primary')}
              onClick={() => select(row)}>
              <td title={fmtTime(row.timestamp)}>{fmtTime(row.timestamp).slice(11)}</td><td>{row.partition}</td><td>{row.offset}</td>
              <td className="max-w-[120px] truncate">{row.key ?? '—'}</td><td className="max-w-[250px] truncate">{row.value?.slice(0, 180) ?? 'null'}</td>
            </tr>)}</tbody>
          </table>
          {!rows.length && <p className="p-4 text-muted-foreground">{running === 'live' ? t('K.wait') : t('K.noRows')}</p>}
        </div>
        <Details id={id} topic={topic} row={selected ?? rows[0]} />
      </div>
    </div>
  </div>
}

export function KafkaProducer({ id, topic, count, production,initial }: Props & { production: boolean;initial?:string }) {
  const [format, setFormat] = useState<'json' | 'text'>('json')
  const [key, setKey] = useState('')
  const [part, setPart] = useState('')
  const [value, setValue] = useState(initial??'{}')
  const [keepHistory,retain]=useState(false)
  const history=useStudio(s=>s.library.clips.filter(c=>c.kind==='Kafka'&&(!c.project||c.project===s.current)))
  const [headers, setHeaders] = useState('{}')
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState<KafkaReceipt>()
  const [error, setError] = useState('')
  const send = async () => {
    if (busy || production) return
    setBusy(true)
    setError('')
    setReceipt(undefined)
    try {
      const parsed: unknown = JSON.parse(headers || '{}')
      checkHeaders(parsed)
      if (format === 'json') JSON.parse(value)
      const result = await api.kafka.send(id, { topic, format, value, headers: parsed, partition: part ? Number(part) : undefined, key: key || undefined })
      if (result) {
        setReceipt(result)
        if(keepHistory)void save(l=>({clips:[{id:crypto.randomUUID(),name:topic+' · '+new Date().toLocaleString(),kind:'Kafka',project:project()?.id||'',tags:'history',body:value,versions:[]},...l.clips.filter(c=>c.kind!=='Kafka'||c.tags!=='history'||c.star),...l.clips.filter(c=>c.kind==='Kafka'&&c.tags==='history'&&!c.star).slice(0,49)]}))
      }
    } catch (e) {
      setError(e instanceof SyntaxError ? t('K.invalid') : errMsg(e))
    } finally { setBusy(false) }
  }
  return <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
    <div className={cn('rounded-md bg-muted px-3 py-2 text-xs', production && 'text-destructive')}>{production ? t('K.prod') : t('K.confirm')}</div>
    <fieldset disabled={busy} className="grid grid-cols-3 gap-2">
      <Select value={format} onChange={e => setFormat(e.target.value === 'text' ? 'text' : 'json')}>
        <option value="json">JSON</option><option value="text">{t('K.text')}</option>
      </Select>
      <Select value={part} onChange={e => setPart(e.target.value)}><option value="">{t('K.auto')}</option>{options(count)}</Select>
      <Input mono placeholder="Key" value={key} onChange={e => setKey(e.target.value)} />
    </fieldset>
    <div className="mq-card min-h-[110px]">
      <div className="mq-heading">{t('K.headers')}</div>
      <CodeEditor fontScope="kafka" language="json" height={74} value={headers} onChange={setHeaders} readOnly={busy} />
    </div>
    <div className="mq-card min-h-[165px] flex-1">
      <div className="mq-heading">Value <span className="text-xs font-normal text-muted-foreground">{fmtBytes(new Blob([value]).size)}</span>
        <select className="field-sm max-w-36" value="" onChange={e=>setValue(e.target.value)}><option value="">模板 / 历史</option>{history.map(c=><option key={c.id} value={c.body}>{c.name}</option>)}</select>
        <button onClick={()=>setValue(expand(value,project()?.variables))}>展开变量</button>
        <AiAction size="xs" onClick={()=>aiDraft('生成 Kafka 测试消息\n'+value)}>{aiText('AI.testMessage')}</AiAction>
        {format === 'json' && <Button variant="ghost" size="xs" disabled={busy} className="ml-auto" onClick={() => setValue(pretty(value))}>{t('K.pretty')}</Button>}
      </div>
      <div className="min-h-0 flex-1"><CodeEditor fontScope="kafka" language={format === 'json' ? 'json' : 'plaintext'} value={value} onChange={setValue} readOnly={busy} /></div>
    </div>
    {error && <p role="alert" className="break-all text-destructive">{error}</p>}
    <div className="flex shrink-0 items-center justify-between gap-3">
      {receipt && <span data-kafka-receipt className="flex items-center gap-2"><CheckCircle2 size={15} className="text-emerald-600" />{t('K.success')} · P{receipt.partition} · Offset {receipt.offset} · {receipt.durationMs} ms</span>}
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={keepHistory} onChange={e=>retain(e.target.checked)} />保存正文到加密历史</label>
      <Button data-kafka-send className="ml-auto" variant="primary" icon={<Send size={14} />} loading={busy} disabled={production || topic.startsWith('__')} onClick={() => void send()}>{t('K.send')}</Button>
    </div>
  </div>
}
