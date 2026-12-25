import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import {indexResources,aiDraft} from '../studio/state'
import { useEffect, useState } from 'react'
import { Activity, Database, Inbox, Layers, RefreshCw, Search, Send, Users, Workflow } from 'lucide-react'
import type { Connection, WorkspaceTab } from '@shared/types'
import type { KafkaCluster, KafkaGroupDetail, KafkaPartition } from '@shared/kafka'
import { useApp } from '../store/appStore'
import { api, cn, errMsg } from '../lib/utils'
import { uiText as t } from '../lib/i18n'
import { Badge, Button, IconButton, Input, Select, Spinner } from '../components/ui'
import { KafkaMessages, KafkaProducer } from './KafkaMessages'
import './Kafka.css'

const pages = ['overview', 'browse', 'partitions', 'groups', 'send'] as const
const icons = { overview: Activity, browse: Inbox, partitions: Layers, groups: Users, send: Send }
type Page = typeof pages[number]

// Discard stale results when switching connection, topic or consumer group.
function useRequest<T>(load: () => Promise<T>, key: string, enabled = true): { data?: T; error?: string } {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: '' })
  useEffect(() => {
    if (!enabled) return
    let current = true
    load().then(data => { if (current) setState({ key, data }) })
      .catch(e => { if (current) setState({ key, error: errMsg(e) }) })
    return () => { current = false }
  }, [key, enabled])
  return state.key === key && enabled ? state : {}
}

function Feedback({ error }: { error?: string }) {
  return error ? <p className="m-3 break-words rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive" role="alert">{error}</p>
    : <div className="flex items-center gap-2 p-5 text-xs text-muted-foreground"><Spinner size={15} />{t('Common.Loading')}</div>
}

function Overview({ cluster, select }: { cluster: KafkaCluster; select: (name: string) => void }) {
  const [filter, setFilter] = useState('')
  const visible = cluster.topics.filter(item => item.name.toLowerCase().includes(filter.toLowerCase()))
  const problems = cluster.topics.reduce((total, item) => total + item.unhealthy, 0)
  const stats = [
    ['Brokers', cluster.brokers.length], ['Topics', cluster.topics.length],
    [t('K.partitions'), cluster.topics.reduce((n, item) => n + item.count, 0)], [t('K.alert'), problems]
  ] as const
  return <div data-kafka-overview className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
    <div className="grid grid-cols-4 gap-3">
      {stats.map(([label, count], i) => <div key={label} className="rounded-xl border border-border bg-card px-4 py-3">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={cn('mt-1 text-2xl font-semibold tabular-nums', i === 3 && (count ? 'text-amber-600' : 'text-emerald-600'))}>{count}</div>
      </div>)}
    </div>
    <div className="mq-overview grid min-h-[260px] flex-1 grid-cols-[minmax(0,1.5fr)_minmax(230px,1fr)] gap-3">
      <div className="mq-card">
        <div className="mq-heading"><Layers size={14} />Topics
          <Input className="ml-auto !h-7 !w-[55%]" placeholder={t('K.find')} value={filter} onChange={e => setFilter(e.target.value)} />
        </div>
        <div className="min-h-0 overflow-auto">
          {visible.map(item => <button key={item.name} data-kafka-topic={item.name} onClick={() => select(item.name)}
            className="flex w-full items-center gap-3 border-b border-border/60 px-4 py-2.5 text-left hover:bg-primary/5 hover:text-primary">
            <span className="min-w-0 flex-1 truncate font-mono" title={item.name}>{item.name}</span>
            {item.unhealthy > 0 && <Badge color="amber">{item.unhealthy} !</Badge>}
            <span className="text-xs text-muted-foreground">{item.count} P</span>
          </button>)}
          {!visible.length && <p className="p-4 text-muted-foreground">{t('K.emptyTopics')}</p>}
        </div>
      </div>
      <div className="mq-card">
        <div className="mq-heading"><Database size={14} />Brokers</div>
        <div className="overflow-auto">{cluster.brokers.map(b => <div key={b.id} className="border-b border-border/60 p-3">
          <div className="flex items-center gap-2 text-muted-foreground">ID {b.id}
            {b.id === cluster.controller && <Badge color="teal">Controller</Badge>}{b.rack && 'Rack ' + b.rack}
          </div>
          <div className="mt-1 break-all font-mono">{b.host}:{b.port}</div>
        </div>)}</div>
        <div className="mt-auto break-all border-t border-border p-3 text-[11px] text-muted-foreground">Cluster ID · {cluster.id}</div>
      </div>
    </div>
  </div>
}

function Partitions({ rows }: { rows: KafkaPartition[] }) {
  return <div className="min-h-0 overflow-auto p-3"><table className="mq-table">
    <thead><tr>{['Partition', 'Leader', 'Replicas', 'ISR', 'Start offset', 'End offset'].map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(p => <tr key={p.partition} className={cn(p.isr.length < p.replicas.length && 'text-amber-600')}>
      <td>{p.partition}</td><td>{p.leader}</td><td>{p.replicas.join(', ')}</td><td>{p.isr.join(', ')}</td><td>{p.start}</td><td>{p.end}</td>
    </tr>)}</tbody>
  </table></div>
}

const lagSamples=new Map<string,number[]>()
function GroupInfo({ group,sample }: { group: KafkaGroupDetail;sample:string }) {
  const lag = group.offsets.length && group.offsets.every(p => p.lag !== null)
    ? group.offsets.reduce((n, p) => n + BigInt(p.lag!), 0n).toLocaleString() : '—'
  const [trend,setTrend]=useState<number[]>([])
  useEffect(()=>{
    if(lag==='—')return
    const samples=[...(lagSamples.get(sample)||[]),Number(group.offsets.reduce((n,p)=>n+BigInt(p.lag!),0n))].slice(-36)
    lagSamples.set(sample,samples);setTrend(samples)
  },[group,sample])
  return <div className="min-w-0 flex-1 space-y-3 overflow-auto p-3">
    <div className="flex h-10 items-end gap-1">{trend.map((n,i)=><span key={i} title={String(n)} className="w-2 rounded-t bg-primary" style={{height:2+n/Math.max(1,...trend)*34}}/>)}<AiAction size="xs" onClick={()=>aiDraft('分析 Kafka 积压 '+JSON.stringify({trend,group}))}>{aiText('AI.lag')}</AiAction></div>
    <div className="flex flex-wrap items-center gap-3"><Badge color="teal">{group.state}</Badge>
      {t('K.member')} · {group.members.length}<strong className="ml-auto">{t('K.lag')} · {lag}</strong>
    </div>
    {!!group.members.length && <table className="mq-table"><thead><tr><th>Client</th><th>Host</th><th>{t('K.assignment')}</th></tr></thead>
      <tbody>{group.members.map(m => <tr key={m.id}><td title={m.id}>{m.client}</td><td>{m.host}</td><td>{m.assignments.join(' · ')}</td></tr>)}</tbody>
    </table>}
    {group.offsets.length ? <table className="mq-table">
      <thead><tr>{['Topic', 'Partition', 'Offset', 'End', 'Lag'].map(s => <th key={s}>{s}</th>)}</tr></thead>
      <tbody>{group.offsets.map(p => <tr key={p.topic + ':' + p.partition}>
        <td>{p.topic}</td><td>{p.partition}</td><td>{p.current}</td><td>{p.end ?? '—'}</td>
        <td className={cn(p.lag && p.lag !== '0' && 'font-semibold text-amber-600')}>{p.lag ?? '—'}</td>
      </tr>)}</tbody>
    </table> : <p className="text-muted-foreground">{t('K.noOffset')}</p>}
  </div>
}

function Groups({ id, refresh }: { id: string; refresh: number }) {
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const list = useRequest(() => api.kafka.groups(id), id + refresh)
  const groups = list.data?.filter(g => g.id.toLowerCase().includes(filter.toLowerCase()))
  const active = groups?.find(g => g.id === selected)?.id || groups?.[0]?.id || ''
  const detail = useRequest(() => api.kafka.group(id, active), JSON.stringify([id, active, refresh]), !!active)
  if (!list.data) return <Feedback error={list.error} />
  return <div className="flex min-h-0 flex-1">
    <div className="w-[29%] min-w-[170px] space-y-1 overflow-auto border-r border-border bg-card p-2">
      <Input placeholder={t('K.groupSearch')} value={filter} onChange={e => setFilter(e.target.value)} />
      {groups?.map(g => <button className={cn('block w-full rounded-md px-2 py-2 text-left hover:bg-muted', active === g.id && 'bg-primary/10 text-primary')}
        key={g.id} onClick={() => setSelected(g.id)}><span className="block truncate" title={g.id}>{g.id}</span><small>{g.state}</small></button>)}
    </div>
    {!active ? <p className="p-4 text-muted-foreground">{t('K.noGroup')}</p>
      : detail.data ? <GroupInfo sample={id+':'+active} group={detail.data} /> : <Feedback error={detail.error} />}
  </div>
}

function Workspace({ conn,tab }: { conn: Connection;tab:WorkspaceTab }) {
  const [page, setPage] = useState<Page>(tab.params.sql?'send':tab.params.dbLookup?'browse':'overview')
  const [selected, setSelected] = useState(tab.params.index||'')
  const [version, refresh] = useState(0)
  const env = useApp(s => s.environments.find(item => item.id === conn.environmentId))
  const cluster = useRequest(() => api.kafka.cluster(conn.id), conn.id + version)
  const topics = cluster.data?.topics ?? []
  useEffect(()=>{for(const t of cluster.data?.topics||[])indexResources('◉',{...tab,params:{connectionId:conn.id,index:t.name,dbLookup:t.name}},[t.name])},[cluster.data])
  const topic = topics.find(item => item.name === selected) ?? topics[0]
  const name = topic?.name ?? ''
  const parts = useRequest(() => api.kafka.partitions(conn.id, name), JSON.stringify([conn.id, name, version]), !!name && page === 'partitions')
  const choose = (value: string) => { setSelected(value); setPage('browse') }
  const scoped = page !== 'overview' && page !== 'groups'
  return <div className="mq flex h-full min-h-0 flex-col bg-background text-[12.5px]">
    <div className="work-toolbar flex min-h-11 items-center gap-2 overflow-x-auto border-b border-border bg-panel px-3">
      <Workflow className="shrink-0 text-primary" size={16} /><strong className="max-w-[220px] truncate">{conn.name}</strong>
      <Badge color={env?.isProduction || env?.type === 'production' ? 'red' : 'gray'}>{env?.name ?? t('K.noEnv')}</Badge>
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{conn.config.kafkaBrokers}</span>
      <IconButton title={t('Common.Refresh')} onClick={() => refresh(v => v + 1)}><RefreshCw size={14} /></IconButton>
    </div>
    <div className="flex shrink-0 items-center gap-1 overflow-auto border-b border-border bg-card px-3">
      {pages.map(key => {
        const Icon = icons[key]
        return <button key={key} data-kafka-page={key} aria-pressed={page === key} onClick={() => setPage(key)}
          className="flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-2.5 py-3 font-medium text-muted-foreground hover:text-primary aria-pressed:border-primary aria-pressed:text-primary">
          <Icon size={14} />{t(`K.${key}`)}
        </button>
      })}
    </div>
    {scoped && cluster.data && <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
      <span className="font-medium">Topic</span>
      <Select className="!w-auto min-w-0 max-w-[65%]" aria-label={t('K.select')} value={name} onChange={e => setSelected(e.target.value)}>
        {topics.map(item => <option key={item.name}>{item.name}</option>)}
      </Select>
      {topic && <span className="text-xs text-muted-foreground">{topic.count} {t('K.partitions')}</span>}
    </div>}
    {page === 'groups' ? <Groups id={conn.id} refresh={version} /> : !cluster.data ? <Feedback error={cluster.error} />
      : page === 'overview' ? <Overview cluster={cluster.data} select={choose} />
      : !topic ? <p className="p-4">{t('K.emptyTopics')}</p>
      : page === 'partitions' ? parts.data ? <Partitions rows={parts.data} /> : <Feedback error={parts.error} />
      : page === 'send' ? <KafkaProducer initial={tab.params.sql} key={name} id={conn.id} topic={name} count={topic.count} production={!!env?.isProduction || env?.type === 'production'} />
      : <KafkaMessages lookup={tab.params.dbLookup} key={name} id={conn.id} topic={name} count={topic.count} />}
  </div>
}

export default function Kafka({ tab }: { tab: WorkspaceTab }) {
  const connections = useApp(s => s.connections)
  const conn = connections.find(c => c.kind === 'kafka' && c.id === tab.params.connectionId)
  if (!conn) return <div className="flex h-full flex-col items-center justify-center gap-3 text-sm">
    <Search size={28} className="text-muted-foreground" />{t('K.empty')}
    {connections.filter(c => c.kind === 'kafka').map(c => <Button key={c.id} onClick={() => {
      useApp.getState().updateTabParams(tab.id, { connectionId: c.id })
      useApp.getState().updateTab(tab.id, { title: c.name })
    }}>{c.name}</Button>)}
  </div>
  return <Workspace key={conn.id + ':' + conn.updatedAt} conn={conn} tab={tab} />
}
