import { tr } from '../lib/dbText'
import { mergeStructure, impact } from '@shared/semantic/model'
import { sqlScope } from '@shared/sqlTools'
import type { DbDialect } from '@shared/types'
import { Rules } from './semantic/Rules'
import { Versions } from './semantic/Versions'
import { Lineage } from './semantic/Lineage'
import { Tables } from './semantic/Tables'
import { ShieldCheck, History, Workflow } from 'lucide-react'
import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useState, useRef } from 'react'
import { BookOpen, Columns3, GitBranch, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'
import type { SemanticGlossaryItem, SemanticModel, SemanticRelation } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg } from '../lib/utils'
import { Badge, Button, Modal, Spinner } from '../components/ui'

interface Props {
  open: boolean
  connectionId: string
  database?: string
  sql?: string
  onClose: () => void
  onSaved?: (model: SemanticModel) => void
}

let relSeq = 1
function newRelationId(): string {
  return `rel_${Date.now()}_${relSeq++}`
}

export function SemanticLayerModal({ open, connectionId, database, sql, onClose, onSaved }: Props): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [model, setModel] = useState<SemanticModel | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<'tables' | 'relations' | 'glossary' | 'rules' | 'versions' | 'lineage'>('tables')
  const [selectedTable, setSelectedTable] = useState('')
  const [error, setError] = useState('')

  const [base, setBase] = useState<SemanticModel>()
  const [names, list] = useState<string[]>([])
  const [busyTable, reading] = useState('')
  const [checkSql, setCheckSql] = useState(sql ?? '')
  const request = useRef(0)
  const refreshed = useRef(new Set<string>())
  const dialect = (useApp((s) => s.connections.find((c) => c.id === connectionId)?.kind) as DbDialect) || 'sqlite'
  const drift = useMemo(() => (base && model ? impact(base, model) : undefined), [base, model])
  const load = async () => {
    if (!connectionId) return
    const revision = ++request.current
    setLoading(true)
    setError('')
    reading('')
    setModel(null)
    setBase(undefined)
    try {
      const [stored, objects] = await Promise.all([api.db.semanticGet(connectionId, database), api.db.listObjects(connectionId, database)])
      if (revision !== request.current) return
      const live = new Set(objects.tables)
      const tables = new Map(stored.tables.map((t) => [t.name, t]))
      const refs = sql
        ? sqlScope(sql, 0, dialect)
            .refs.map((r) => r.table)
            .filter((t) => live.has(t))
        : []
      const initial = refs[0] || objects.tables[0] || stored.tables[0]?.name || ''
      const batch = live.size <= 24 ? [...live] : [...new Set([initial, ...refs])].slice(0, 12)
      const touched = new Set<string>()
      const failed: string[] = []
      for (const name of batch) {
        if (revision !== request.current) return
        if (!live.has(name)) continue
        try {
          const st = await api.db.tableStructure(connectionId, database, name)
          tables.set(name, mergeStructure({ ...st, table: name }, tables.get(name)))
          touched.add(name)
        } catch {
          failed.push(name)
        }
      }
      if (revision !== request.current) return
      refreshed.current = touched
      list([...live])
      setBase(stored)
      setModel({ ...stored, tables: [...tables.values()] })
      setSelectedTable(initial)
      const missing = stored.tables.filter((t) => !live.has(t.name)).map((t) => t.name)
      if (failed.length || missing.length)
        setError(
          tr('未读取到结构，保留原定义', 'Metadata unavailable. Kept existing definitions') + ' · ' + [...failed, ...missing].join(', ')
        )
    } catch (e) {
      if (revision === request.current) setError(errMsg(e))
    } finally {
      if (revision === request.current) setLoading(false)
    }
  }
  const choose = async (name: string) => {
    setSelectedTable(name)
    if (!names.includes(name) || refreshed.current.has(name)) return
    const revision = request.current
    reading(name)
    try {
      const st = await api.db.tableStructure(connectionId, database, name)
      if (revision !== request.current) return
      refreshed.current.add(name)
      setModel((m) => {
        if (!m) return m
        const tables = new Map(m.tables.map((t) => [t.name, t]))
        tables.set(name, mergeStructure({ ...st, table: name }, tables.get(name)))
        return { ...m, tables: [...tables.values()] }
      })
    } catch (e) {
      if (revision === request.current) setError(errMsg(e))
    } finally {
      if (revision === request.current) reading('')
    }
  }
  useEffect(() => {
    if (!open) return
    setTab(sql === undefined ? 'tables' : 'rules')
    setCheckSql(sql ?? '')
    setSelectedTable('')
    void load()
    return () => {
      request.current++
    }
  }, [open, connectionId, database])
  const patchModel = (p: Partial<SemanticModel>): void => setModel((m) => (m ? { ...m, ...p } : m))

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

  const save = async (closeAfter = true): Promise<boolean> => {
    if (!model) return false
    if (model.rules?.some((r) => r.enabled !== false && r.kind === 'parameter' && !/^[a-z_]\w*$/i.test(r.value || r.column))) {
      setError(tr('参数名仅支持英文、数字和下划线，不能以数字开头', 'Use a named parameter starting with a letter or underscore'))
      return false
    }
    const invalid = model.relations.find(
      (r) =>
        r.enabled !== false &&
        !r.condition?.trim() &&
        (!r.leftColumns.length ||
          r.leftColumns.length !== r.rightColumns.length ||
          [...r.leftColumns, ...r.rightColumns].some((c) => !c.trim()))
    )
    if (invalid) {
      setError(tr('请补全左右关联键', 'Complete both sides of the join') + ' · ' + invalid.leftTable + ' → ' + invalid.rightTable)
      return false
    }
    setSaving(true)
    setError('')
    try {
      const cleaned: SemanticModel = {
        ...model,
        connectionId,
        database: database ?? '',
        glossary: model.glossary.map((g) => ({ ...g, synonyms: g.synonyms?.map((v) => v.trim()).filter(Boolean) }))
      }
      const saved = await api.db.semanticSave(cleaned)
      setModel(saved)
      setBase(saved)
      toast('success', uiText('SemanticLayerModal.SemanticLayerSaved'))
      onSaved?.(saved)
      if (closeAfter) onClose()
      return true
    } catch (e) {
      setError(errMsg(e))
      return false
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
      title={
        <span className="flex items-center gap-2">
          <BookOpen size={15} className="text-primary" /> {uiText('SemanticLayerModal.TextToSqlSemanticLayer')}
        </span>
      }
      width={1080}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>
            {uiText('Common.Cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            icon={<Save size={13} />}
            data-sem-save
            loading={saving}
            disabled={!model || loading || !!busyTable}
            onClick={() => void save()}
          >
            {uiText('SemanticLayerModal.SaveSemanticLayer')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-lg border border-border bg-panel px-2.5 py-2 text-[11.5px] text-muted-foreground">
          <Badge color="blue">{connectionId ? database || uiText('Common.DefaultDatabase') : uiText('Common.NoConnectionSelected')}</Badge>
          <span>
            {uiText('Common.Enabled')} {enabledTables} {uiText('SemanticLayerModal.Tables')} {enabledCols} {uiText('Common.Columns3')}
          </span>
          <span>·</span>
          <span>
            {enabledRelations} {uiText('SemanticLayerModal.Relations')}
          </span>
          <span>·</span>
          <span>
            {model?.glossary.filter((g) => g.enabled !== false).length ?? 0} {uiText('SemanticLayerModal.Terms')}
          </span>
          <span className="ml-auto">{uiText('SemanticLayerModal.DescribeBusinessRulesWithoutChangingThe')}</span>
          <Button
            variant="ghost"
            size="xs"
            icon={<RefreshCw size={11} />}
            loading={loading}
            onClick={() => {
              if (window.confirm(tr('重新加载将放弃草稿，继续吗？', 'Reload and discard draft?'))) void load()
            }}
          >
            {uiText('SemanticLayerModal.LoadingSchemaAndDefinitions')}
          </Button>
        </div>

        {!!drift?.affected.length && (
          <button className="w-full rounded-md bg-amber-500/10 p-2 text-left text-xs text-amber-600" onClick={() => setTab('versions')}>
            {tr('结构变化影响已有定义，请检查', 'Review impacted definitions')} · {drift.affected.slice(0, 4).join(', ')} ↗
          </button>
        )}
        {error && <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-2 text-[12px] text-destructive">{error}</div>}

        <div className="flex flex-wrap items-center gap-1 border-b border-border pb-1.5">
          {(
            [
              ['tables', uiText('SemanticLayerModal.TablesAndColumns'), <Columns3 key="c" size={13} />],
              ['relations', uiText('SemanticLayerModal.Relations2'), <GitBranch key="g" size={13} />],
              ['glossary', uiText('SemanticLayerModal.BusinessTerms'), <BookOpen key="b" size={13} />],
              ['rules', tr('规则与校验', 'Rules & review'), <ShieldCheck key="r" size={13} />],
              ['versions', tr('版本与影响', 'Versions & impact'), <History key="h" size={13} />],
              ['lineage', tr('血缘与接口', 'Lineage & APIs'), <Workflow key="l" size={13} />]
            ] as const
          ).map(([k, label, icon]) => (
            <button
              key={k}
              data-sem-tab={k}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px]',
                tab === k ? 'bg-primary/15 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'
              )}
              onClick={() => setTab(k)}
            >
              {icon} {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[12.5px] text-muted-foreground">
            <Spinner /> {uiText('SemanticLayerModal.LoadingSchemaAndBusinessDefinitions')}
          </div>
        ) : !model ? (
          <div className="py-12 text-center text-[12.5px] text-muted-foreground">{uiText('Common.SelectADatabaseConnection')}</div>
        ) : tab === 'rules' ? (
          <Rules model={model} patch={patchModel} initial={checkSql} onSql={setCheckSql} dialect={dialect} selected={selectedTable} />
        ) : tab === 'versions' && base ? (
          <Versions
            model={model}
            base={base}
            apply={(m) => {
              setModel(m)
              setSelectedTable(m.tables[0]?.name || '')
              refreshed.current = new Set()
              setTab('tables')
            }}
          />
        ) : tab === 'lineage' ? (
          <Lineage model={model} patch={patchModel} close={onClose} save={() => save(false)} />
        ) : tab === 'tables' ? (
          <Tables model={model} setModel={setModel} names={names} selectedTable={selectedTable} busyTable={busyTable} choose={choose} />
        ) : tab === 'relations' ? (
          <div className="h-[480px] overflow-y-auto space-y-2 pr-0.5">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('SemanticLayerModal.DefineJoinsBetweenTablesAndColumns')}</span>
              <Button variant="outline" size="sm" icon={<Plus size={12} />} disabled={model.tables.length === 0} onClick={addRelation}>
                {uiText('SemanticLayerModal.AddRelation')}
              </Button>
            </div>
            {model.relations.length === 0 && (
              <div className="rounded-lg border border-dashed border-border py-12 text-center text-[12px] text-muted-foreground">
                {uiText('SemanticLayerModal.AddARelationToDescribeA')}
              </div>
            )}
            {model.relations.map((r, i) => (
              <div key={r.id} className="rounded-lg border border-border bg-panel/50 p-2.5">
                <div className="mb-2 flex items-center gap-2">
                  <Badge color="gray">
                    {uiText('SemanticLayerModal.Relation')} {i + 1}
                  </Badge>
                  <label className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={r.enabled !== false}
                      onChange={(e) => patchRelation(r.id, { enabled: e.target.checked })}
                    />
                    {uiText('SemanticLayerModal.ShareWithAi')}
                  </label>
                  <button
                    className="ml-auto rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title={uiText('SemanticLayerModal.DeleteRelation')}
                    onClick={() => patchModel({ relations: model.relations.filter((x) => x.id !== r.id) })}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="grid grid-cols-[1fr_1fr_86px_1fr_1fr] items-center gap-1.5">
                  <select
                    className="field-sm text-[11.5px]"
                    value={r.leftTable}
                    onChange={(e) => patchRelation(r.id, { leftTable: e.target.value, leftColumns: [''], condition: '' })}
                  >
                    {model.tables.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                        {t.businessName ? `（${t.businessName}）` : ''}
                      </option>
                    ))}
                  </select>
                  <input
                    className="field-sm font-mono text-[11px]"
                    placeholder={uiText('SemanticLayerModal.LeftColumnsCommaSeparated')}
                    value={r.leftColumns.join(',')}
                    onChange={(e) => patchRelation(r.id, { leftColumns: e.target.value.split(/[,，]/).map((v) => v.trim()) })}
                  />
                  <select
                    className="field-sm text-[11.5px]"
                    value={r.cardinality ?? ''}
                    onChange={(e) => patchRelation(r.id, { cardinality: e.target.value as SemanticRelation['cardinality'] })}
                  >
                    <option value="">—</option>
                    <option value="1:1">1:1</option>
                    <option value="1:N">1:N</option>
                    <option value="N:1">N:1</option>
                    <option value="N:M">N:M</option>
                  </select>
                  <select
                    className="field-sm text-[11.5px]"
                    value={r.rightTable}
                    onChange={(e) => patchRelation(r.id, { rightTable: e.target.value, rightColumns: [''], condition: '' })}
                  >
                    {model.tables.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                        {t.businessName ? `（${t.businessName}）` : ''}
                      </option>
                    ))}
                  </select>
                  <input
                    className="field-sm font-mono text-[11px]"
                    placeholder={uiText('SemanticLayerModal.RightColumnsCommaSeparated')}
                    value={r.rightColumns.join(',')}
                    onChange={(e) => patchRelation(r.id, { rightColumns: e.target.value.split(/[,，]/).map((v) => v.trim()) })}
                  />
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  <input
                    className="field-sm text-[11.5px]"
                    placeholder={uiText('SemanticLayerModal.EGOneUserHasMany')}
                    value={r.description ?? ''}
                    onChange={(e) => patchRelation(r.id, { description: e.target.value })}
                  />
                  <input
                    className="field-sm font-mono text-[11px]"
                    placeholder={uiText('SemanticLayerModal.OptionalOnClauseEGA')}
                    value={r.condition ?? ''}
                    onChange={(e) => patchRelation(r.id, { condition: e.target.value })}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="h-[480px] overflow-y-auto space-y-2 pr-0.5">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('SemanticLayerModal.DefineBusinessTermsAndMetrics')}</span>
              <Button
                variant="outline"
                size="sm"
                icon={<Plus size={12} />}
                onClick={() => patchModel({ glossary: [...model.glossary, { term: '', definition: '', enabled: true }] })}
              >
                {uiText('SemanticLayerModal.AddTerm')}
              </Button>
            </div>
            {model.glossary.length === 0 && (
              <div className="rounded-lg border border-dashed border-border py-12 text-center text-[12px] text-muted-foreground">
                {uiText('SemanticLayerModal.EGGmvIsTheSum')}
              </div>
            )}
            {model.glossary.map((g, i) => (
              <div key={i} className="flex flex-wrap items-start gap-2 rounded-lg border border-border bg-panel/50 p-2">
                <input
                  type="checkbox"
                  className="mt-1.5"
                  checked={g.enabled !== false}
                  onChange={(e) => patchGlossary(i, { enabled: e.target.checked })}
                />
                <input
                  className="field-sm w-[150px] text-[12px]"
                  placeholder={uiText('SemanticLayerModal.TermEGGmv')}
                  value={g.term}
                  onChange={(e) => patchGlossary(i, { term: e.target.value })}
                />
                <input
                  className="field-sm w-[140px]"
                  placeholder={tr('别名，逗号分隔', 'Aliases, comma-separated')}
                  value={g.synonyms?.join(',') ?? ''}
                  onChange={(e) => patchGlossary(i, { synonyms: e.target.value.split(/[,，]/) })}
                />
                <select
                  className="field-sm w-[130px]"
                  value={g.table ?? ''}
                  onChange={(e) => patchGlossary(i, { table: e.target.value || undefined, column: undefined })}
                >
                  <option value="">{tr('不限表', 'Any table')}</option>
                  {model.tables.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
                {g.table && (
                  <select
                    className="field-sm w-[120px]"
                    value={g.column ?? ''}
                    onChange={(e) => patchGlossary(i, { column: e.target.value || undefined })}
                  >
                    <option value="">{tr('整表', 'Whole table')}</option>
                    {model.tables
                      .find((t) => t.name === g.table)
                      ?.columns.map((c) => (
                        <option key={c.name}>{c.name}</option>
                      ))}
                  </select>
                )}
                <textarea
                  className="field h-[40px] min-w-0 flex-1 resize-none py-1 text-[11.5px]"
                  placeholder={uiText('SemanticLayerModal.DefinitionAndCalculation')}
                  value={g.definition}
                  onChange={(e) => patchGlossary(i, { definition: e.target.value })}
                />
                <button
                  className="mt-1 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => patchModel({ glossary: model.glossary.filter((_, x) => x !== i) })}
                >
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
