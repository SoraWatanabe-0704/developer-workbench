import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRightLeft,
  Braces,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FileCode2,
  Filter,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type { DbDialect, TableDataFilter, TableDataResult, TableStructure, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cellText, cn, errMsg, fmtDuration } from '../lib/utils'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Spinner } from '../components/ui'
import { DataGrid } from '../components/DataGrid'
import { useWorkspaceContext } from '../store/contextStore'
import { ImportDataModal, TransferDataModal } from '../components/DbDialogs'

const OPS: TableDataFilter['op'][] = ['=', '!=', '>', '>=', '<', '<=', 'LIKE', 'NOT LIKE', 'IS NULL', 'IS NOT NULL', 'IN']

interface EditState {
  mode: 'insert' | 'update'
  original?: Record<string, unknown>
  fields: { name: string; dataType: string; pk: boolean; autoInc: boolean; nullable: boolean; value: string; isNull: boolean; originalNull: boolean; originalText: string }[]
}

export function TableData({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const { connectionId = '', database, schema, table = '' } = tab.params
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const openTab = useApp((s) => s.openTab)
  const conn = connections.find((c) => c.id === connectionId)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [filters, setFilters] = useState<TableDataFilter[]>([])
  const [orderBy, setOrderBy] = useState<{ column: string; direction: 'ASC' | 'DESC' } | null>(null)
  const [result, setResult] = useState<TableDataResult | null>(null)
  const [structure, setStructure] = useState<TableStructure | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showFilter, setShowFilter] = useState(false)
  const [fCol, setFCol] = useState('')
  const [fOp, setFOp] = useState<TableDataFilter['op']>('=')
  const [fVal, setFVal] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [edit, setEdit] = useState<EditState | null>(null)
  const [saving, setSaving] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)

  const load = useCallback(async () => {
    if (!connectionId || !table) return
    setLoading(true)
    setError(null)
    try {
      const res = await api.db.tableData({
        connectionId,
        database,
        schema,
        table,
        page,
        pageSize,
        filters,
        orderBy: orderBy ? [orderBy] : undefined
      })
      setResult(res)
      setSelected(null)
    } catch (e) {
      setError(errMsg(e))
      setResult(null)
    } finally {
      setLoading(false)
    }
  }, [connectionId, database, schema, table, page, pageSize, filters, orderBy])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let alive = true
    if (!connectionId || !table) return
    api.db
      .tableStructure(connectionId, database, table)
      .then((s) => alive && setStructure(s))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [connectionId, database, table])

  const columns = useMemo(() => result?.columns ?? [], [result])
  const columnNames = useMemo(() => columns.map((c) => c.name), [columns])
  const pkColumns = useMemo(() => result?.primaryKeys ?? structure?.columns.filter((c) => c.primaryKey).map((c) => c.name) ?? [], [result, structure])
  const totalPages = result?.total !== null && result?.total !== undefined ? Math.max(1, Math.ceil(result.total / pageSize)) : null
  const selectedRow = selected !== null ? result?.rows[selected] : undefined

  // 发布表数据页快照，供 AI 面板授权筛选/排序/分页/当前页数据/选中行（选项 7）
  useEffect(() => {
    if (!connectionId || !table) return
    useWorkspaceContext.getState().publish({
      kind: 'table-data',
      tabId: tab.id,
      connectionId,
      connectionName: conn?.name,
      dialect: conn?.kind as DbDialect,
      database,
      schema,
      table,
      filters,
      orderBy: orderBy ? [orderBy] : null,
      page,
      pageSize,
      result,
      selectedRowIndex: selected,
      error
    })
  }, [tab.id, connectionId, conn?.name, conn?.kind, database, schema, table, filters, orderBy, page, pageSize, result, selected, error])

  const addFilter = (): void => {
    if (!fCol) return
    const f: TableDataFilter = { column: fCol, op: fOp, value: fVal }
    if (fOp === 'IN') f.value = fVal.split(',').map((s) => s.trim()).filter(Boolean).join(',')
    setFilters((prev) => [...prev, f])
    setFVal('')
    setPage(1)
  }

  const openInsert = (): void => {
    if (!structure) return
    setEdit({
      mode: 'insert',
      fields: structure.columns.map((c) => ({ name: c.name, dataType: c.dataType, pk: c.primaryKey, autoInc: c.autoIncrement, nullable: c.nullable, value: c.defaultValue ?? '', isNull: false, originalNull: true, originalText: '' }))
    })
  }

  const openUpdate = (): void => {
    if (!selectedRow || !structure || pkColumns.length === 0) return
    setEdit({
      mode: 'update',
      original: selectedRow,
      fields: structure.columns.map((c) => {
        const v = selectedRow[c.name]
        const isNull = v === null || v === undefined
        return { name: c.name, dataType: c.dataType, pk: c.primaryKey, autoInc: c.autoIncrement, nullable: c.nullable, value: isNull ? '' : cellText(v), isNull, originalNull: isNull, originalText: isNull ? '' : cellText(v) }
      })
    })
  }

  const saveEdit = async (): Promise<void> => {
    if (!edit) return
    setSaving(true)
    try {
      if (edit.mode === 'insert') {
        const values: Record<string, unknown> = {}
        for (const f of edit.fields) {
          if (f.pk && f.autoInc && f.value === '' && !f.isNull) continue
          if (f.isNull) values[f.name] = null
          else if (f.value !== '') values[f.name] = f.value
        }
        const res = await api.db.insertRow({ connectionId, database, schema, table, pk: {}, values })
        if (!res.ok) throw new Error(res.error || uiText('TableData.InsertFailed'))
        toast('success', uiText('TableData.RowAdded'))
      } else if (edit.original) {
        const values: Record<string, unknown> = {}
        for (const f of edit.fields) {
          if (f.pk) continue
          if (f.isNull !== f.originalNull) values[f.name] = f.isNull ? null : f.value
          else if (!f.isNull && f.value !== f.originalText) values[f.name] = f.value
        }
        if (Object.keys(values).length === 0) {
          toast('info', uiText('TableData.NoChanges'))
          setEdit(null)
          return
        }
        const pk: Record<string, unknown> = {}
        for (const k of pkColumns) pk[k] = edit.original[k]
        const res = await api.db.updateRow({ connectionId, database, schema, table, pk, values })
        if (!res.ok) throw new Error(res.error || uiText('TableData.UpdateFailed'))
        toast('success', uiText('TableData.RowsUpdated', res.affectedRows))
      }
      setEdit(null)
      void load()
    } catch (e) {
      toast('error', uiText('Common.SaveFailed') + errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const deleteSelected = async (): Promise<void> => {
    if (!selectedRow || pkColumns.length === 0) return
    const pk: Record<string, unknown> = {}
    for (const k of pkColumns) pk[k] = selectedRow[k]
    const pkText = Object.entries(pk).map(([k, v]) => `${k}=${cellText(v)}`).join(', ')
    const ok = await confirm({
      title: uiText('TableData.DeleteRow'),
      message: uiText('TableData.PermanentlyDeleteTheRowInWith', table, pkText),
      tone: 'danger',
      confirmLabel: uiText('Common.Delete'),
      requireCheck: conn?.config ? uiText('TableData.IConfirmDeletionOfThisRow') : undefined
    })
    if (!ok) return
    try {
      const res = await api.db.deleteRow({ connectionId, database, schema, table, pk })
      if (!res.ok) throw new Error(res.error || uiText('TableData.DeleteFailed'))
      toast('success', uiText('TableData.RowsDeleted', res.affectedRows))
      void load()
    } catch (e) {
      toast('error', uiText('Common.DeleteFailed') + errMsg(e))
    }
  }

  const qualified = `${database ? database + '.' : ''}${table}`

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 工具栏 */}
      <div className="work-toolbar flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-panel px-2.5">
        <Braces size={14} className="text-teal-600" />
        <span className="text-[13px] font-semibold">{qualified}</span>
        {structure?.comment && <span className="text-[11.5px] text-muted-foreground">· {structure.comment}</span>}
        <Badge color="gray">{conn?.kind}</Badge>
        <div className="mx-1 h-5 w-px bg-border" />
        <IconButton size="sm" title={uiText('Common.Refresh')} onClick={() => void load()}>
          <RefreshCw size={14} />
        </IconButton>
        <Button variant={showFilter ? 'subtle' : 'ghost'} size="sm" icon={<Filter size={13} />} onClick={() => { setShowFilter((v) => !v); if (!fCol && columns[0]) setFCol(columns[0].name) }}>
          {uiText('TableData.Filter')}{filters.length > 0 ? ` (${filters.length})` : ''}
        </Button>
        <Select
          className="h-7 w-[140px] text-[12px]"
          value={orderBy ? `${orderBy.column}:${orderBy.direction}` : ''}
          onChange={(e) => {
            const v = e.target.value
            if (!v) setOrderBy(null)
            else {
              const [column, direction] = v.split(':')
              setOrderBy({ column, direction: direction as 'ASC' | 'DESC' })
            }
            setPage(1)
          }}
        >
          <option value="">{uiText('TableData.Unsorted')}</option>
          {columnNames.map((c) => (
            <optgroup key={c} label={c}>
              <option value={`${c}:ASC`}>{c} ↑ ASC</option>
              <option value={`${c}:DESC`}>{c} ↓ DESC</option>
            </optgroup>
          ))}
        </Select>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" icon={<Plus size={13} />} disabled={!structure} onClick={openInsert}>
            {uiText('TableData.AddRow')}</Button>
          <Button variant="outline" size="sm" icon={<Pencil size={13} />} disabled={!selectedRow || pkColumns.length === 0} onClick={openUpdate} title={pkColumns.length === 0 ? uiText('TableData.CannotSafelyEditWithoutAPrimary') : ''}>
            {uiText('Common.Edit')}</Button>
          <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} disabled={!selectedRow || pkColumns.length === 0} onClick={() => void deleteSelected()} title={pkColumns.length === 0 ? uiText('TableData.CannotSafelyDeleteWithoutAPrimary') : ''}>
            {uiText('Common.Delete')}</Button>
          <Button variant="ghost" size="sm" icon={<Upload size={13} />} disabled={!structure} onClick={() => setImportOpen(true)} title={uiText('Common.ImportCsvJsonOrSql')}>
            {uiText('Common.Import')}</Button>
          <Button variant="ghost" size="sm" icon={<ArrowRightLeft size={13} />} onClick={() => setTransferOpen(true)} title={uiText('Common.TransferRowsToAnotherDatabaseOr')}>
            {uiText('Common.Transfer')}</Button>
          <div className="mx-1 h-5 w-px bg-border" />
          <Button
            variant="ghost"
            size="sm"
            icon={<FileCode2 size={13} />}
            onClick={() => {
              const q = conn?.kind === 'mysql' ? '`' + table + '`' : conn?.kind === 'sqlserver' ? `[${schema ?? 'dbo'}].[${table}]` : '"' + table + '"'
              openTab({ type: 'sql', title: `SQL · ${table}`, params: { connectionId, database, sql: `SELECT * FROM ${q};` } })
            }}
          >
            {uiText('Common.OpenInSqlEditor')}</Button>
        </div>
      </div>

      {/* 筛选区 */}
      {showFilter && (
        <div className="shrink-0 space-y-2 border-b border-border bg-panel px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Select className="h-7 w-[150px] text-[12px]" value={fCol} onChange={(e) => setFCol(e.target.value)}>
              {columnNames.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
            <Select className="h-7 w-[110px] text-[12px]" value={fOp} onChange={(e) => setFOp(e.target.value as TableDataFilter['op'])}>
              {OPS.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </Select>
            {fOp !== 'IS NULL' && fOp !== 'IS NOT NULL' && (
              <Input className="h-7 w-[200px] text-[12px]" mono value={fVal} onChange={(e) => setFVal(e.target.value)} placeholder={fOp === 'IN' ? uiText('TableData.SeparateValuesWithCommas') : fOp === 'LIKE' ? uiText('TableData.Keyword') : uiText('Common.Value')} onKeyDown={(e) => e.key === 'Enter' && addFilter()} />
            )}
            <Button size="sm" variant="primary" icon={<Plus size={12} />} onClick={addFilter} disabled={!fCol}>
              {uiText('TableData.AddFilter')}</Button>
            <Button size="sm" variant="ghost" icon={<Eraser size={12} />} disabled={filters.length === 0} onClick={() => { setFilters([]); setPage(1) }}>
              {uiText('Common.Clear')}</Button>
          </div>
          {filters.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {filters.map((f, i) => (
                <span key={i} className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[11.5px]">
                  {f.column} {f.op} {f.op !== 'IS NULL' && f.op !== 'IS NOT NULL' ? f.value : ''}
                  <button className="text-muted-foreground hover:text-destructive" onClick={() => { setFilters((prev) => prev.filter((_, x) => x !== i)); setPage(1) }}>
                    <X size={11} />
                  </button>
                </span>
              ))}
              <span className="text-[11px] text-muted-foreground">{uiText('TableData.CombinedWithAnd')}</span>
            </div>
          )}
        </div>
      )}

      {/* 数据网格 */}
      <div className="min-h-0 flex-1 overflow-hidden bg-card">
        {loading && !result ? (
          <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('TableData.Loading')}</div>
        ) : error ? (
          <div className="p-4">
            <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive break-all">{error}</div>
          </div>
        ) : !result ? (
          <Empty title={uiText('TableData.NoData')} desc={uiText('TableData.SelectAConnectionAndTable')} />
        ) : result.columns.length === 0 ? (
          <Empty title={uiText('TableData.CannotLoadColumns')} desc={result.query} />
        ) : (
          <DataGrid
            columns={result.columns.map((c) => c.name)}
            rows={result.rows}
            dense
            selectedIndex={selected}
            onRowClick={(_r, i) => setSelected(i === selected ? null : i)}
            pkColumns={pkColumns}
            footerNote={<span className="font-mono">· {result.query}</span>}
          />
        )}
      </div>

      {/* 分页栏：固定单行不换行、不压缩，窄窗口时整栏可横向滚动 */}
      <div className="flex h-9 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-border bg-panel px-3 text-[12px]">
        <div className="flex shrink-0 items-center gap-2">
          <span className="shrink-0 text-muted-foreground">{uiText('Common.PerPage')}</span>
          <Select className="h-6 w-[96px] shrink-0 text-[11.5px]" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}>
            {[50, 100, 200, 500].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </Select>
          <span className="shrink-0 text-muted-foreground">{uiText('Common.Rows')}</span>
        </div>
        <div className="ml-1 flex shrink-0 items-center gap-1 border-l border-border pl-3">
          <IconButton size="sm" title={uiText('Common.Previous')} disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <ChevronLeft size={14} />
          </IconButton>
          <span className="shrink-0 px-1 tabular-nums">{uiText('Common.Page')} {page}{totalPages ? ` / ${totalPages}` : ''}  {uiText('Common.Pages')}</span>
          <IconButton size="sm" title={uiText('Common.Next')} disabled={result ? totalPages !== null ? page >= totalPages : result.rows.length < pageSize : true} onClick={() => setPage((p) => p + 1)}>
            <ChevronRight size={14} />
          </IconButton>
        </div>
        {loading && <Spinner size={12} />}
        <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
          {result ? (
            <>
              {result.total !== null ? uiText('TableData.RowsTotalOnThisPage', result.total, result.rows.length) : uiText('TableData.Rows', result.rows.length)}  {uiText('TableData.Time')} {fmtDuration(result.durationMs)}
              {pkColumns.length === 0 && uiText('TableData.ReadOnlyNoPrimaryKey')}
            </>
          ) : (
            ''
          )}
        </span>
      </div>

      <ImportDataModal open={importOpen} connectionId={connectionId} database={database} schema={schema} table={table} structure={structure} onClose={() => setImportOpen(false)} onDone={() => void load()} />
      <TransferDataModal open={transferOpen} source={{ connectionId, database, schema, table }} onClose={() => setTransferOpen(false)} />

      {/* 新增 / 编辑弹窗 */}
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.mode === 'insert' ? uiText('TableData.AddRow2', table) : uiText('TableData.EditRow', table)}
        width={620}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setEdit(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={saving} icon={<Save size={14} />} onClick={() => void saveEdit()}>
              {uiText('Common.Save')}</Button>
          </>
        }
      >
        {edit && (
          <div className="space-y-2">
            <div className="mb-1 text-[12px] text-muted-foreground">
              {edit.mode === 'insert' ? uiText('TableData.BlankFieldsUseDatabaseDefaultsAuto') : uiText('TableData.OnlyChangedFieldsAreSubmittedCheck')}
            </div>
            {edit.fields.map((f, i) => (
              <div key={f.name} className={cn('grid grid-cols-12 items-center gap-2 rounded-md px-1 py-0.5', f.pk && 'bg-accent/40')}>
                <div className="col-span-4 min-w-0">
                  <div className="truncate font-mono text-[12px] font-medium">{f.name}</div>
                  <div className="truncate text-[10.5px] text-muted-foreground">
                    {f.dataType} {f.pk ? '· PK' : ''} {f.autoInc ? '· AUTO' : ''} {f.nullable ? '' : '· NOT NULL'}
                  </div>
                </div>
                <div className="col-span-6">
                  <Input
                    mono
                    className="h-7 text-[12px]"
                    disabled={f.isNull || (f.pk && edit.mode === 'update') || (f.pk && f.autoInc && edit.mode === 'insert')}
                    value={f.value}
                    placeholder={f.pk && f.autoInc && edit.mode === 'insert' ? uiText('TableData.AutoOptional') : f.nullable ? 'NULL' : ''}
                    onChange={(e) =>
                      setEdit((ed) => {
                        if (!ed) return ed
                        const fields = [...ed.fields]
                        fields[i] = { ...fields[i], value: e.target.value, isNull: false }
                        return { ...ed, fields }
                      })
                    }
                  />
                </div>
                <div className="col-span-2 text-right">
                  {!(f.pk && edit.mode === 'update') && (
                    <button
                      className={cn('rounded border px-1.5 py-0.5 text-[11px]', f.isNull ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
                      onClick={() =>
                        setEdit((ed) => {
                          if (!ed) return ed
                          const fields = [...ed.fields]
                          fields[i] = { ...fields[i], isNull: !fields[i].isNull }
                          return { ...ed, fields }
                        })
                      }
                      title={uiText('TableData.ToggleNull')}
                    >
                      NULL
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}