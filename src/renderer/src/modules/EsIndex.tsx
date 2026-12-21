import { useCallback, useEffect, useState } from 'react'
import { Bot, ChevronLeft, ChevronRight, Database, FileJson, Pencil, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react'
import type { EsIndexDetail, EsSearchHit, EsSearchResult, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Modal, Select, Spinner, Textarea } from '../components/ui'
import { useWorkspaceContext } from '../store/contextStore'
import { askAiAboutTabContext } from '../lib/aiActions'
import { EsAdminModal } from '../components/EsExtras'

const HEALTH_COLOR: Record<string, 'green' | 'amber' | 'red' | 'gray'> = { green: 'green', yellow: 'amber', red: 'red' }

type InnerTab = 'search' | 'mappings' | 'settings' | 'stats'

export function EsIndex({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connectionId = tab.params.connectionId ?? ''
  const index = tab.params.index ?? ''
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const conn = connections.find((c) => c.id === connectionId)

  const [innerTab, setInnerTab] = useState<InnerTab>((tab.params.path as InnerTab) || 'search')
  const [detail, setDetail] = useState<EsIndexDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailErr, setDetailErr] = useState<string | null>(null)

  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [result, setResult] = useState<EsSearchResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState<string | null>(null)

  const [docModal, setDocModal] = useState<{ mode: 'view' | 'edit' | 'create'; id?: string; text: string; original?: string; saving?: boolean } | null>(null)
  const [adminOpen, setAdminOpen] = useState(false)

  // 发布 ES 索引页快照：Mapping + 当前搜索/结果/错误 + 当前查看的文档
  useEffect(() => {
    if (!connectionId || !index) return
    useWorkspaceContext.getState().publish({
      kind: 'es-index',
      tabId: tab.id,
      connectionId,
      connectionName: conn?.name,
      index,
      innerTab,
      detail,
      detailErr,
      q,
      page,
      pageSize,
      result,
      searchErr,
      openDoc: docModal && docModal.mode !== 'create' && docModal.id ? { id: docModal.id, source: docModal.text } : null
    })
  }, [tab.id, connectionId, conn?.name, index, innerTab, detail, detailErr, q, page, pageSize, result, searchErr, docModal])

  const loadDetail = useCallback(async (): Promise<void> => {
    if (!connectionId || !index) return
    setDetailLoading(true)
    setDetailErr(null)
    try {
      setDetail(await api.es.indexDetail(connectionId, index))
    } catch (e) {
      setDetailErr(errMsg(e))
    } finally {
      setDetailLoading(false)
    }
  }, [connectionId, index])

  const runSearch = useCallback(
    async (p: number, size: number, keyword: string): Promise<void> => {
      if (!connectionId || !index) return
      setSearching(true)
      setSearchErr(null)
      try {
        const kw = keyword.trim()
        let dsl: Record<string, unknown>
        try {
          dsl = kw
            ? kw.startsWith('{')
              ? (JSON.parse(kw) as Record<string, unknown>)
              : { query: { query_string: { query: kw, default_field: '*' } } }
            : { query: { match_all: {} } }
        } catch (e) {
          setSearchErr('查询 DSL JSON 解析失败：' + errMsg(e))
          return
        }
        const res = await api.es.searchDocs(connectionId, index, dsl, p, size)
        setResult(res)
      } catch (e) {
        setSearchErr(errMsg(e))
      } finally {
        setSearching(false)
      }
    },
    [connectionId, index]
  )

  useEffect(() => {
    void loadDetail()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, index])

  useEffect(() => {
    void runSearch(1, pageSize, '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, index])

  const doSearch = (p = 1): void => {
    setPage(p)
    void runSearch(p, pageSize, q)
  }

  const openDoc = (hit: EsSearchHit): void => {
    setDocModal({ mode: 'view', id: hit._id, text: JSON.stringify(hit._source ?? {}, null, 2), original: JSON.stringify(hit._source ?? {}, null, 2) })
  }

  const saveDoc = async (): Promise<void> => {
    if (!docModal) return
    let parsed: unknown
    try {
      parsed = JSON.parse(docModal.text)
    } catch (e) {
      return toast('error', 'JSON 格式错误：' + errMsg(e))
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return toast('error', '文档必须是 JSON 对象')
    setDocModal({ ...docModal, saving: true })
    try {
      if (docModal.mode === 'create') {
        await api.es.indexDoc(connectionId, index, parsed as Record<string, unknown>)
        toast('success', '文档已创建')
      } else if (docModal.mode === 'edit' && docModal.id) {
        await api.es.indexDoc(connectionId, index, parsed as Record<string, unknown>, docModal.id)
        toast('success', '文档已更新')
      }
      setDocModal(null)
      void loadDetail()
      void runSearch(page, pageSize, q)
    } catch (e) {
      toast('error', errMsg(e))
      setDocModal({ ...docModal, saving: false })
    }
  }

  const deleteDoc = async (id: string): Promise<void> => {
    const ok = await confirm({ title: '删除文档', message: `确定删除索引 ${index} 中的文档「${id}」吗？`, tone: 'danger', confirmLabel: '删除', requireCheck: '我确认要删除该文档' })
    if (!ok) return
    try {
      await api.es.deleteDoc(connectionId, index, id)
      toast('success', '文档已删除')
      setDocModal(null)
      void loadDetail()
      void runSearch(page, pageSize, q)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  if (!conn || !index) {
    return <Empty title="缺少索引或连接信息" desc="请从左侧 Elasticsearch 面板重新打开此索引。" />
  }

  const totalPages = result ? Math.max(1, Math.ceil((result.total ?? 0) / pageSize)) : 1
  const stats = detail?.stats || {}
  const settings = (detail?.settings ?? {}) as Record<string, unknown>
  const indexSettings = ((settings[index] as Record<string, unknown>)?.settings ?? settings) as Record<string, unknown>
  const mappings = (detail?.mappings ?? {}) as Record<string, unknown>
  const props = ((mappings.mappings as Record<string, unknown>)?.properties ?? mappings.properties ?? {}) as Record<string, { type?: string; [k: string]: unknown }>

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 头部 */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Database size={14} className="text-teal-600" />
        <span className="font-mono text-[13.5px] font-semibold">{index}</span>
        <Badge color="gray">{conn.name}</Badge>
        {detail && <span className="text-[11.5px] text-muted-foreground">字段 {Object.keys(props).length} 个</span>}
        <div className="ml-auto flex items-center gap-1">
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'search' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('search')}>文档搜索</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'mappings' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('mappings')}>Mappings</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'settings' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('settings')}>Settings</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'stats' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('stats')}>Stats</button>
          <div className="mx-1 h-5 w-px bg-border" />
          <Button
            variant="ghost"
            size="sm"
            icon={<Bot size={12} />}
            onClick={() => void askAiAboutTabContext(tab, '请解释当前 Elasticsearch 索引的 Mapping、当前搜索条件以及结果/聚合的含义，并指出查询或建模方面的风险与优化建议。')}
            title="把 Mapping、搜索条件、结果与当前文档加入上下文并让 AI 解释"
          >
            AI 解释
          </Button>
          <Button variant="ghost" size="sm" icon={<Database size={12} />} onClick={() => setAdminOpen(true)} title="索引模板 / 别名 / 快照 / Reindex">
            索引管理
          </Button>
          <IconButton size="sm" title="刷新索引信息与统计" onClick={() => { void loadDetail(); if (innerTab === 'search') void runSearch(page, pageSize, q) }}>
            <RefreshCw size={13} className={cn((detailLoading || searching) && 'animate-spin-slow')} />
          </IconButton>
        </div>
      </div>

      {detailErr && <div className="shrink-0 border-b border-destructive/30 bg-destructive/8 px-3 py-1.5 text-[12px] text-destructive">{detailErr}</div>}

      {innerTab === 'search' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            <div className="relative min-w-0 flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                className="field-sm w-full pl-7 text-[12.5px]"
                placeholder="Lucene 查询，如 status:200 AND level:error；留空 = match_all；也支持直接粘贴 JSON 查询 DSL"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && doSearch(1)}
              />
            </div>
            <Button variant="primary" size="sm" icon={<Search size={12} />} loading={searching} onClick={() => doSearch(1)}>搜索</Button>
            <Button variant="outline" size="sm" icon={<Plus size={12} />} onClick={() => setDocModal({ mode: 'create', text: '{\n  \n}' })}>新增文档</Button>
          </div>

          {searchErr && <div className="px-3 py-2 text-[12px] text-destructive break-all">{searchErr}</div>}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {searching && !result ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner /> 搜索中…</div>
            ) : result ? (
              <>
                <div className="mb-2 flex items-center gap-3 text-[11.5px] text-muted-foreground">
                  <span>共 <b className="text-foreground">{result.total?.toLocaleString() ?? '?'}</b> {result.totalRelation || 'hits'}</span>
                  <span>耗时 {result.took} ms</span>
                  {result.timedOut && <Badge color="amber">timed_out</Badge>}
                  <span className="ml-auto">第 {page} / {totalPages} 页</span>
                </div>
                <div className="space-y-2">
                  {result.hits.map((h) => (
                    <div key={`${h._index}_${h._id}`} className="group rounded-lg border border-border bg-card hover:border-primary/40">
                      <div className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-[11.5px]">
                        <span className="font-mono text-muted-foreground">_id</span>
                        <span className="min-w-0 flex-1 truncate font-mono font-semibold text-[12px]">{h._id}</span>
                        <span className="font-mono text-muted-foreground">score {h._score === null ? '-' : h._score.toFixed(3)}</span>
                        <IconButton size="sm" title="查看 / 编辑文档" onClick={() => openDoc(h)}><Pencil size={12} /></IconButton>
                        <IconButton size="sm" title="删除文档" onClick={() => void deleteDoc(h._id)}><Trash2 size={12} className="text-destructive" /></IconButton>
                      </div>
                      <pre className="selectable max-h-[170px] cursor-pointer overflow-auto whitespace-pre-wrap break-all px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-foreground/85" onClick={() => openDoc(h)}>
                        {JSON.stringify(h._source, null, 2)}
                      </pre>
                    </div>
                  ))}
                  {result.hits.length === 0 && <div className="py-10 text-center text-[12.5px] text-muted-foreground">没有命中的文档</div>}
                </div>
                {result.aggregations && Object.keys(result.aggregations).length > 0 && (
                  <div className="mt-3 rounded-lg border border-border bg-card p-2.5">
                    <div className="mb-1 text-[12px] font-semibold">聚合结果</div>
                    <pre className="selectable max-h-[260px] overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px]">{JSON.stringify(result.aggregations, null, 2)}</pre>
                  </div>
                )}
              </>
            ) : null}
          </div>

          <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-panel px-3 text-[12px]">
            <span className="text-muted-foreground">每页</span>
            <Select className="h-6 w-[70px] py-0 text-[11.5px]" value={String(pageSize)} onChange={(e) => { const s = Number(e.target.value); setPageSize(s); doSearch(1) }}>
              {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
            <div className="ml-auto flex items-center gap-1">
              <Button variant="outline" size="xs" icon={<ChevronLeft size={12} />} disabled={page <= 1 || searching} onClick={() => doSearch(page - 1)}>上一页</Button>
              <span className="px-1 text-muted-foreground">{page} / {totalPages}</span>
              <Button variant="outline" size="xs" disabled={page >= totalPages || searching} onClick={() => doSearch(page + 1)}>下一页 <ChevronRight size={12} /></Button>
            </div>
          </div>
        </div>
      )}

      {innerTab !== 'search' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {detailLoading && !detail ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner /> 读取索引信息…</div>
          ) : innerTab === 'mappings' ? (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-3 py-1.5 text-left font-medium">字段</th><th className="px-3 py-1.5 text-left font-medium">类型</th><th className="px-3 py-1.5 text-left font-medium">属性</th></tr></thead>
                  <tbody>
                    {Object.entries(props).map(([name, meta]) => (
                      <tr key={name} className="border-t border-border">
                        <td className="px-3 py-1.5 font-mono">{name}</td>
                        <td className="px-3 py-1.5"><Badge color="blue">{meta.type || (meta.properties ? 'object' : '?')}</Badge></td>
                        <td className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground break-all">{JSON.stringify(Object.fromEntries(Object.entries(meta).filter(([k]) => k !== 'type')))}</td>
                      </tr>
                    ))}
                    {Object.keys(props).length === 0 && <tr><td colSpan={3} className="py-6 text-center text-muted-foreground">该索引暂无 mapping 字段（动态映射）</td></tr>}
                  </tbody>
                </table>
              </div>
              <div>
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold"><FileJson size={13} /> 完整 Mappings JSON</div>
                <pre className="selectable max-h-[360px] overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(detail?.mappings ?? {}, null, 2)}</pre>
              </div>
            </div>
          ) : innerTab === 'settings' ? (
            <pre className="selectable max-h-full overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(indexSettings ?? {}, null, 2)}</pre>
          ) : (
            <div className="space-y-3">
              {Object.keys(stats).length === 0 && <div className="text-[12.5px] text-muted-foreground">暂无统计信息（请点击右上角刷新，部分版本/权限可能不返回 stats）</div>}
              {Object.entries(stats).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-border bg-card">
                  <div className="border-b border-border px-3 py-1.5 text-[12px] font-semibold">{k}</div>
                  <pre className="selectable max-h-[300px] overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[11.5px]">{JSON.stringify(v, null, 2)}</pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 文档弹窗 */}
      <EsAdminModal open={adminOpen} connectionId={connectionId} defaultIndex={index} onClose={() => setAdminOpen(false)} onDone={() => { void loadDetail(); void runSearch(page, pageSize, q) }} />

      <Modal
        open={!!docModal}
        onClose={() => setDocModal(null)}
        title={
          docModal?.mode === 'create' ? `新增文档 · ${index}` : docModal?.mode === 'edit' ? `编辑文档 · ${docModal.id}` : `文档 · ${docModal?.id ?? ''}`
        }
        width="min(860px, 90vw)"
        footer={
          docModal?.mode === 'view' ? (
            <>
              {docModal.id && <Button variant="danger" size="md" icon={<Trash2 size={13} />} onClick={() => docModal.id && void deleteDoc(docModal.id)}>删除文档</Button>}
              <Button variant="ghost" size="md" onClick={() => setDocModal(null)}>关闭</Button>
              <Button variant="primary" size="md" icon={<Pencil size={13} />} onClick={() => setDocModal({ ...docModal, mode: 'edit' })}>编辑</Button>
            </>
          ) : docModal ? (
            <>
              {docModal.mode === 'edit' && docModal.id && <Button variant="danger" size="md" icon={<Trash2 size={13} />} onClick={() => docModal.id && void deleteDoc(docModal.id)}>删除</Button>}
              <Button variant="ghost" size="md" onClick={() => setDocModal(null)}>取消</Button>
              <Button variant="primary" size="md" icon={<Save size={13} />} loading={docModal.saving} onClick={() => void saveDoc()}>保存到 Elasticsearch</Button>
            </>
          ) : null
        }
      >
        {docModal && (
          <div className="space-y-2">
            {docModal.mode !== 'view' && <div className="text-[11.5px] text-muted-foreground">以 JSON 对象编辑 _source；保存将覆盖整个文档（PUT /_doc/:id），新增文档由 ES 自动生成 _id。</div>}
            {docModal.mode === 'view' ? (
              <pre className="selectable max-h-[60vh] overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{docModal.text}</pre>
            ) : (
              <Textarea autoFocus className="field-mono h-[52vh] text-[12px] leading-relaxed" spellCheck={false} value={docModal.text} onChange={(e) => setDocModal({ ...docModal, text: e.target.value })} />
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}