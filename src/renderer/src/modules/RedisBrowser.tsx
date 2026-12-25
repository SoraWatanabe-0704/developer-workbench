import { AiAction } from '../components/AiAction'
import {indexResources,studio,save,useStudio,inspect} from '../studio/state'
import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, Clock, Database, Eraser, Layers, Pencil, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react'
import type { RedisKeyDetail, RedisKeyInfo, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtBytes, fmtTime } from '../lib/utils'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Spinner, Textarea } from '../components/ui'
import { useWorkspaceContext } from '../store/contextStore'
import { askAiAboutTabContext } from '../lib/aiActions'
import { RedisAnalysisModal } from '../components/RedisExtras'

const TYPE_COLOR: Record<string, 'blue' | 'green' | 'amber' | 'purple' | 'teal' | 'orange' | 'gray'> = {
  string: 'blue',
  hash: 'green',
  list: 'amber',
  set: 'purple',
  zset: 'teal',
  stream: 'orange',
  none: 'gray'
}

function ttlText(ttl: number): string {
  if (ttl === -1) return uiText('Common.Persistent')
  if (ttl === -2) return uiText('RedisBrowser.Expired')
  if (ttl < 60) return `${ttl}s`
  if (ttl < 3600) return `${Math.floor(ttl / 60)}m${ttl % 60}s`
  if (ttl < 86400) return `${Math.floor(ttl / 3600)}h${Math.floor((ttl % 3600) / 60)}m`
  return `${Math.floor(ttl / 86400)}d`
}

export function RedisBrowser({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connectionId = tab.params.connectionId ?? ''
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const conn = connections.find((c) => c.id === connectionId)

  const [pattern, setPattern] = useState(tab.params.dbLookup||'*')
  const [typeFilter, setTypeFilter] = useState('')
  const [keys, setKeys] = useState<RedisKeyInfo[]>([])
  const [cursor, setCursor] = useState('0')
  const [done, setDone] = useState(true)
  const [listLoading, setListLoading] = useState(false)
  const [listErr, setListErr] = useState<string | null>(null)
  const [dbsize, setDbsize] = useState<number | null>(null)
  const [scanned, setScanned] = useState(0)

  const [selKey, setSelKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<RedisKeyDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailErr, setDetailErr] = useState<string | null>(null)
  const [strVal, setStrVal] = useState('')
  const [ttlInput, setTtlInput] = useState('')
  const [saving, setSaving] = useState(false)

  // 各类型的“新增”输入
  const [addField, setAddField] = useState({ field: '', value: '' })
  const [addItem, setAddItem] = useState('')
  const [addScore, setAddScore] = useState('0')
  const [addStream, setAddStream] = useState('')
  // 行内编辑
  const [editIdx, setEditIdx] = useState<number | null>(null)
  const [editVal, setEditVal] = useState('')
  // 弹窗
  const [newKeyModal, setNewKeyModal] = useState<{ key: string; type: string; value: string; ttl: string } | null>(null)
  const [renameModal, setRenameModal] = useState<{ value: string } | null>(null)
  const [analysisOpen, setAnalysisOpen] = useState(false)

  // 发布 Redis 浏览器快照：当前筛选 + Key 列表 + 选中 Key 的完整详情，供 AI 上下文授权
  useEffect(() => {
    if (!connectionId) return
    useWorkspaceContext.getState().publish({
      kind: 'redis-browser',
      tabId: tab.id,
      connectionId,
      connectionName: conn?.name,
      host: conn?.config.host,
      port: conn?.config.port,
      db: conn?.config.db,
      pattern,
      typeFilter,
      keys,
      dbsize,
      selectedKey: selKey,
      detail,
      detailErr
    })
  }, [tab.id, connectionId, conn?.name, conn?.config.host, conn?.config.port, conn?.config.db, pattern, typeFilter, keys, dbsize, selKey, detail, detailErr])

  const scanKeys = useCallback(
    async (reset: boolean, nextCursor = '0'): Promise<void> => {
      if (!connectionId) return
      setListLoading(true)
      setListErr(null)
      try {
        const res = await api.redis.scan(connectionId, { pattern, cursor: nextCursor, count: 300, type: typeFilter || undefined })
        if (reset) {
          setKeys(res.keys)
          setScanned(res.keys.length)
          void api.redis.dbsize(connectionId).then(setDbsize).catch(() => setDbsize(null))
        } else {
          setKeys((prev) => {
            const seen = new Set(prev.map((k) => k.key))
            const merged = [...prev, ...res.keys.filter((k) => !seen.has(k.key))]
            setScanned(merged.length)
            return merged
          })
        }
        setCursor(res.cursor)
        setDone(res.done)
      } catch (e) {
        setListErr(errMsg(e))
      } finally {
        setListLoading(false)
      }
    },
    [connectionId, pattern, typeFilter]
  )

  const loadDetail = useCallback(
    async (key: string | null, silent = false): Promise<void> => {
      if (!key || !connectionId) {
        setDetail(null)
        return
      }
      if (!silent) setDetailLoading(true)
      setDetailErr(null)
      try {
        const d = await api.redis.getKey(connectionId, key)
        setDetail(d)
        setTtlInput(d.ttl > 0 ? String(d.ttl) : '-1')
        if (d.value.kind === 'string') setStrVal(d.value.value)
        setEditIdx(null)
      } catch (e) {
        setDetail(null)
        setDetailErr(errMsg(e))
      } finally {
        setDetailLoading(false)
      }
    },
    [connectionId]
  )

  useEffect(() => {
    void scanKeys(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId])

  const selectKey = (k: string): void => {
    setSelKey(k)
    setRecentKeys(prev=>[k,...prev.filter(x=>x!==k)].slice(0,20))
    void loadDetail(k)
  }

  const refreshAll = async (quiet = false): Promise<void> => {
    if (selKey) await loadDetail(selKey, quiet)
    await scanKeys(true)
  }

  const act = async (fn: () => Promise<unknown>, okMsg: string, reloadList = false): Promise<boolean> => {
    try {
      await fn()
      if (okMsg) toast('success', okMsg)
      if (selKey) await loadDetail(selKey, true)
      if (reloadList) await scanKeys(true)
      return true
    } catch (e) {
      toast('error', errMsg(e))
      return false
    }
  }

  const deleteKey = async (key: string): Promise<void> => {
    const ok = await confirm({ title: uiText('RedisBrowser.DeleteRedisKey'), message: uiText('RedisBrowser.PermanentlyDeleteKey', key), tone: 'danger', confirmLabel: uiText('Common.Delete'), requireCheck: uiText('RedisBrowser.IConfirmDeletionOfThisKey') })
    if (!ok) return
    const success = await act(() => api.redis.deleteKey(connectionId, key), uiText('RedisBrowser.Deleted'), true)
    if (success && selKey === key) {
      setSelKey(null)
      setDetail(null)
    }
  }

  const saveTtl = async (): Promise<void> => {
    if (!selKey) return
    const ttl = Number(ttlInput)
    if (isNaN(ttl)) return toast('warning', uiText('RedisBrowser.EnterTtlInSecondsOrFor'))
    await act(() => api.redis.setTtl(connectionId, selKey, ttl), ttl > 0 ? uiText('RedisBrowser.TtlSetToSeconds', ttl) : uiText('RedisBrowser.ExpiryRemoved'))
  }

  useEffect(() => {
    if (!selKey) return
    const timer = setInterval(() => {
      if (detail && detail.ttl > 0) {
        setDetail((d) => (d ? { ...d, ttl: Math.max(0, d.ttl - 1) } : d))
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [selKey, detail])

  const value = detail?.value
  const [recentKeys,setRecentKeys]=useState<string[]>([])
  const [branch,branchTo]=useState('')
  const favorites=useStudio(s=>s.library.clips.filter(c=>c.kind==='Redis Key'&&c.tags===connectionId))
  useEffect(()=>{for(const k of keys.slice(0,500))indexResources('$',{...tab,params:{connectionId,dbLookup:k.key}},[k.key])},[keys])
  const filteredKeys = useMemo(() => keys.filter(k=>!branch||k.key.startsWith(branch)), [keys,branch])

  const doCreateKey = async (): Promise<void> => {
    if (!newKeyModal?.key.trim()) return toast('warning', uiText('RedisBrowser.EnterKeyName'))
    const { key, type, value: v, ttl } = newKeyModal
    const val: unknown = type === 'string' ? v : type === 'hash' ? v.split('\n').filter(Boolean).map((l) => { const [f, ...rest] = l.split('='); return { field: (f ?? '').trim(), value: rest.join('=').trim() } }) : type === 'list' || type === 'set' ? v.split('\n').map((s) => s.trim()).filter(Boolean) : type === 'zset' ? v.split('\n').filter(Boolean).map((l) => { const [m, s] = l.split('|'); return { member: (m ?? '').trim(), score: Number(s) || 0 } }) : []
    setSaving(true)
    try {
      await api.redis.createKey(connectionId, key.trim(), type, val)
      const t = Number(ttl)
      if (t > 0) await api.redis.setTtl(connectionId, key.trim(), t)
      toast('success', uiText('RedisBrowser.KeyCreated'))
      setNewKeyModal(null)
      await scanKeys(true)
      selectKey(key.trim())
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  if (!conn) {
    return <Empty title={uiText('RedisBrowser.NoRedisConnection')} desc={uiText('RedisBrowser.ReopenFromTheRedisSidebar')} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Layers size={14} className="text-red-500" />
        <span className="text-[13px] font-semibold">Redis · {conn.name}</span>
        <Badge color="gray">{conn.config.host}:{conn.config.port}/{conn.config.db ?? 0}</Badge>
        {dbsize !== null && <Badge color="blue">DBSIZE {dbsize.toLocaleString()}</Badge>}
        <span className="text-[11.5px] text-muted-foreground">{uiText('RedisBrowser.Scanned')} {scanned}  {uiText('RedisBrowser.KeysScanPagination')}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="outline" size="sm" icon={<Activity size={13} />} onClick={() => setAnalysisOpen(true)} title={uiText('RedisBrowser.InfoSlowlogBigKeysClusterPubsub')}>
            {uiText('RedisBrowser.Diagnostics')}</Button>
          <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setNewKeyModal({ key: '', type: 'string', value: '', ttl: '-1' })}>
            {uiText('RedisBrowser.NewKey')}</Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左：Key 列表 */}
        <div className="flex w-[300px] shrink-0 flex-col border-r border-border bg-panel">
          <div className="space-y-1.5 border-b border-border p-2.5">
            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  className="field-sm field-mono w-full pl-6 text-[12px]"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  placeholder={uiText('RedisBrowser.PatternEGUser')}
                  onKeyDown={(e) => e.key === 'Enter' && void scanKeys(true)}
                />
              </div>
              <IconButton size="sm" title={uiText('RedisBrowser.ScanRefresh')} onClick={() => void scanKeys(true)}>
                <RefreshCw size={13} className={cn(listLoading && 'animate-spin-slow')} />
              </IconButton>
            </div>
            <div className="flex items-center gap-1.5">
              {['', 'string', 'hash', 'list', 'set', 'zset', 'stream'].map((t) => (
                <button
                  key={t || 'all'}
                  onClick={() => setTypeFilter(t)}
                  className={cn('h-5 rounded px-1.5 text-[10.5px] font-medium transition-colors', typeFilter === t ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}
                >
                  {t || uiText('RedisBrowser.All')}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            <div className="flex gap-1 mb-1">
              <select className="field-sm min-w-0 flex-1" value={branch} onChange={e=>branchTo(e.target.value)}>
              <option value="">Key · 全部</option>{[...new Set(keys.flatMap(k=>k.key.split(':').slice(0,-1).map((_,i,a)=>a.slice(0,i+1).join(':')+':')))].sort().map(k=><option key={k}>{k}</option>)}</select>
              <select className="field-sm max-w-20" value="" onChange={e=>selectKey(e.target.value)}><option value="">★</option><optgroup label="收藏">{favorites.map(c=><option key={c.id}>{c.name}</option>)}</optgroup><optgroup label="最近">{recentKeys.map(k=><option key={k}>{k}</option>)}</optgroup></select>
            </div>
            {listErr && <div className="p-2 text-[12px] text-destructive break-all">{listErr}</div>}
            {!listErr && filteredKeys.length === 0 && !listLoading && <div className="p-4 text-center text-[12px] text-muted-foreground">{uiText('RedisBrowser.NoMatchingKeys')}</div>}
            {filteredKeys.map((k) => (
              <div
                key={k.key}
                onClick={() => selectKey(k.key)}
                title={k.key}
                className={cn('group flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] hover:bg-muted/70', selKey === k.key && 'bg-accent text-accent-foreground')}
              >
                <Badge color={TYPE_COLOR[k.type] ?? 'gray'} className="!w-[46px] !justify-center !px-1 !text-[9.5px]">{k.type}</Badge>
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{k.key}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">{k.ttl > 0 ? ttlText(k.ttl) : ''}</span>
                <button
                  className="hidden shrink-0 text-muted-foreground hover:text-destructive group-hover:block"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deleteKey(k.key)
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            {listLoading && <div className="flex items-center justify-center gap-1.5 py-2 text-[11.5px] text-muted-foreground"><Spinner size={11} />  {uiText('RedisBrowser.Scanning')}</div>}
          </div>
          {!done && (
            <div className="border-t border-border p-2">
              <Button variant="outline" size="sm" className="w-full" loading={listLoading} onClick={() => void scanKeys(false, cursor)}>
                {uiText('RedisBrowser.LoadMoreCursor')} {cursor.slice(0, 8)}…）
              </Button>
            </div>
          )}
        </div>

        {/* 右：Key 详情 */}
        <div className="flex min-w-0 flex-1 flex-col">
          {!selKey ? (
            <Empty icon={<Database size={28} />} title={uiText('RedisBrowser.SelectAKey')} desc={uiText('RedisBrowser.EditValuesManageExpiryRenameOr')} />
          ) : detailLoading && !detail ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('RedisBrowser.ReadingKey')}</div>
          ) : detailErr ? (
            <div className="p-4"><div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive break-all">{detailErr}</div></div>
          ) : detail && value ? (
            <>
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-panel px-3 py-2">
                <Badge color={TYPE_COLOR[detail.type] ?? 'gray'}>{detail.type}</Badge>
                <span className="min-w-0 max-w-[380px] truncate font-mono text-[13px] font-semibold" title={detail.key}>{detail.key}</span>
                {detail.size !== undefined && <span className="text-[11.5px] text-muted-foreground">{uiText('RedisBrowser.Size')} {fmtBytes(detail.size)}</span>}
                {detail.truncated && <Badge color="amber">{uiText('RedisBrowser.ValueTruncated')}</Badge>}
                <div className="ml-auto flex items-center gap-1">
                  <Clock size={12} className="text-muted-foreground" />
                  <span className="text-[11.5px] text-muted-foreground">TTL</span>
                  <Input mono className="h-6 w-[92px] text-[11.5px]" value={ttlInput} onChange={(e) => setTtlInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void saveTtl()} title={uiText('RedisBrowser.SecondsForNoExpiry')} />
                  <Button variant="outline" size="xs" icon={<Save size={11} />} onClick={() => void saveTtl()}>
                    {uiText('Common.Settings')}</Button>
                  <span className="w-[54px] text-[11px] text-muted-foreground">{detail.ttl > 0 ? ttlText(detail.ttl) : detail.ttl === -1 ? uiText('Common.Persistent') : '—'}</span>
                  <IconButton size="sm" title={uiText('RedisBrowser.RenameKey')} onClick={() => setRenameModal({ value: detail.key })}>
                    <Pencil size={13} />
                  </IconButton>
                  <AiAction
                    variant="outline"
                    size="xs"
                    onClick={() => void askAiAboutTabContext(tab, uiText('RedisBrowser.ExplainThisRedisKeyItsData'))}
                    title={uiText('RedisBrowser.ShareKeyTypeTtlAndValue')}
                  >
                    {uiText('Common.Explain')}</AiAction>
                  <button onClick={()=>void save(l=>({clips:favorites.some(c=>c.name===selKey)?l.clips.filter(c=>!(c.kind==='Redis Key'&&c.tags===connectionId&&c.name===selKey)):[{id:crypto.randomUUID(),kind:'Redis Key',name:selKey,tags:connectionId,body:selKey,project:'',versions:[]},...l.clips]}))}>{favorites.some(c=>c.name===selKey)?'★':'☆'}</button>
                  <button onClick={()=>studio('redis',selKey,connectionId)}>Tools</button>
                  <IconButton size="sm" title={uiText('RedisBrowser.RefreshValue')} onClick={() => void loadDetail(selKey)}>
                    <RefreshCw size={13} />
                  </IconButton>
                  <IconButton size="sm" title={uiText('RedisBrowser.DeleteKey')} onClick={() => void deleteKey(detail.key)}>
                    <Trash2 size={13} className="text-destructive" />
                  </IconButton>
                </div>
              </div>

              <div data-font-scope="redis" tabIndex={0} className="redis-values min-h-0 flex-1 overflow-y-auto p-3">
                {value.kind === 'string' && (
                  <div className="flex h-full flex-col gap-2">
                    <Textarea data-font-text="redis" data-font-scope="redis" className="field-mono min-h-[160px] flex-1 text-[12.5px]" value={strVal} onChange={(e) => setStrVal(e.target.value)} spellCheck={false} />
                    <div className="flex items-center justify-between">
                      <button onClick={()=>inspect(strVal)}>JSON</button>
                      <button onClick={()=>{useStudio.setState({compare:strVal});studio('compare',value.kind==='string'?value.value:'')}}>Diff</button>
                      <span className="text-[11.5px] text-muted-foreground">{strVal.length}  {uiText('RedisBrowser.Characters')} {new Blob([strVal]).size}  {uiText('RedisBrowser.Bytes')}</span>
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Save size={13} />}
                        onClick={async () => {
                          const t = Number(ttlInput)
                          if(value.kind!=='string'||detail.truncated)return
                          if(!await confirm({title:'确认修改 '+detail.key+'？',message:'TTL '+t+' s',details:[value.value.slice(0,300),'→ '+strVal.slice(0,300)]}))return
                          const ok = await act(() => api.redis.setString(connectionId, detail.key, strVal, t > 0 ? t : undefined,value.value), uiText('RedisBrowser.Saved'))
                          if (ok) void scanKeys(true)
                        }}
                      >
                        {uiText('RedisBrowser.SaveValue')}</Button>
                    </div>
                  </div>
                )}

                {value.kind === 'hash' && (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <Input mono className="h-7 flex-1 text-[12px]" placeholder="field" value={addField.field} onChange={(e) => setAddField((f) => ({ ...f, field: e.target.value }))} />
                      <Input mono className="h-7 flex-[2] text-[12px]" placeholder="value" value={addField.value} onChange={(e) => setAddField((f) => ({ ...f, value: e.target.value }))} />
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Plus size={12} />}
                        disabled={!addField.field}
                        onClick={async () => {
                          const ok = await act(() => api.redis.hashSet(connectionId, detail.key, addField.field, addField.value), uiText('RedisBrowser.FieldSaved'))
                          if (ok) setAddField({ field: '', value: '' })
                        }}
                      >
                        {uiText('RedisBrowser.AddOrUpdateField')}</Button>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-border bg-card">
                      <table className="w-full text-[12.5px]">
                        <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">field</th><th className="px-2.5 py-1.5 text-left font-medium">value</th><th className="w-[70px] px-2 py-1.5"></th></tr></thead>
                        <tbody>
                          {value.entries.map((e, i) => (
                            <tr key={e.field} className="border-t border-border hover:bg-muted/40">
                              <td className="px-2.5 py-1.5 font-mono text-[12px]">{e.field}</td>
                              <td className="px-2.5 py-1.5 font-mono text-[12px]">
                                {editIdx === i ? (
                                  <div className="flex gap-1">
                                    <Input autoFocus mono className="h-6 flex-1 text-[12px]" value={editVal} onChange={(ev) => setEditVal(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && void act(() => api.redis.hashSet(connectionId, detail.key, e.field, editVal), uiText('RedisBrowser.Updated')).then(() => setEditIdx(null))} />
                                    <Button size="xs" variant="primary" onClick={() => void act(() => api.redis.hashSet(connectionId, detail.key, e.field, editVal), uiText('RedisBrowser.Updated')).then(() => setEditIdx(null))}>{uiText('Common.Save')}</Button>
                                  </div>
                                ) : (
                                  <span className="selectable break-all" onDoubleClick={() => { setEditIdx(i); setEditVal(e.value) }} title={uiText('RedisBrowser.DoubleClickToEdit')}>{e.value}</span>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => { setEditIdx(i); setEditVal(e.value) }}><Pencil size={12} /></IconButton>
                                <IconButton size="sm" title={uiText('RedisBrowser.DeleteField')} onClick={() => void act(() => api.redis.hashDel(connectionId, detail.key, e.field), uiText('RedisBrowser.FieldDeleted'))}><Trash2 size={12} /></IconButton>
                              </td>
                            </tr>
                          ))}
                          {value.entries.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-[12px] text-muted-foreground">{uiText('RedisBrowser.EmptyHash')}</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {value.kind === 'list' && (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <Input mono className="h-7 flex-1 text-[12px]" placeholder={uiText('RedisBrowser.NewValue')} value={addItem} onChange={(e) => setAddItem(e.target.value)} />
                      <Button variant="primary" size="sm" icon={<Plus size={12} />} disabled={!addItem} onClick={() => void act(() => api.redis.listPush(connectionId, detail.key, addItem, 'right'), uiText('RedisBrowser.Appended')).then((ok) => ok && setAddItem(''))}>{uiText('RedisBrowser.RpushTail')}</Button>
                      <Button variant="outline" size="sm" icon={<Plus size={12} />} disabled={!addItem} onClick={() => void act(() => api.redis.listPush(connectionId, detail.key, addItem, 'left'), uiText('RedisBrowser.Prepended')).then((ok) => ok && setAddItem(''))}>{uiText('RedisBrowser.LpushHead')}</Button>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-border bg-card">
                      <table className="w-full text-[12.5px]">
                        <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="w-[50px] px-2.5 py-1.5 text-left font-medium">{uiText('Common.Index')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Value')}</th><th className="w-[70px] px-2 py-1.5"></th></tr></thead>
                        <tbody>
                          {value.items.map((it, i) => (
                            <tr key={i} className="border-t border-border hover:bg-muted/40">
                              <td className="px-2.5 py-1.5 text-muted-foreground">{i}</td>
                              <td className="selectable px-2.5 py-1.5 font-mono text-[12px] break-all">
                                {editIdx === i ? (
                                  <div className="flex gap-1">
                                    <Input autoFocus mono className="h-6 flex-1 text-[12px]" value={editVal} onChange={(ev) => setEditVal(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && void act(() => api.redis.listSet(connectionId, detail.key, i, editVal), uiText('RedisBrowser.Updated')).then(() => setEditIdx(null))} />
                                    <Button size="xs" variant="primary" onClick={() => void act(() => api.redis.listSet(connectionId, detail.key, i, editVal), uiText('RedisBrowser.Updated')).then(() => setEditIdx(null))}>{uiText('Common.Save')}</Button>
                                  </div>
                                ) : (
                                  <span onDoubleClick={() => { setEditIdx(i); setEditVal(it) }} title={uiText('RedisBrowser.DoubleClickToEdit')}>{it}</span>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => { setEditIdx(i); setEditVal(it) }}><Pencil size={12} /></IconButton>
                                <IconButton size="sm" title={uiText('RedisBrowser.DeleteItem')} onClick={() => void act(() => api.redis.listRemove(connectionId, detail.key, i), uiText('RedisBrowser.ItemDeleted'))}><Trash2 size={12} /></IconButton>
                              </td>
                            </tr>
                          ))}
                          {value.items.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-[12px] text-muted-foreground">{uiText('RedisBrowser.EmptyList')}</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {value.kind === 'set' && (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <Input mono className="h-7 flex-1 text-[12px]" placeholder={uiText('RedisBrowser.NewMember')} value={addItem} onChange={(e) => setAddItem(e.target.value)} />
                      <Button variant="primary" size="sm" icon={<Plus size={12} />} disabled={!addItem} onClick={() => void act(() => api.redis.setAdd(connectionId, detail.key, addItem), uiText('RedisBrowser.MemberAdded')).then((ok) => ok && setAddItem(''))}>{uiText('RedisBrowser.Sadd')}</Button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {value.members.map((m) => (
                        <span key={m} className="group inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-card px-2 py-1 font-mono text-[12px]">
                          <span className="truncate">{m}</span>
                          <button className="text-muted-foreground hover:text-destructive" onClick={() => void act(() => api.redis.setRemove(connectionId, detail.key, m), uiText('RedisBrowser.MemberRemoved'))}><Trash2 size={11} /></button>
                        </span>
                      ))}
                      {value.members.length === 0 && <div className="py-4 text-[12px] text-muted-foreground">{uiText('RedisBrowser.EmptySet')}</div>}
                    </div>
                  </div>
                )}

                {value.kind === 'zset' && (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <Input mono className="h-7 flex-1 text-[12px]" placeholder="member" value={addItem} onChange={(e) => setAddItem(e.target.value)} />
                      <Input mono className="h-7 w-[110px] text-[12px]" placeholder="score" value={addScore} onChange={(e) => setAddScore(e.target.value)} />
                      <Button variant="primary" size="sm" icon={<Plus size={12} />} disabled={!addItem} onClick={() => void act(() => api.redis.zsetAdd(connectionId, detail.key, addItem, Number(addScore) || 0), uiText('RedisBrowser.MemberSaved')).then((ok) => ok && setAddItem(''))}>{uiText('RedisBrowser.Zadd')}</Button>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-border bg-card">
                      <table className="w-full text-[12.5px]">
                        <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="w-[120px] px-2.5 py-1.5 text-left font-medium">score</th><th className="px-2.5 py-1.5 text-left font-medium">member</th><th className="w-[60px] px-2 py-1.5"></th></tr></thead>
                        <tbody>
                          {value.members.map((m) => (
                            <tr key={m.member} className="border-t border-border hover:bg-muted/40">
                              <td className="px-2.5 py-1.5 font-mono text-[12px] text-amber-600">{m.score}</td>
                              <td className="selectable px-2.5 py-1.5 font-mono text-[12px] break-all">{m.member}</td>
                              <td className="px-2 py-1.5 text-right">
                                <IconButton size="sm" title={uiText('RedisBrowser.DeleteMember')} onClick={() => void act(() => api.redis.zsetRemove(connectionId, detail.key, m.member), uiText('RedisBrowser.MemberRemoved'))}><Trash2 size={12} /></IconButton>
                              </td>
                            </tr>
                          ))}
                          {value.members.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-[12px] text-muted-foreground">{uiText('RedisBrowser.EmptySortedSet')}</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {value.kind === 'stream' && (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <Input mono className="h-7 flex-1 text-[12px]" placeholder={uiText('RedisBrowser.OneKeyValuePairPerLine')} value={addStream} onChange={(e) => setAddStream(e.target.value)} />
                      <Button
                        variant="primary"
                        size="sm"
                        icon={<Plus size={12} />}
                        disabled={!addStream.trim()}
                        onClick={async () => {
                          const fields: Record<string, string> = {}
                          for (const line of addStream.split('\n')) {
                            const idx = line.indexOf('=')
                            if (idx > 0) fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
                          }
                          if (Object.keys(fields).length === 0) return toast('warning', uiText('RedisBrowser.UseKeyValueFormat'))
                          const ok = await act(() => api.redis.streamAdd(connectionId, detail.key, fields), uiText('RedisBrowser.EntryAdded'))
                          if (ok) setAddStream('')
                        }}
                      >
                        {uiText('RedisBrowser.Xadd')}</Button>
                    </div>
                    <div className="space-y-1.5">
                      {value.entries.map((en) => (
                        <div key={en.id} className="flex items-start gap-2 rounded-lg border border-border bg-card p-2 text-[12px]">
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{en.id}</span>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            {en.fields.map(([k, v], i) => (
                              <div key={i} className="font-mono text-[12px] break-all"><span className="text-primary">{k}</span> = {v}</div>
                            ))}
                          </div>
                          <IconButton size="sm" title={uiText('RedisBrowser.DeleteEntry')} onClick={() => void act(() => api.redis.streamDel(connectionId, detail.key, en.id), uiText('RedisBrowser.EntryDeleted'))}><Trash2 size={12} /></IconButton>
                        </div>
                      ))}
                      {value.entries.length === 0 && <div className="py-4 text-center text-[12px] text-muted-foreground">{uiText('RedisBrowser.EmptyStream')}</div>}
                    </div>
                  </div>
                )}

                {value.kind === 'none' && <div className="text-[12.5px] text-muted-foreground">{uiText('RedisBrowser.UseTheCommandConsoleForThis')}</div>}
              </div>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-panel px-3 text-[11px] text-muted-foreground">
        <span>{uiText('RedisBrowser.UpToEntriesPerPageLarge')}</span>
        <button className="ml-auto flex items-center gap-1 hover:text-foreground" onClick={() => void refreshAll(true)}>
          <RefreshCw size={11} />  {uiText('RedisBrowser.Refresh')}</button>
      </div>

      {/* 新建 Key */}
      <Modal
        open={!!newKeyModal}
        onClose={() => setNewKeyModal(null)}
        title={uiText('RedisBrowser.NewKey')}
        width={480}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setNewKeyModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void doCreateKey()}>{uiText('Common.Create')}</Button>
          </>
        }
      >
        {newKeyModal && (
          <div className="space-y-3">
            <Field label={uiText('Common.Key')} required>
              <Input autoFocus mono value={newKeyModal.key} onChange={(e) => setNewKeyModal({ ...newKeyModal, key: e.target.value })} placeholder={uiText('RedisBrowser.EGUserSession')} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('Common.Type')}>
                <Select value={newKeyModal.type} onChange={(e) => setNewKeyModal({ ...newKeyModal, type: e.target.value, value: '' })}>
                  {['string', 'hash', 'list', 'set', 'zset', 'stream'].map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </Select>
              </Field>
              <Field label={uiText('RedisBrowser.TtlSPersist')}>
                <Input mono value={newKeyModal.ttl} onChange={(e) => setNewKeyModal({ ...newKeyModal, ttl: e.target.value })} />
              </Field>
            </div>
            <Field
              label={uiText('RedisBrowser.InitialValue')}
              hint={
                newKeyModal.type === 'hash'
                  ? uiText('RedisBrowser.OneEntryPerLine')
                  : newKeyModal.type === 'list' || newKeyModal.type === 'set'
                    ? uiText('RedisBrowser.OneItemPerLine')
                    : newKeyModal.type === 'zset'
                      ? uiText('RedisBrowser.OneMemberAndScorePerLine')
                      : newKeyModal.type === 'stream'
                        ? uiText('RedisBrowser.AddEntriesAfterCreatingTheEmpty')
                        : uiText('RedisBrowser.StringValue')
              }
            >
              <Textarea data-font-text="redis" data-font-scope="redis" rows={4} className="field-mono text-[12px]" value={newKeyModal.value} disabled={newKeyModal.type === 'stream'} onChange={(e) => setNewKeyModal({ ...newKeyModal, value: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>

      {/* 重命名 */}
      <Modal
        open={!!renameModal}
        onClose={() => setRenameModal(null)}
        title={uiText('RedisBrowser.RenameKey')}
        width={420}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setRenameModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                const newKey = renameModal?.value.trim()
                if (!newKey || !selKey) return
                if (newKey === selKey) return setRenameModal(null)
                const ok = await act(() => api.redis.renameKey(connectionId, selKey, newKey), uiText('RedisBrowser.Renamed'), true)
                if (ok) {
                  setRenameModal(null)
                  setSelKey(newKey)
                  void loadDetail(newKey)
                }
              }}
            >
              {uiText('Common.Rename')}</Button>
          </>
        }
      >
        <Field label={uiText('RedisBrowser.NewKeyName')} hint={uiText('RedisBrowser.RenameWillOverwriteAnExistingDestination')}>
          <Input autoFocus mono value={renameModal?.value ?? ''} onChange={(e) => setRenameModal({ value: e.target.value })} />
        </Field>
      </Modal>
      <RedisAnalysisModal open={analysisOpen} connectionId={connectionId} onClose={() => setAnalysisOpen(false)} />
    </div>
  )
}