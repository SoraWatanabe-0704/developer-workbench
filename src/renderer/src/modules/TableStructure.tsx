import {indexResources} from '../studio/state'
import { goBack, tr, invalidateStructures } from '../lib/sqlInsight'
import { uiText } from '../lib/i18n'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { ArrowRightLeft, Braces, Columns3, Copy, Database, KeyRound, Link2, Pencil, RefreshCw, Table2, Upload } from 'lucide-react'
import type { TableStructure as TableStructureType, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, copyText, errMsg, fmtDuration } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Spinner, cn } from '../components/ui'
import { AlterTableModal, ErDiagramModal, ImportDataModal, TransferDataModal } from '../components/DbDialogs'

const JavaDtoModal = lazy(() => import('../components/JavaDtoModal').then(m => ({ default: m.JavaDtoModal })))

export function TableStructure({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const { connectionId = '', database, table = '' } = tab.params
  const openTab = useApp((s) => s.openTab)
  const toast = useApp((s) => s.toast)
  const [st, setSt] = useState<TableStructureType | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [took, setTook] = useState(0)
  const [dtoOpen, setDtoOpen] = useState(false)
  const [alterOpen, setAlterOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [erOpen, setErOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)

  const [search,setSearch]=useState('')
  useEffect(()=>{
    if(!st)return
    setSearch('')
    if(tab.params.focusColumn)requestAnimationFrame(()=>document.querySelector('[data-schema-hit="true"]')?.scrollIntoView({block:'center'}))
  },[st,tab.params.nonce])
  useEffect(()=>{
    const handler=(ev:KeyboardEvent)=>{
      if(document.querySelector('[data-split-pane]')&&(!(ev.target instanceof Element)||ev.target.closest('[data-split-pane]')?.getAttribute('data-split-pane')!==tab.id))return
      if(ev.altKey&&ev.key==='ArrowLeft'){ev.preventDefault();goBack()}}
    window.addEventListener('keydown',handler)
    return ()=>window.removeEventListener('keydown',handler)
  },[])
  const load = useCallback(async () => {
    if (!connectionId || !table) return
    setLoading(true)
    setError(null)
    const start = performance.now()
    try {
      const res = await api.db.tableStructure(connectionId, database, table,tab.params.schema)
      indexResources(':',tab,res.columns.map(c=>c.name))
      setSt(res)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setTook(performance.now() - start)
      setLoading(false)
    }
  }, [connectionId, database, table,tab.params.schema])

  useEffect(() => {
    void load()
  }, [load])

  if (loading && !st) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Spinner />  {uiText('Common.LoadingSchema')}</div>
    )
  }
  if (error) {
    return (
      <div className="p-4">
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive break-all">{error}</div>
        <Button className="mt-3" variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={() => {invalidateStructures();void load()}}>{uiText('Common.Retry')}</Button>
      </div>
    )
  }
  if (!st) return <Empty title={uiText('TableStructure.NoSchema')} />

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-border bg-panel px-3">
        <Button size="xs" onClick={goBack} title="Alt + ←">←</Button>
        <Braces size={14} className="text-teal-600" />
        <span className="text-[13px] font-semibold">{database ? database + '.' : ''}{st.schema ? st.schema + '.' : ''}{st.table}</span>
        {st.comment && <span className="text-[11.5px] text-muted-foreground">· {st.comment}</span>}
        <Badge color="gray">{st.columns.length}  {uiText('Common.Columns3')}</Badge>
        {st.indexes.length > 0 && <Badge color="blue">{st.indexes.length}  {uiText('Common.Index')}</Badge>}
        {st.foreignKeys.length > 0 && <Badge color="purple">{st.foreignKeys.length}  {uiText('TableStructure.ForeignKeys')}</Badge>}
        <span className="ml-auto text-[11.5px] text-muted-foreground">{fmtDuration(took)}</span>
        <IconButton size="sm" title={uiText('Common.Refresh')} onClick={() => {invalidateStructures();void load()}}>
          <RefreshCw size={14} />
        </IconButton>
        <Button data-java-dto variant="outline" size="sm" icon={<Braces size={13} />} onClick={() => setDtoOpen(true)} title={uiText('DTO.title')}>Java DTO</Button>
        <Button variant="outline" size="sm" icon={<Pencil size={13} />} onClick={() => setAlterOpen(true)} title={uiText('TableStructure.ManageColumnsAndIndexes')}>
          {uiText('TableStructure.EditSchema')}</Button>
        <Button variant="ghost" size="sm" icon={<Upload size={13} />} onClick={() => setImportOpen(true)} title={uiText('Common.ImportCsvJsonOrSql')}>
          {uiText('TableStructure.ImportData')}</Button>
        <Button variant="ghost" size="sm" icon={<Columns3 size={13} />} onClick={() => setErOpen(true)} title={uiText('TableStructure.ViewDatabaseRelationships')}>
          {uiText('TableStructure.ErDiagram')}</Button>
        <Button variant="ghost" size="sm" icon={<ArrowRightLeft size={13} />} onClick={() => setTransferOpen(true)} title={uiText('Common.TransferRowsToAnotherDatabaseOr')}>
          {uiText('Common.Transfer')}</Button>
        <Button variant="ghost" size="sm" icon={<Table2 size={13} />} onClick={() => openTab({ type: 'table-data', title: table, params: { connectionId, database, schema: tab.params.schema, table }, dedupeKey: `table-data:${connectionId}:${database ?? ''}:${tab.params.schema??''}:${table}` })}>
          {uiText('TableStructure.ViewData')}</Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* 列 */}
        <section>
          <input className="field-sm mb-3 w-full" value={search} onChange={e=>setSearch(e.target.value)} placeholder={tr('搜索字段、类型或注释','Find columns, types or comments')}/>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><Database size={13} />  {uiText('TableStructure.Fields')}{st.columns.length}）</div>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <table className="w-full text-[12.5px]">
              <thead className="bg-panel text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-medium">#</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Column')}</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Nullable')}</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Default')}</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('TableStructure.KeysExtras')}</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">{uiText('TableStructure.Comment')}</th>
                </tr>
              </thead>
              <tbody>
                {st.columns.filter(c=>[c.name,c.comment,c.dataType].join(" ").toLowerCase().includes(search.toLowerCase())).map((c) => (
                  <tr key={c.name} data-schema-hit={tab.params.focusColumn===c.name} className={tab.params.focusColumn===c.name?'bg-primary/15 ring-1 ring-inset ring-primary/50':''}>
                    <td className="px-2.5 py-1.5 text-muted-foreground">{c.ordinal}</td>
                    <td className="px-2.5 py-1.5 font-mono font-medium">
                      {c.primaryKey && <KeyRound size={11} className="mr-1 inline text-amber-500" />}
                      {c.name}
                    </td>
                    <td className="px-2.5 py-1.5 font-mono text-[12px] text-primary">{c.dataType}</td>
                    <td className="px-2.5 py-1.5">{c.nullable ? 'YES' : <span className="font-medium">NO</span>}</td>
                    <td className="max-w-[200px] truncate px-2.5 py-1.5 font-mono text-[12px] text-muted-foreground" title={c.defaultValue ?? ''}>{c.defaultValue ?? '—'}</td>
                    <td className="px-2.5 py-1.5">
                      <div className="flex flex-wrap gap-1">
                        {c.primaryKey && <Badge color="amber">PK</Badge>}
                        {c.autoIncrement && <Badge color="blue">AUTO_INCREMENT</Badge>}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-muted-foreground">{c.comment || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 索引 */}
        <section>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><KeyRound size={13} />  {uiText('TableStructure.Indexes')}{st.indexes.length}）</div>
          {st.indexes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('TableStructure.NoIndexes')}</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[12.5px]">
                <thead className="bg-panel text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.IndexName')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Columns3')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('TableStructure.Unique')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                  </tr>
                </thead>
                <tbody>
                  {st.indexes.map((idx) => (
                    <tr key={idx.name} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2.5 py-1.5 font-mono">{idx.name}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{idx.columns.join(', ')}</td>
                      <td className="px-2.5 py-1.5">{idx.unique ? <Badge color="green">UNIQUE</Badge> : <span className="text-muted-foreground">{uiText('TableStructure.No')}</span>}{idx.primary && <Badge color="amber" className="ml-1">PRIMARY</Badge>}</td>
                      <td className="px-2.5 py-1.5 text-muted-foreground">{idx.type ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 外键 */}
        <section>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><Link2 size={13} />  {uiText('TableStructure.ForeignKeys2')}{st.foreignKeys.length}）</div>
          {st.foreignKeys.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('TableStructure.NoForeignKeys')}</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[12.5px]">
                <thead className="bg-panel text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Name')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Columns3')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('TableStructure.ReferencedTable')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">{uiText('TableStructure.ReferencedColumn')}</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">ON DELETE / UPDATE</th>
                  </tr>
                </thead>
                <tbody>
                  {st.foreignKeys.map((fk) => (
                    <tr key={fk.name} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2.5 py-1.5 font-mono">{fk.name}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.columns.join(', ')}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.refTable}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.refColumns.join(', ')}</td>
                      <td className="px-2.5 py-1.5 text-muted-foreground">{fk.onDelete ?? '—'} / {fk.onUpdate ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* DDL */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12.5px] font-semibold">{uiText('TableStructure.Ddl')}</div>
            {st.ddl && (
              <button className="flex items-center gap-1 text-[11.5px] text-primary hover:underline" onClick={async () => { await copyText(st.ddl ?? ''); toast('success', uiText('TableStructure.DdlCopied')) }}>
                <Copy size={12} />  {uiText('Common.Copy')}</button>
            )}
          </div>
          {st.ddl ? (
            <pre className={cn('selectable overflow-auto rounded-lg border border-border bg-[#0f172a] p-3 font-mono text-[12px] leading-relaxed text-slate-100')}>{st.ddl}</pre>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('TableStructure.OriginalDdlUnavailableForThisDatabase')}</div>
          )}
        </section>
      </div>

      {dtoOpen && <Suspense fallback={<Spinner />}><JavaDtoModal table={st} close={() => setDtoOpen(false)} /></Suspense>}
      <AlterTableModal open={alterOpen} connectionId={connectionId} database={database} schema={tab.params.schema} table={table} structure={st} onClose={() => setAlterOpen(false)} onDone={() => {invalidateStructures();void load()}} />
      <ImportDataModal open={importOpen} connectionId={connectionId} database={database} schema={tab.params.schema} table={table} structure={st} onClose={() => setImportOpen(false)} onDone={() => {invalidateStructures();void load()}} />
      <ErDiagramModal open={erOpen} connectionId={connectionId} database={database} schema={tab.params.schema} onClose={() => setErOpen(false)} />
      <TransferDataModal open={transferOpen} source={{ connectionId, database, schema: tab.params.schema, table }} onClose={() => setTransferOpen(false)} />
    </div>
  )
}