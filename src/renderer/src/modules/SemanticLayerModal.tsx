import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Columns3, GitBranch, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react'
import type { SemanticColumn, SemanticEnumValue, SemanticGlossaryItem, SemanticModel, SemanticRelation, SemanticTable } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg } from '../lib/utils'
import { Badge, Button, Modal, Spinner } from '../components/ui'

interface Props {
  open: boolean
  connectionId: string
  database?: string
  onClose: () => void
  onSaved?: (model: SemanticModel) => void
}

function splitList(raw: string): string[] {
  return raw.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean)
}

function enumsToText(list?: SemanticEnumValue[]): string {
  if (!list || list.length === 0) return ''
  return list.map((e) => (e.label && e.label !== e.value ? `${e.value}=${e.label}` : e.value)).join(', ')
}

function textToEnums(raw: string): SemanticEnumValue[] {
  return splitList(raw).map((item) => {
    const m = item.match(/^([^=:：]+)[=:：](.+)$/)
    if (m) return { value: m[1].trim(), label: m[2].trim() }
    return { value: item, label: item }
  })
}

let relSeq = 1
function newRelationId(): string {
  return `rel_${Date.now()}_${relSeq++}`
}

export function SemanticLayerModal({ open, connectionId, database, onClose, onSaved }: Props): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [model, setModel] = useState<SemanticModel | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<'tables' | 'relations' | 'glossary'>('tables')
  const [selectedTable, setSelectedTable] = useState('')
  const [tableFilter, setTableFilter] = useState('')
  const [error, setError] = useState('')

  const load = async (): Promise<void> => {
    if (!connectionId) return
    setLoading(true)
    setError('')
    try {
      const m = await api.db.semanticLoad(connectionId, database)
      setModel(m)
      setSelectedTable((cur) => (cur && m.tables.some((t) => t.name === cur) ? cur : m.tables[0]?.name ?? ''))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) return
    setTab('tables')
    setSelectedTable('')
    setTableFilter('')
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, connectionId, database])

  const patchModel = (p: Partial<SemanticModel>): void => setModel((m) => (m ? { ...m, ...p } : m))

  const patchTable = (name: string, p: Partial<SemanticTable>): void => {
    setModel((m) => (m ? { ...m, tables: m.tables.map((t) => (t.name === name ? { ...t, ...p } : t)) } : m))
  }

  const patchColumn = (tableName: string, colName: string, p: Partial<SemanticColumn>): void => {
    setModel((m) =>
      m
        ? {
            ...m,
            tables: m.tables.map((t) =>
              t.name === tableName ? { ...t, columns: t.columns.map((c) => (c.name === colName ? { ...c, ...p } : c)) } : t
            )
          }
        : m
    )
  }

  const patchRelation = (id: string, p: Partial<SemanticRelation>): void => {
    setModel((m) => (m ? { ...m, relations: m.relations.map((r) => (r.id === id ? { ...r, ...p } : r)) } : m))
  }

  const addRelation = (): void => {
    if (!model || model.tables.length === 0) return
    const left = selectedTable || model.tables[0]?.name || ''
    const right = model.tables.find((t) => t.name !== left)?.name || left
    const rel: SemanticRelation = {
      id: newRelationId(),
      leftTable: left,
      leftColumns: [model.tables.find((t) => t.name === left)?.columns[0]?.name ?? ''],
      rightTable: right,
      rightColumns: [model.tables.find((t) => t.name === right)?.columns[0]?.name ?? ''],
      cardinality: '1:N',
      description: '',
      condition: '',
      enabled: true
    }
    patchModel({ relations: [...model.relations, rel] })
  }

  const patchGlossary = (index: number, p: Partial<SemanticGlossaryItem>): void => {
    setModel((m) => (m ? { ...m, glossary: m.glossary.map((g, i) => (i === index ? { ...g, ...p } : g)) } : m))
  }

  const filteredTables = useMemo(() => {
    if (!model) return []
    const q = tableFilter.trim().toLowerCase()
    if (!q) return model.tables
    return model.tables.filter((t) => `${t.name} ${t.businessName ?? ''} ${t.description ?? ''} ${(t.synonyms ?? []).join(' ')}`.toLowerCase().includes(q))
  }, [model, tableFilter])

  const activeTable = model?.tables.find((t) => t.name === selectedTable) ?? null

  const save = async (): Promise<void> => {
    if (!model) return
    setSaving(true)
    setError('')
    try {
      const cleaned: SemanticModel = { ...model, connectionId, database: database ?? '' }
      const saved = await api.db.semanticSave(cleaned)
      setModel(saved)
      toast('success', uiText('SemanticLayerModal.SemanticLayerSaved'))
      onSaved?.(saved)
      onClose()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const enabledTables = model?.tables.filter((t) => t.enabled !== false).length ?? 0
  const enabledCols = model?.tables.reduce((n, t) => n + t.columns.filter((c) => c.enabled !== false).length, 0) ?? 0
  const enabledRelations = model?.relations.filter((r) => r.enabled !== false).length ?? 0

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={<span className="flex items-center gap-2"><BookOpen size={15} className="text-primary" />  {uiText('SemanticLayerModal.TextToSqlSemanticLayer')}</span>}
      width={960}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Cancel')}</Button>
          <Button variant="primary" size="md" icon={<Save size={13} />} loading={saving} disabled={!model || loading} onClick={() => void save()}>
            {uiText('SemanticLayerModal.SaveSemanticLayer')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-lg border border-border bg-panel px-2.5 py-2 text-[11.5px] text-muted-foreground">
          <Badge color="blue">{connectionId ? (database || uiText('Common.DefaultDatabase')) : uiText('Common.NoConnectionSelected')}</Badge>
          <span>{uiText('Common.Enabled')} {enabledTables}  {uiText('SemanticLayerModal.Tables')} {enabledCols}  {uiText('Common.Columns3')}</span>
          <span>·</span>
          <span>{enabledRelations}  {uiText('SemanticLayerModal.Relations')}</span>
          <span>·</span>
          <span>{model?.glossary.filter((g) => g.enabled !== false).length ?? 0}  {uiText('SemanticLayerModal.Terms')}</span>
          <span className="ml-auto">{uiText('SemanticLayerModal.DescribeBusinessRulesWithoutChangingThe')}</span>
          <Button variant="ghost" size="xs" icon={<RefreshCw size={11} />} loading={loading} onClick={() => void load()}>
            {uiText('SemanticLayerModal.LoadingSchemaAndDefinitions')}</Button>
        </div>

        {error && <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-2 text-[12px] text-destructive">{error}</div>}

        <div className="flex items-center gap-1 border-b border-border pb-1.5">
          {([
            ['tables', uiText('SemanticLayerModal.TablesAndColumns'), <Columns3 key="c" size={13} />],
            ['relations', uiText('SemanticLayerModal.Relations2'), <GitBranch key="g" size={13} />],
            ['glossary', uiText('SemanticLayerModal.BusinessTerms'), <BookOpen key="b" size={13} />]
          ] as const).map(([k, label, icon]) => (
            <button
              key={k}
              className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px]', tab === k ? 'bg-primary/15 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}
              onClick={() => setTab(k)}
            >
              {icon} {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('SemanticLayerModal.LoadingSchemaAndBusinessDefinitions')}</div>
        ) : !model ? (
          <div className="py-12 text-center text-[12.5px] text-muted-foreground">{uiText('Common.SelectADatabaseConnection')}</div>
        ) : tab === 'tables' ? (
          <div className="flex h-[480px] min-h-0 gap-3">
            <div className="flex w-[220px] shrink-0 flex-col rounded-lg border border-border">
              <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
                <Search size={12} className="text-muted-foreground" />
                <input className="h-6 w-full bg-transparent text-[11.5px] outline-none" placeholder={uiText('SemanticLayerModal.FilterTables')} value={tableFilter} onChange={(e) => setTableFilter(e.target.value)} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {filteredTables.map((t) => {
                  const enabled = t.enabled !== false
                  return (
                    <button
                      key={t.name}
                      className={cn('mb-0.5 flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-mono text-[11.5px]', selectedTable === t.name ? 'bg-primary/15 text-primary' : 'hover:bg-muted', !enabled && 'opacity-45')}
                      onClick={() => setSelectedTable(t.name)}
                      title={t.comment || t.description}
                    >
                      <span className="min-w-0 flex-1 truncate">{t.name}</span>
                      {t.businessName && <span className="max-w-[72px] shrink-0 truncate font-sans text-[10px] text-muted-foreground">{t.businessName}</span>}
                    </button>
                  )
                })}
                {filteredTables.length === 0 && <div className="p-2 text-[11.5px] text-muted-foreground">{uiText('SemanticLayerModal.NoMatchingTables')}</div>}
              </div>
            </div>

            <div className="min-w-0 flex-1 overflow-y-auto rounded-lg border border-border p-3">
              {!activeTable ? (
                <div className="py-16 text-center text-[12.5px] text-muted-foreground">{uiText('SemanticLayerModal.SelectATableToDefineBusiness')}</div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[13px] font-semibold">{activeTable.name}</span>
                    {activeTable.comment && <span className="text-[11.5px] text-muted-foreground">{uiText('SemanticLayerModal.OriginalComment')}{activeTable.comment}</span>}
                    <label className="ml-auto flex items-center gap-1 text-[11.5px] text-muted-foreground">
                      <input type="checkbox" checked={activeTable.enabled !== false} onChange={(e) => patchTable(activeTable.name, { enabled: e.target.checked })} />
                      {uiText('SemanticLayerModal.ShareWithAi')}</label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.BusinessName')}</div>
                      <input className="field-sm text-[12px]" placeholder={uiText('SemanticLayerModal.EGOrders')} value={activeTable.businessName ?? ''} onChange={(e) => patchTable(activeTable.name, { businessName: e.target.value })} />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.SynonymsCommaSeparated')}</div>
                      <input className="field-sm text-[12px]" placeholder={uiText('SemanticLayerModal.EGOrdersTransactions')} value={(activeTable.synonyms ?? []).join(', ')} onChange={(e) => patchTable(activeTable.name, { synonyms: splitList(e.target.value) })} />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.RowGranularity')}</div>
                      <input className="field-sm text-[12px]" placeholder={uiText('SemanticLayerModal.EGOneOrderPerRow')} value={activeTable.grain ?? ''} onChange={(e) => patchTable(activeTable.name, { grain: e.target.value })} />
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.CommonFilters')}</div>
                      <input className="field-sm text-[12px]" placeholder={uiText('SemanticLayerModal.EGExcludeCanceledOrdersAmounts')} value={activeTable.filters ?? ''} onChange={(e) => patchTable(activeTable.name, { filters: e.target.value })} />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.BusinessDefinition')}</div>
                    <textarea className="field h-[44px] resize-none py-1 text-[12px]" placeholder={uiText('SemanticLayerModal.DescribeTheTableRelationshipsAndMetrics')} value={activeTable.description ?? ''} onChange={(e) => patchTable(activeTable.name, { description: e.target.value })} />
                  </div>

                  <div>
                    <div className="mb-1.5 text-[12px] font-medium">{uiText('SemanticLayerModal.ColumnDefinitions')}{activeTable.columns.length}  {uiText('SemanticLayerModal.Columns')}</div>
                    <div className="space-y-1.5">
                      {activeTable.columns.map((c) => {
                        const enabled = c.enabled !== false
                        return (
                          <div key={c.name} className={cn('rounded-lg border border-border bg-panel/60 p-2', !enabled && 'opacity-45')}>
                            <div className="flex items-center gap-2">
                              <input type="checkbox" checked={enabled} title={uiText('SemanticLayerModal.ShareWithAi')} onChange={(e) => patchColumn(activeTable.name, c.name, { enabled: e.target.checked })} />
                              <span className="font-mono text-[12px] font-medium">{c.name}</span>
                              {c.dataType && <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{c.dataType}</span>}
                              {c.comment && <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">{uiText('SemanticLayerModal.OriginalComment')}{c.comment}</span>}
                            </div>
                            <div className="mt-1.5 grid grid-cols-3 gap-2">
                              <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.EGOrderAmount')} value={c.businessName ?? ''} onChange={(e) => patchColumn(activeTable.name, c.name, { businessName: e.target.value })} />
                              <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.SynonymsCommaSeparated2')} value={(c.synonyms ?? []).join(', ')} onChange={(e) => patchColumn(activeTable.name, c.name, { synonyms: splitList(e.target.value) })} />
                              <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.UnitsCentsDollarsSeconds')} value={c.unit ?? ''} onChange={(e) => patchColumn(activeTable.name, c.name, { unit: e.target.value })} />
                            </div>
                            <div className="mt-1.5 grid grid-cols-2 gap-2">
                              <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.ColumnDefinition')} value={c.description ?? ''} onChange={(e) => patchColumn(activeTable.name, c.name, { description: e.target.value })} />
                              <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.EnumValuesEGUnpaidPaid')} value={enumsToText(c.enums)} onChange={(e) => patchColumn(activeTable.name, c.name, { enums: textToEnums(e.target.value) })} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  {activeTable.indexes && activeTable.indexes.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[12px] font-medium">{uiText('SemanticLayerModal.IndexNotes')} <span className="font-normal text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.UsedForQueryOptimizationNotJoins')}</span></div>
                      <div className="space-y-1">
                        {activeTable.indexes.map((idx) => (
                          <div key={idx.name} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5">
                            <input type="checkbox" checked={idx.enabled !== false} onChange={(e) => {
                              const next = activeTable.indexes.map((x) => (x.name === idx.name ? { ...x, enabled: e.target.checked } : x))
                              patchTable(activeTable.name, { indexes: next })
                            }} />
                            <span className="font-mono text-[11px]">{idx.name}</span>
                            <span className="max-w-[200px] truncate font-mono text-[10.5px] text-muted-foreground">({idx.columns.join(', ')}){idx.unique ? ' · UNIQUE' : ''}</span>
                            <input className="field-sm ml-auto w-[300px] text-[11px]" placeholder={uiText('SemanticLayerModal.EGFilterByUserAnd')} value={idx.note ?? ''} onChange={(e) => {
                              const next = activeTable.indexes.map((x) => (x.name === idx.name ? { ...x, note: e.target.value } : x))
                              patchTable(activeTable.name, { indexes: next })
                            }} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : tab === 'relations' ? (
          <div className="h-[480px] overflow-y-auto space-y-2 pr-0.5">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('SemanticLayerModal.DefineJoinsBetweenTablesAndColumns')}</span>
              <Button variant="outline" size="sm" icon={<Plus size={12} />} disabled={model.tables.length === 0} onClick={addRelation}>
                {uiText('SemanticLayerModal.AddRelation')}</Button>
            </div>
            {model.relations.length === 0 && (
              <div className="rounded-lg border border-dashed border-border py-12 text-center text-[12px] text-muted-foreground">
                {uiText('SemanticLayerModal.AddARelationToDescribeA')}</div>
            )}
            {model.relations.map((r, i) => (
              <div key={r.id} className="rounded-lg border border-border bg-panel/50 p-2.5">
                <div className="mb-2 flex items-center gap-2">
                  <Badge color="gray">{uiText('SemanticLayerModal.Relation')} {i + 1}</Badge>
                  <label className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                    <input type="checkbox" checked={r.enabled !== false} onChange={(e) => patchRelation(r.id, { enabled: e.target.checked })} />
                    {uiText('SemanticLayerModal.ShareWithAi')}</label>
                  <button className="ml-auto rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title={uiText('SemanticLayerModal.DeleteRelation')} onClick={() => patchModel({ relations: model.relations.filter((x) => x.id !== r.id) })}>
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="grid grid-cols-[1fr_1fr_86px_1fr_1fr] items-center gap-1.5">
                  <select className="field-sm text-[11.5px]" value={r.leftTable} onChange={(e) => patchRelation(r.id, { leftTable: e.target.value, leftColumns: [''], condition: '' })}>
                    {model.tables.map((t) => <option key={t.name} value={t.name}>{t.name}{t.businessName ? `（${t.businessName}）` : ''}</option>)}
                  </select>
                  <input className="field-sm font-mono text-[11px]" placeholder={uiText('SemanticLayerModal.LeftColumnsCommaSeparated')} value={r.leftColumns.join(', ')} onChange={(e) => patchRelation(r.id, { leftColumns: splitList(e.target.value) })} />
                  <select className="field-sm text-[11.5px]" value={r.cardinality ?? '1:N'} onChange={(e) => patchRelation(r.id, { cardinality: e.target.value as SemanticRelation['cardinality'] })}>
                    <option value="1:1">1:1</option>
                    <option value="1:N">1:N</option>
                    <option value="N:1">N:1</option>
                    <option value="N:M">N:M</option>
                  </select>
                  <select className="field-sm text-[11.5px]" value={r.rightTable} onChange={(e) => patchRelation(r.id, { rightTable: e.target.value, rightColumns: [''], condition: '' })}>
                    {model.tables.map((t) => <option key={t.name} value={t.name}>{t.name}{t.businessName ? `（${t.businessName}）` : ''}</option>)}
                  </select>
                  <input className="field-sm font-mono text-[11px]" placeholder={uiText('SemanticLayerModal.RightColumnsCommaSeparated')} value={r.rightColumns.join(', ')} onChange={(e) => patchRelation(r.id, { rightColumns: splitList(e.target.value) })} />
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  <input className="field-sm text-[11.5px]" placeholder={uiText('SemanticLayerModal.EGOneUserHasMany')} value={r.description ?? ''} onChange={(e) => patchRelation(r.id, { description: e.target.value })} />
                  <input className="field-sm font-mono text-[11px]" placeholder={uiText('SemanticLayerModal.OptionalOnClauseEGA')} value={r.condition ?? ''} onChange={(e) => patchRelation(r.id, { condition: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="h-[480px] overflow-y-auto space-y-2 pr-0.5">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('SemanticLayerModal.DefineBusinessTermsAndMetrics')}</span>
              <Button variant="outline" size="sm" icon={<Plus size={12} />} onClick={() => patchModel({ glossary: [...model.glossary, { term: '', definition: '', enabled: true }] })}>
                {uiText('SemanticLayerModal.AddTerm')}</Button>
            </div>
            {model.glossary.length === 0 && (
              <div className="rounded-lg border border-dashed border-border py-12 text-center text-[12px] text-muted-foreground">
                {uiText('SemanticLayerModal.EGGmvIsTheSum')}</div>
            )}
            {model.glossary.map((g, i) => (
              <div key={i} className="flex items-start gap-2 rounded-lg border border-border bg-panel/50 p-2">
                <input type="checkbox" className="mt-1.5" checked={g.enabled !== false} onChange={(e) => patchGlossary(i, { enabled: e.target.checked })} />
                <input className="field-sm w-[150px] text-[12px]" placeholder={uiText('SemanticLayerModal.TermEGGmv')} value={g.term} onChange={(e) => patchGlossary(i, { term: e.target.value })} />
                <textarea className="field h-[40px] min-w-0 flex-1 resize-none py-1 text-[11.5px]" placeholder={uiText('SemanticLayerModal.DefinitionAndCalculation')} value={g.definition} onChange={(e) => patchGlossary(i, { definition: e.target.value })} />
                <button className="mt-1 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => patchModel({ glossary: model.glossary.filter((_, x) => x !== i) })}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
