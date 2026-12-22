import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { Activity, Gauge, Play, RefreshCw, Send, Square, Trash2 } from 'lucide-react'
import type { RedisBigKeyResult, RedisClusterNodeInfo, RedisInfoResult, RedisPubSubEvent, RedisSlowlogEntry } from '@shared/types'
import { api, errMsg, fmtBytes, fmtTime } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Badge, Button, Empty, IconButton, Input, Modal, Spinner, cn } from './ui'

type AnaTab = 'info' | 'slowlog' | 'bigkeys' | 'cluster' | 'pubsub'

export function RedisAnalysisModal({ open, connectionId, onClose }: { open: boolean; connectionId: string; onClose: () => void }): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [tab, setTab] = useState<AnaTab>('info')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [info, setInfo] = useState<RedisInfoResult | null>(null)
  const [infoFilter, setInfoFilter] = useState('')
  const [slowlog, setSlowlog] = useState<RedisSlowlogEntry[] | null>(null)
  const [bigPattern, setBigPattern] = useState('*')
  const [sampleSize, setSampleSize] = useState('1000')
  const [bigResult, setBigResult] = useState<RedisBigKeyResult | null>(null)
  const [nodes, setNodes] = useState<RedisClusterNodeInfo[] | null>(null)
  const [channelInput, setChannelInput] = useState('')
  const [subscribed, setSubscribed] = useState<string[]>([])
  const [messages, setMessages] = useState<RedisPubSubEvent[]>([])
  const [pubChannel, setPubChannel] = useState('')
  const [pubMessage, setPubMessage] = useState('')

  const runLoad = useCallback(
    async (which: AnaTab): Promise<void> => {
      setError('')
      setLoading(true)
      try {
        if (which === 'info') setInfo(await api.redis.info(connectionId))
        else if (which === 'slowlog') setSlowlog(await api.redis.slowlog(connectionId, 100))
        else if (which === 'cluster') setNodes(await api.redis.clusterNodes(connectionId))
      } catch (e) {
        setError(errMsg(e))
        if (which === 'cluster') setNodes(null)
      } finally {
        setLoading(false)
      }
    },
    [connectionId]
  )

  useEffect(() => {
    if (!open) return
    setTab('info')
    setInfo(null)
    setSlowlog(null)
    setBigResult(null)
    setNodes(null)
    setError('')
    setMessages([])
    void api.redis.unsubscribe(connectionId).catch(() => undefined)
    setSubscribed([])
    void runLoad('info')
    const off = api.redis.onPubSub((ev) => {
      if (ev.connectionId === connectionId) setMessages((prev) => [...prev.slice(-499), ev])
    })
    return () => {
      off()
      void api.redis.unsubscribe(connectionId).catch(() => undefined)
    }
  }, [open, connectionId, runLoad])

  const switchTab = (t: AnaTab): void => {
    setTab(t)
    setError('')
    if (t === 'info' && !info) void runLoad('info')
    if (t === 'slowlog' && !slowlog) void runLoad('slowlog')
    if (t === 'cluster' && !nodes) void runLoad('cluster')
  }

  const analyze = async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      setBigResult(await api.redis.analyzeBigKeys(connectionId, { pattern: bigPattern || '*', sampleSize: Number(sampleSize) || 1000 }))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }

  const startSubscribe = async (): Promise<void> => {
    const chans = channelInput.split(',').map((s) => s.trim()).filter(Boolean)
    if (!chans.length) return toast('warning', uiText('RedisExtras.EnterChannelNamesSeparatedByCommas'))
    try {
      setSubscribed(await api.redis.subscribe(connectionId, chans))
      toast('success', uiText('RedisExtras.SubscribedTo', chans.join(', ')))
    } catch (e) {
      toast('error', uiText('RedisExtras.SubscriptionFailed') + errMsg(e))
    }
  }

  const stopSubscribe = async (): Promise<void> => {
    try {
      await api.redis.unsubscribe(connectionId)
    } catch {
      /* ignore */
    }
    setSubscribed([])
  }

  const publish = async (): Promise<void> => {
    if (!pubChannel.trim() || !pubMessage.trim()) return toast('warning', uiText('RedisExtras.EnterAChannelAndMessage'))
    try {
      const n = await api.redis.publish(connectionId, pubChannel.trim(), pubMessage)
      toast('success', uiText('RedisExtras.PublishedToSubscribers', n))
      setPubMessage('')
    } catch (e) {
      toast('error', uiText('RedisExtras.PublishFailed') + errMsg(e))
    }
  }

  const filteredInfo = info
    ? info.sections
        .map((sec) => ({ ...sec, entries: sec.entries.filter((e) => !infoFilter.trim() || `${sec.section} ${e.key} ${e.value}`.toLowerCase().includes(infoFilter.trim().toLowerCase())) }))
        .filter((sec) => sec.entries.length > 0)
    : []

  return (
    <Modal open={open} onClose={onClose} title={uiText('RedisExtras.RedisDiagnostics')} width={960}
      footer={
        <>
          {error && <span className="mr-auto shrink-0 text-[11.5px] text-destructive">{error}</span>}
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-1 border-b border-border pb-2">
          {(
            [
              ['info', uiText('RedisExtras.InfoDashboard')],
              ['slowlog', 'Slowlog'],
              ['bigkeys', uiText('RedisExtras.BigKeys')],
              ['cluster', uiText('RedisExtras.ClusterNodes')],
              ['pubsub', 'Pub / Sub']
            ] as [AnaTab, string][]
          ).map(([k, label]) => (
            <button key={k} className={cn('h-7 rounded-md px-3 text-[12px] transition-colors', tab === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')} onClick={() => switchTab(k)}>
              {label}
            </button>
          ))}
          {(tab === 'info' || tab === 'slowlog') && (
            <IconButton size="sm" className="ml-auto" title={uiText('Common.Refresh')} onClick={() => void runLoad(tab)}><RefreshCw size={13} /></IconButton>
          )}
        </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('Common.Loading')}</div>
        )}

        {!loading && tab === 'info' && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Input className="h-7 max-w-[280px] text-[12px]" placeholder={uiText('RedisExtras.FilterInfoFieldsEGMemory')} value={infoFilter} onChange={(e) => setInfoFilter(e.target.value)} />
              <span className="text-[11.5px] text-muted-foreground">{uiText('Common.Total')} {info?.sections.reduce((n, s) => n + s.entries.length, 0) ?? 0}  {uiText('RedisExtras.Items')}</span>
            </div>
            <div className="max-h-[440px] space-y-3 overflow-auto">
              {info && filteredInfo.length === 0 && <Empty icon={<Activity size={24} />} title={uiText('RedisExtras.NoMatchingFields')} />}
              {filteredInfo.map((sec) => (
                <div key={sec.section} className="overflow-hidden rounded-lg border border-border">
                  <div className="flex items-center gap-1.5 bg-panel px-2.5 py-1.5 text-[12px] font-semibold"><Gauge size={12} className="text-primary" /> {sec.section}</div>
                  <table className="w-full text-[11.5px]">
                    <tbody>
                      {sec.entries.map((e, i) => (
                        <tr key={e.key + i} className="border-t border-border/60">
                          <td className="w-[230px] px-2.5 py-1 font-mono text-muted-foreground">{e.key}</td>
                          <td className="selectable break-all px-2.5 py-1 font-mono">{e.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        )}

        {!loading && tab === 'slowlog' && (
          <div className="max-h-[440px] overflow-auto rounded-lg border border-border">
            {slowlog === null || slowlog.length === 0 ? (
              <Empty icon={<Activity size={24} />} title={uiText('RedisExtras.NoSlowQueries')} desc={uiText('RedisExtras.OnlyCommandsSlowerThanTheConfigured')} />
            ) : (
              <table className="w-full text-[11.5px]">
                <thead className="sticky top-0 bg-panel text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Time')}</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">{uiText('Common.Duration')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.Command')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.Client')}</th>
                  </tr>
                </thead>
                <tbody>
                  {slowlog.map((s) => (
                    <tr key={s.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-2.5 py-1 text-muted-foreground">{fmtTime(s.timestamp * 1000)}</td>
                      <td className="whitespace-nowrap px-2.5 py-1 text-right font-mono">{s.durationUs >= 1000 ? `${(s.durationUs / 1000).toFixed(2)}ms` : `${s.durationUs}µs`}</td>
                      <td className="selectable max-w-[460px] break-all px-2.5 py-1 font-mono">{s.command}</td>
                      <td className="whitespace-nowrap px-2.5 py-1 font-mono text-muted-foreground">{s.clientAddr}{s.clientName ? ` (${s.clientName})` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {!loading && tab === 'bigkeys' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('RedisExtras.KeyPattern')}</div>
                <Input className="h-7 w-[180px] text-[12px]" mono value={bigPattern} onChange={(e) => setBigPattern(e.target.value)} />
              </div>
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('RedisExtras.SampleLimit')}</div>
                <Input className="h-7 w-[120px] text-[12px]" value={sampleSize} onChange={(e) => setSampleSize(e.target.value)} />
              </div>
              <Button variant="primary" size="sm" icon={<Play size={12} />} loading={loading} onClick={() => void analyze()}>{uiText('RedisExtras.Scan')}</Button>
              <span className="text-[11.5px] text-muted-foreground">{uiText('RedisExtras.EstimateKeySizesWithScanSamples')}</span>
            </div>
            {bigResult && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                  <Badge color="blue">{uiText('RedisExtras.Sampled')} {bigResult.scanned}  {uiText('RedisExtras.Keys')}</Badge>
                  {bigResult.sampled && <Badge color="amber">{uiText('RedisExtras.SampleLimitReachedResultsCoverOnly')}</Badge>}
                  <span>{uiText('Common.Duration')} {bigResult.durationMs}ms</span>
                </div>
                <div className="max-h-[380px] overflow-auto rounded-lg border border-border">
                  {bigResult.keys.length === 0 ? (
                    <Empty icon={<Gauge size={24} />} title={uiText('RedisExtras.NoKeysFound')} desc={uiText('RedisExtras.CheckThePatternOrIncreaseThe')} />
                  ) : (
                    <table className="w-full text-[11.5px]">
                      <thead className="sticky top-0 bg-panel text-muted-foreground">
                        <tr>
                          <th className="px-2.5 py-1.5 text-left font-medium">Key</th>
                          <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">{uiText('RedisExtras.Memory')}</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">{uiText('RedisExtras.Items2')}</th>
                          <th className="px-2.5 py-1.5 text-right font-medium">TTL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bigResult.keys.map((k) => (
                          <tr key={k.key} className="border-t border-border">
                            <td className="selectable max-w-[420px] truncate px-2.5 py-1 font-mono" title={k.key}>{k.key}</td>
                            <td className="px-2.5 py-1"><Badge color="gray">{k.type}</Badge></td>
                            <td className="px-2.5 py-1 text-right font-mono">{k.sizeBytes > 0 ? fmtBytes(k.sizeBytes) : '—'}</td>
                            <td className="px-2.5 py-1 text-right font-mono">{k.elements ?? '—'}</td>
                            <td className="px-2.5 py-1 text-right font-mono text-muted-foreground">{k.ttl === -1 ? uiText('Common.Persistent') : k.ttl}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {!loading && tab === 'cluster' && (
          <>
            {nodes === null ? (
              <Empty icon={<Activity size={24} />} title={uiText('RedisExtras.CannotLoadNodes')} desc={uiText('RedisExtras.OnlyAvailableInRedisClusterMode')} />
            ) : (
              <div className="max-h-[420px] overflow-auto rounded-lg border border-border">
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-panel text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.NodeId')}</th>
                      <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.Address')}</th>
                      <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.RoleFlags')}</th>
                      <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.Slots')}</th>
                      <th className="px-2.5 py-1.5 text-left font-medium">{uiText('RedisExtras.Status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nodes.map((n) => (
                      <tr key={n.id} className="border-t border-border">
                        <td className="px-2.5 py-1 font-mono text-muted-foreground" title={n.id}>{n.id.slice(0, 12)}…</td>
                        <td className="px-2.5 py-1 font-mono">{n.address}</td>
                        <td className="px-2.5 py-1">
                          <span className="flex flex-wrap gap-1">
                            {n.flags.map((f) => <Badge key={f} color={f === 'master' ? 'blue' : f === 'fail' || f === 'fail?' ? 'red' : 'gray'}>{f}</Badge>)}
                          </span>
                        </td>
                        <td className="max-w-[220px] truncate px-2.5 py-1 font-mono" title={n.slots}>{n.slots || '—'}</td>
                        <td className="px-2.5 py-1"><Badge color={n.linkState === 'connected' ? 'green' : 'red'}>{n.linkState}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {!loading && tab === 'pubsub' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-panel p-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-medium">{uiText('RedisExtras.SubscribeToChannel')}</span>
                <Input className="h-7 w-[220px] text-[12px]" mono placeholder={uiText('RedisExtras.EGNewsOrders')} value={channelInput} onChange={(e) => setChannelInput(e.target.value)} disabled={subscribed.length > 0} />
              </div>
              {subscribed.length > 0 ? (
                <>
                  <Badge color="green">{uiText('RedisExtras.Subscribed')}{subscribed.join(', ')}</Badge>
                  <Button variant="danger" size="sm" icon={<Square size={12} />} onClick={() => void stopSubscribe()}>{uiText('RedisExtras.Unsubscribe')}</Button>
                </>
              ) : (
                <Button variant="primary" size="sm" icon={<Play size={12} />} onClick={() => void startSubscribe()}>{uiText('RedisExtras.Subscribe')}</Button>
              )}
              <div className="ml-auto flex items-center gap-1.5">
                <Input className="h-7 w-[120px] text-[12px]" mono placeholder={uiText('RedisExtras.PublishToChannel')} value={pubChannel} onChange={(e) => setPubChannel(e.target.value)} />
                <Input className="h-7 w-[180px] text-[12px]" placeholder={uiText('RedisExtras.Message')} value={pubMessage} onChange={(e) => setPubMessage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void publish()} />
                <Button variant="outline" size="sm" icon={<Send size={12} />} onClick={() => void publish()}>{uiText('RedisExtras.Publish')}</Button>
              </div>
            </div>
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('RedisExtras.Messages')}{messages.length}）</span>
              <Button variant="ghost" size="xs" icon={<Trash2 size={11} />} disabled={messages.length === 0} onClick={() => setMessages([])}>{uiText('RedisExtras.ClearMessages')}</Button>
            </div>
            <div className="max-h-[320px] space-y-1 overflow-auto rounded-lg border border-border p-2">
              {messages.length === 0 && <div className="py-6 text-center text-[12px] text-muted-foreground">{subscribed.length > 0 ? uiText('RedisExtras.WaitingForMessagesPublishToA') : uiText('RedisExtras.SubscribeToSeeIncomingMessages')}</div>}
              {messages.map((m, i) => (
                <div key={i} className="rounded-md border border-border bg-card px-2.5 py-1.5 text-[11.5px]">
                  <div className="mb-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                    <Badge color="purple">{m.channel}</Badge>
                    <span className="ml-auto">{fmtTime(m.ts)}</span>
                  </div>
                  <pre className="selectable whitespace-pre-wrap break-all font-mono">{m.message}</pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
