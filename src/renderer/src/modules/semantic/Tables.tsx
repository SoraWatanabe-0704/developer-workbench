import { useState, useMemo } from 'react'
import { Search } from 'lucide-react'
import type { SemanticColumn, SemanticEnumValue, SemanticModel, SemanticTable } from '@shared/types'
import { tr } from '../../lib/dbText'
import { uiText } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Spinner } from '../../components/ui'
import { DictionaryDraft } from './DictionaryDraft'

function splitList(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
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

interface TableProps {
  model: SemanticModel
  setModel: React.Dispatch<React.SetStateAction<SemanticModel | null>>
  names: string[]
  selectedTable: string
  busyTable: string
  choose: (name: string) => Promise<void>
}
export function Tables({ model, setModel, names, selectedTable, busyTable, choose }: TableProps) {
  const [tableFilter, setTableFilter] = useState('')
  const [limit, expand] = useState(100)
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

  const filteredTables = useMemo(() => {
    if (!model) return []
    const q = tableFilter.trim().toLowerCase()
    const loaded = new Map(model.tables.map((t) => [t.name, t]))
    const all = [...new Set([...names, ...loaded.keys()])]
    return all
      .filter((name) => {
        if (!q || name.toLowerCase().includes(q)) return true
        const t = loaded.get(name)
        return (
          t &&
          [
            t.businessName,
            t.description,
            ...(t.synonyms ?? []),
            ...t.columns.flatMap((c) => [c.name, c.businessName, ...(c.synonyms ?? [])])
          ]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      })
      .map((name) => loaded.get(name) ?? ({ name, columns: [], indexes: [] } as SemanticTable))
  }, [model, names, tableFilter])

  const activeTable = model?.tables.find((t) => t.name === selectedTable) ?? null

  return (
    <div className="flex h-[480px] min-h-0 gap-3">
      <div className="flex w-[220px] shrink-0 flex-col rounded-lg border border-border">
        <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
          <Search size={12} className="text-muted-foreground" />
          <input
            className="h-6 w-full bg-transparent text-[11.5px] outline-none"
            placeholder={uiText('SemanticLayerModal.FilterTables')}
            value={tableFilter}
            onChange={(e) => {
              setTableFilter(e.target.value)
              expand(100)
            }}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {filteredTables.slice(0, limit).map((t) => {
            const enabled = t.enabled !== false
            return (
              <button
                key={t.name}
                className={cn(
                  'mb-0.5 flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-mono text-[11.5px]',
                  selectedTable === t.name ? 'bg-primary/15 text-primary' : 'hover:bg-muted',
                  !enabled && 'opacity-45'
                )}
                disabled={!!busyTable}
                data-sem-table={t.name}
                onClick={() => void choose(t.name)}
                title={t.comment || t.description}
              >
                <span className="min-w-0 flex-1 truncate">{t.name}</span>
                {t.businessName && (
                  <span className="max-w-[72px] shrink-0 truncate font-sans text-[10px] text-muted-foreground">{t.businessName}</span>
                )}
              </button>
            )
          })}
          {filteredTables.length > limit && (
            <button className="p-2 text-xs text-primary" onClick={() => expand(limit + 100)}>
              {tr('显示更多', 'Show more')} · {limit}/{filteredTables.length}
            </button>
          )}
          {filteredTables.length === 0 && (
            <div className="p-2 text-[11.5px] text-muted-foreground">{uiText('SemanticLayerModal.NoMatchingTables')}</div>
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto rounded-lg border border-border p-3">
        {busyTable ? (
          <Spinner />
        ) : !activeTable ? (
          <div className="py-16 text-center text-[12.5px] text-muted-foreground">
            {uiText('SemanticLayerModal.SelectATableToDefineBusiness')}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[13px] font-semibold">{activeTable.name}</span>
              {activeTable.comment && (
                <span className="text-[11.5px] text-muted-foreground">
                  {uiText('SemanticLayerModal.OriginalComment')}
                  {activeTable.comment}
                </span>
              )}
              <label className="ml-auto flex items-center gap-1 text-[11.5px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={activeTable.enabled !== false}
                  onChange={(e) => patchTable(activeTable.name, { enabled: e.target.checked })}
                />
                {uiText('SemanticLayerModal.ShareWithAi')}
              </label>
            </div>
            <DictionaryDraft key={activeTable.name} table={activeTable} apply={(t) => patchTable(t.name, t)} />

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.BusinessName')}</div>
                <input
                  className="field-sm text-[12px]"
                  placeholder={uiText('SemanticLayerModal.EGOrders')}
                  value={activeTable.businessName ?? ''}
                  onChange={(e) => patchTable(activeTable.name, { businessName: e.target.value })}
                />
              </div>
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.SynonymsCommaSeparated')}</div>
                <input
                  className="field-sm text-[12px]"
                  placeholder={uiText('SemanticLayerModal.EGOrdersTransactions')}
                  value={(activeTable.synonyms ?? []).join(', ')}
                  onChange={(e) => patchTable(activeTable.name, { synonyms: e.target.value.split(/[,，]/).map((v) => v.trim()) })}
                />
              </div>
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.RowGranularity')}</div>
                <input
                  className="field-sm text-[12px]"
                  placeholder={uiText('SemanticLayerModal.EGOneOrderPerRow')}
                  value={activeTable.grain ?? ''}
                  onChange={(e) => patchTable(activeTable.name, { grain: e.target.value })}
                />
              </div>
              <div>
                <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.CommonFilters')}</div>
                <input
                  className="field-sm text-[12px]"
                  placeholder={uiText('SemanticLayerModal.EGExcludeCanceledOrdersAmounts')}
                  value={activeTable.filters ?? ''}
                  onChange={(e) => patchTable(activeTable.name, { filters: e.target.value })}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 text-[11px] text-muted-foreground">{uiText('SemanticLayerModal.BusinessDefinition')}</div>
              <textarea
                className="field h-[44px] resize-none py-1 text-[12px]"
                placeholder={uiText('SemanticLayerModal.DescribeTheTableRelationshipsAndMetrics')}
                value={activeTable.description ?? ''}
                onChange={(e) => patchTable(activeTable.name, { description: e.target.value })}
              />
            </div>

            <div>
              <div className="mb-1.5 text-[12px] font-medium">
                {uiText('SemanticLayerModal.ColumnDefinitions')}
                {activeTable.columns.length} {uiText('SemanticLayerModal.Columns')}
              </div>
              <div className="space-y-1.5">
                {activeTable.columns.map((c) => {
                  const enabled = c.enabled !== false
                  return (
                    <div
                      key={activeTable.name + '/' + c.name}
                      className={cn('rounded-lg border border-border bg-panel/60 p-2', !enabled && 'opacity-45')}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={enabled}
                          title={uiText('SemanticLayerModal.ShareWithAi')}
                          onChange={(e) => patchColumn(activeTable.name, c.name, { enabled: e.target.checked })}
                        />
                        <span className="font-mono text-[12px] font-medium">{c.name}</span>
                        {c.dataType && (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{c.dataType}</span>
                        )}
                        {c.comment && (
                          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">
                            {uiText('SemanticLayerModal.OriginalComment')}
                            {c.comment}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        <input
                          className="field-sm text-[11.5px]"
                          placeholder={uiText('SemanticLayerModal.EGOrderAmount')}
                          value={c.businessName ?? ''}
                          onChange={(e) => patchColumn(activeTable.name, c.name, { businessName: e.target.value })}
                        />
                        <input
                          className="field-sm text-[11.5px]"
                          placeholder={uiText('SemanticLayerModal.SynonymsCommaSeparated2')}
                          value={(c.synonyms ?? []).join(', ')}
                          onChange={(e) =>
                            patchColumn(activeTable.name, c.name, { synonyms: e.target.value.split(/[,，]/).map((v) => v.trim()) })
                          }
                        />
                        <input
                          className="field-sm text-[11.5px]"
                          placeholder={uiText('SemanticLayerModal.UnitsCentsDollarsSeconds')}
                          value={c.unit ?? ''}
                          onChange={(e) => patchColumn(activeTable.name, c.name, { unit: e.target.value })}
                        />
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-2">
                        <input
                          className="field-sm text-[11.5px]"
                          placeholder={uiText('SemanticLayerModal.ColumnDefinition')}
                          value={c.description ?? ''}
                          onChange={(e) => patchColumn(activeTable.name, c.name, { description: e.target.value })}
                        />
                        <input
                          className="field-sm text-[11.5px]"
                          placeholder={uiText('SemanticLayerModal.EnumValuesEGUnpaidPaid')}
                          defaultValue={enumsToText(c.enums)}
                          onChange={(e) => patchColumn(activeTable.name, c.name, { enums: textToEnums(e.target.value) })}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {activeTable.indexes && activeTable.indexes.length > 0 && (
              <div>
                <div className="mb-1.5 text-[12px] font-medium">
                  {uiText('SemanticLayerModal.IndexNotes')}{' '}
                  <span className="font-normal text-[11px] text-muted-foreground">
                    {uiText('SemanticLayerModal.UsedForQueryOptimizationNotJoins')}
                  </span>
                </div>
                <div className="space-y-1">
                  {activeTable.indexes.map((idx) => (
                    <div key={idx.name} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={idx.enabled !== false}
                        onChange={(e) => {
                          const next = activeTable.indexes.map((x) => (x.name === idx.name ? { ...x, enabled: e.target.checked } : x))
                          patchTable(activeTable.name, { indexes: next })
                        }}
                      />
                      <span className="font-mono text-[11px]">{idx.name}</span>
                      <span className="max-w-[200px] truncate font-mono text-[10.5px] text-muted-foreground">
                        ({idx.columns.join(', ')}){idx.unique ? ' · UNIQUE' : ''}
                      </span>
                      <input
                        className="field-sm ml-auto w-[300px] text-[11px]"
                        placeholder={uiText('SemanticLayerModal.EGFilterByUserAnd')}
                        value={idx.note ?? ''}
                        onChange={(e) => {
                          const next = activeTable.indexes.map((x) => (x.name === idx.name ? { ...x, note: e.target.value } : x))
                          patchTable(activeTable.name, { indexes: next })
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
