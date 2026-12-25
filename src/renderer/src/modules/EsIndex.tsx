import { AiAction } from '../components/AiAction'
import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Database, FileJson, Pencil, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react'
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
          setSearchErr(uiText('EsIndex.InvalidDslJson') + errMsg(e))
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
      return toast('error', uiText('Common.InvalidJson') + errMsg(e))
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return toast('error', uiText('EsIndex.ExpectedAJsonObject'))
    setDocModal({ ...docModal, saving: true })
    try {
      if (docModal.mode === 'create') {
        await api.es.indexDoc(connectionId, index, parsed as Record<string, unknown>)
        toast('success', uiText('EsIndex.DocumentCreated'))
      } else if (docModal.mode === 'edit' && docModal.id) {
        await api.es.indexDoc(connectionId, index, parsed as Record<string, unknown>, docModal.id)
        toast('success', uiText('EsIndex.DocumentUpdated'))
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
    const ok = await confirm({ title: uiText('EsIndex.DeleteDocument'), message: uiText('EsIndex.DeleteDocumentFromIndex', index, id), tone: 'danger', confirmLabel: uiText('Common.Delete'), requireCheck: uiText('EsIndex.IConfirmDeletionOfThisDocument') })
    if (!ok) return
    try {
      await api.es.deleteDoc(connectionId, index, id)
      toast('success', uiText('EsIndex.DocumentDeleted'))
      setDocModal(null)
      void loadDetail()
      void runSearch(page, pageSize, q)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  if (!conn || !index) {
    return <Empty title={uiText('EsIndex.MissingIndexOrConnection')} desc={uiText('EsIndex.ReopenTheIndexFromTheElasticsearch')} />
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
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Database size={14} className="text-teal-600" />
        <span className="font-mono text-[13.5px] font-semibold">{index}</span>
        <Badge color="gray">{conn.name}</Badge>
        {detail && <span className="text-[11.5px] text-muted-foreground">{uiText('EsIndex.Fields')} {Object.keys(props).length}  {uiText('Common.Items')}</span>}
        <div className="ml-auto flex items-center gap-1">
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'search' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('search')}>{uiText('EsIndex.SearchDocuments')}</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'mappings' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('mappings')}>Mappings</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'settings' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('settings')}>Settings</button>
          <button className={cn('h-6 rounded px-2 text-[12px]', innerTab === 'stats' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')} onClick={() => setInnerTab('stats')}>Stats</button>
          <div className="mx-1 h-5 w-px bg-border" />
          <AiAction
            variant="ghost"
            size="sm"
            onClick={() => void askAiAboutTabContext(tab, uiText('EsIndex.ExplainTheMappingSearchConditionsResults'))}
            title={uiText('EsIndex.ShareMappingsQueryResultsAndCurrent')}
          >
            {uiText('Common.Explain')}</AiAction>
          <Button variant="ghost" size="sm" icon={<Database size={12} />} onClick={() => setAdminOpen(true)} title={uiText('EsIndex.TemplatesAliasesSnapshotsAndReindexing')}>
            {uiText('EsIndex.ManageIndex')}</Button>
          <IconButton size="sm" title={uiText('EsIndex.RefreshIndexDetails')} onClick={() => { void loadDetail(); if (innerTab === 'search') void runSearch(page, pageSize, q) }}>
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
                placeholder={uiText('EsIndex.LuceneOrJsonQueryLeaveBlank')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && doSearch(1)}
              />
            </div>
            <Button variant="primary" size="sm" icon={<Search size={12} />} loading={searching} onClick={() => doSearch(1)}>{uiText('EsIndex.Search')}</Button>
            <Button variant="outline" size="sm" icon={<Plus size={12} />} onClick={() => setDocModal({ mode: 'create', text: '{\n  \n}' })}>{uiText('EsIndex.AddDocument')}</Button>
          </div>

          {searchErr && <div className="px-3 py-2 text-[12px] text-destructive break-all">{searchErr}</div>}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {searching && !result ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('EsIndex.Searching')}</div>
            ) : result ? (
              <>
                <div className="mb-2 flex items-center gap-3 text-[11.5px] text-muted-foreground">
                  <span>{uiText('Common.Total')} <b className="text-foreground">{result.total?.toLocaleString() ?? '?'}</b> {result.totalRelation || 'hits'}</span>
                  <span>{uiText('Common.Duration')} {result.took} ms</span>
                  {result.timedOut && <Badge color="amber">timed_out</Badge>}
                  <span className="ml-auto">{uiText('Common.Page')} {page} / {totalPages}  {uiText('Common.Pages')}</span>
                </div>
                <div className="space-y-2">
                  {result.hits.map((h) => (
                    <div key={`${h._index}_${h._id}`} className="group rounded-lg border border-border bg-card hover:border-primary/40">
                      <div className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-[11.5px]">
                        <span className="font-mono text-muted-foreground">_id</span>
                        <span className="min-w-0 flex-1 truncate font-mono font-semibold text-[12px]">{h._id}</span>
                        <span className="font-mono text-muted-foreground">score {h._score === null ? '-' : h._score.toFixed(3)}</span>
                        <IconButton size="sm" title={uiText('EsIndex.ViewEditDocument')} onClick={() => openDoc(h)}><Pencil size={12} /></IconButton>
                        <IconButton size="sm" title={uiText('EsIndex.DeleteDocument')} onClick={() => void deleteDoc(h._id)}><Trash2 size={12} className="text-destructive" /></IconButton>
                      </div>
                      <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-[170px] cursor-pointer overflow-auto whitespace-pre-wrap break-all px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-foreground/85" onClick={() => openDoc(h)}>
                        {JSON.stringify(h._source, null, 2)}
                      </pre>
                    </div>
                  ))}
                  {result.hits.length === 0 && <div className="py-10 text-center text-[12.5px] text-muted-foreground">{uiText('Common.NoMatchingDocuments')}</div>}
                </div>
                {result.aggregations && Object.keys(result.aggregations).length > 0 && (
                  <div className="mt-3 rounded-lg border border-border bg-card p-2.5">
                    <div className="mb-1 text-[12px] font-semibold">{uiText('Common.Aggregations')}</div>
                    <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-[260px] overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px]">{JSON.stringify(result.aggregations, null, 2)}</pre>
                  </div>
                )}
              </>
            ) : null}
          </div>

          <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-panel px-3 text-[12px]">
            <span className="text-muted-foreground">{uiText('Common.PerPage')}</span>
            <Select className="h-6 w-[70px] py-0 text-[11.5px]" value={String(pageSize)} onChange={(e) => { const s = Number(e.target.value); setPageSize(s); doSearch(1) }}>
              {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
            <div className="ml-auto flex items-center gap-1">
              <Button variant="outline" size="xs" icon={<ChevronLeft size={12} />} disabled={page <= 1 || searching} onClick={() => doSearch(page - 1)}>{uiText('Common.Previous')}</Button>
              <span className="px-1 text-muted-foreground">{page} / {totalPages}</span>
              <Button variant="outline" size="xs" disabled={page >= totalPages || searching} onClick={() => doSearch(page + 1)}>{uiText('Common.Next')} <ChevronRight size={12} /></Button>
            </div>
          </div>
        </div>
      )}

      {innerTab !== 'search' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {detailLoading && !detail ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('EsIndex.LoadingIndex')}</div>
          ) : innerTab === 'mappings' ? (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-3 py-1.5 text-left font-medium">{uiText('EsIndex.Fields')}</th><th className="px-3 py-1.5 text-left font-medium">{uiText('Common.Type')}</th><th className="px-3 py-1.5 text-left font-medium">{uiText('EsIndex.Property')}</th></tr></thead>
                  <tbody>
                    {Object.entries(props).map(([name, meta]) => (
                      <tr key={name} className="border-t border-border">
                        <td className="px-3 py-1.5 font-mono">{name}</td>
                        <td className="px-3 py-1.5"><Badge color="blue">{meta.type || (meta.properties ? 'object' : '?')}</Badge></td>
                        <td className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground break-all">{JSON.stringify(Object.fromEntries(Object.entries(meta).filter(([k]) => k !== 'type')))}</td>
                      </tr>
                    ))}
                    {Object.keys(props).length === 0 && <tr><td colSpan={3} className="py-6 text-center text-muted-foreground">{uiText('EsIndex.NoMappedFields')}</td></tr>}
                  </tbody>
                </table>
              </div>
              <div>
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold"><FileJson size={13} />  {uiText('EsIndex.FullMappingsJson')}</div>
                <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-[360px] overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(detail?.mappings ?? {}, null, 2)}</pre>
              </div>
            </div>
          ) : innerTab === 'settings' ? (
            <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-full overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(indexSettings ?? {}, null, 2)}</pre>
          ) : (
            <div className="space-y-3">
              {Object.keys(stats).length === 0 && <div className="text-[12.5px] text-muted-foreground">{uiText('EsIndex.RefreshToLoadStatisticsPermissionsMay')}</div>}
              {Object.entries(stats).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-border bg-card">
                  <div className="border-b border-border px-3 py-1.5 text-[12px] font-semibold">{k}</div>
                  <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-[300px] overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[11.5px]">{JSON.stringify(v, null, 2)}</pre>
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
          docModal?.mode === 'create' ? uiText('EsIndex.AddDocument2', index) : docModal?.mode === 'edit' ? uiText('EsIndex.EditDocument', docModal.id) : uiText('EsIndex.Document', docModal?.id ?? '')
        }
        width="min(860px, 90vw)"
        footer={
          docModal?.mode === 'view' ? (
            <>
              {docModal.id && <Button variant="danger" size="md" icon={<Trash2 size={13} />} onClick={() => docModal.id && void deleteDoc(docModal.id)}>{uiText('EsIndex.DeleteDocument')}</Button>}
              <Button variant="ghost" size="md" onClick={() => setDocModal(null)}>{uiText('Common.Close')}</Button>
              <Button variant="primary" size="md" icon={<Pencil size={13} />} onClick={() => setDocModal({ ...docModal, mode: 'edit' })}>{uiText('Common.Edit')}</Button>
            </>
          ) : docModal ? (
            <>
              {docModal.mode === 'edit' && docModal.id && <Button variant="danger" size="md" icon={<Trash2 size={13} />} onClick={() => docModal.id && void deleteDoc(docModal.id)}>{uiText('Common.Delete')}</Button>}
              <Button variant="ghost" size="md" onClick={() => setDocModal(null)}>{uiText('Common.Cancel')}</Button>
              <Button variant="primary" size="md" icon={<Save size={13} />} loading={docModal.saving} onClick={() => void saveDoc()}>{uiText('EsIndex.SaveToElasticsearch')}</Button>
            </>
          ) : null
        }
      >
        {docModal && (
          <div className="space-y-2">
            {docModal.mode !== 'view' && <div className="text-[11.5px] text-muted-foreground">{uiText('EsIndex.EditSourceAsJsonSavingReplaces')}</div>}
            {docModal.mode === 'view' ? (
              <pre data-font-text="es" data-font-scope="es" tabIndex={0} className="selectable max-h-[60vh] overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{docModal.text}</pre>
            ) : (
              <Textarea data-font-text="es" data-font-scope="es" autoFocus className="field-mono h-[52vh] text-[12px] leading-relaxed" spellCheck={false} value={docModal.text} onChange={(e) => setDocModal({ ...docModal, text: e.target.value })} />
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}