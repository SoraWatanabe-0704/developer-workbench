import { uiText } from '../../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { DbDialect, TableStructure } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { cn } from '../../lib/utils'
import { Button, IconButton, Modal } from '../ui'
import { executeSqlWithConfirm } from '../../lib/sqlRun'
import { q, tableRefSql, type ColumnDef, columnSql, TYPE_HINTS } from './tableSql'

// ------------------------------ 编辑表结构 ------------------------------

interface EditColumn extends ColumnDef {
  original?: { dataType: string; nullable: boolean; defaultValue: string }
  dropped?: boolean
}

interface NewIndex { name: string; columns: string; unique: boolean }

function buildAlterStatements(dialect: DbDialect, schema: string | undefined, table: string, original: TableStructure, columns: EditColumn[], droppedIndexes: string[], newIndexes: NewIndex[]): { statements: string[]; warnings: string[] } {
  const statements: string[] = []
  const warnings: string[] = []
  const refSql = tableRefSql(dialect, schema, table)
  const existing = new Set(original.columns.map((c) => c.name))
  for (const c of columns) {
    const name = c.name.trim()
    if (!name) continue
    if (!existing.has(name)) {
      if (c.dropped) continue
      if (dialect === 'mysql') statements.push(`ALTER TABLE ${refSql} ADD COLUMN ${columnSql('mysql', c).trim()}`)
      else if (dialect === 'postgres') statements.push(`ALTER TABLE ${refSql} ADD COLUMN ${columnSql('postgres', { ...c, nullable: true }).trim().replace(/ NULL$/, '')}${c.nullable ? '' : ''}`)
      else if (dialect === 'sqlserver') statements.push(`ALTER TABLE ${refSql} ADD ${columnSql('sqlserver', c).trim()}`)
      else if (dialect === 'oracle') statements.push(`ALTER TABLE ${refSql} ADD (${columnSql('oracle', c).trim()})`)
      else statements.push(`ALTER TABLE ${refSql} ADD COLUMN ${columnSql('sqlite', c).trim()}`)
      continue
    }
    if (c.dropped) {
      statements.push(`ALTER TABLE ${refSql} DROP COLUMN ${q(dialect, name)}`)
      continue
    }
    const orig = c.original
    if (!orig) continue
    const typeChanged = orig.dataType !== c.dataType
    const nullChanged = orig.nullable !== c.nullable
    const defChanged = orig.defaultValue !== c.defaultValue
    if (!typeChanged && !nullChanged && !defChanged) continue
    if (dialect === 'sqlite') {
      warnings.push(uiText('DbDialogs.RebuildTheSqliteTableToChange', name))
      continue
    }
    if (dialect === 'mysql') {
      statements.push(`ALTER TABLE ${refSql} MODIFY COLUMN ${columnSql('mysql', c).trim()}`)
    } else if (dialect === 'postgres') {
      if (typeChanged) statements.push(`ALTER TABLE ${refSql} ALTER COLUMN ${q('postgres', name)} TYPE ${c.dataType} USING ${q('postgres', name)}::${c.dataType}`)
      if (nullChanged) statements.push(`ALTER TABLE ${refSql} ALTER COLUMN ${q('postgres', name)} ${c.nullable ? 'DROP NOT NULL' : 'SET NOT NULL'}`)
      if (defChanged) statements.push(c.defaultValue.trim() ? `ALTER TABLE ${refSql} ALTER COLUMN ${q('postgres', name)} SET DEFAULT ${c.defaultValue.trim()}` : `ALTER TABLE ${refSql} ALTER COLUMN ${q('postgres', name)} DROP DEFAULT`)
    } else if (dialect === 'sqlserver') {
      statements.push(`ALTER TABLE ${refSql} ALTER COLUMN ${q('sqlserver', name)} ${c.dataType} ${c.nullable ? 'NULL' : 'NOT NULL'}`)
    } else if (dialect === 'oracle') {
      statements.push(`ALTER TABLE ${refSql} MODIFY (${q('oracle', name)} ${c.dataType}${c.defaultValue.trim() ? ` DEFAULT ${c.defaultValue.trim()}` : ''} ${c.nullable ? 'NULL' : 'NOT NULL'})`)
    }
  }
  for (const idx of original.indexes) {
    if (idx.primary) continue
    if (droppedIndexes.includes(idx.name)) {
      if (dialect === 'mysql' || dialect === 'sqlserver') statements.push(`DROP INDEX ${q(dialect, idx.name)} ON ${refSql}`)
      else statements.push(`DROP INDEX ${q(dialect, idx.name)}`)
    }
  }
  for (const idx of newIndexes) {
    const name = idx.name.trim()
    const cols = idx.columns.split(',').map((s) => s.trim()).filter(Boolean)
    if (!name || cols.length === 0) continue
    statements.push(`CREATE ${idx.unique ? 'UNIQUE ' : ''}INDEX ${q(dialect, name)} ON ${refSql} (${cols.map((c) => q(dialect, c)).join(', ')})`)
  }
  return { statements, warnings }
}

export function AlterTableModal({ open, connectionId, database, schema, table, structure, onClose, onDone }: {
  open: boolean
  connectionId: string
  database?: string
  schema?: string
  table: string
  structure: TableStructure
  onClose: () => void
  onDone: () => void
}): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const conn = connections.find((c) => c.id === connectionId)
  const dialect: DbDialect = (conn?.kind && (DB_KINDS as readonly string[]).includes(conn.kind) ? conn.kind : 'mysql') as DbDialect
  const [columns, setColumns] = useState<EditColumn[]>([])
  const [droppedIndexes, setDroppedIndexes] = useState<string[]>([])
  const [newIndexes, setNewIndexes] = useState<NewIndex[]>([{ name: '', columns: '', unique: false }])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setColumns(
      structure.columns.map((c) => ({
        name: c.name,
        dataType: c.dataType,
        nullable: c.nullable,
        primaryKey: c.primaryKey,
        autoIncrement: c.autoIncrement,
        defaultValue: c.defaultValue ?? '',
        original: { dataType: c.dataType, nullable: c.nullable, defaultValue: c.defaultValue ?? '' }
      }))
    )
    setDroppedIndexes([])
    setNewIndexes([{ name: '', columns: '', unique: false }])
  }, [open, structure])

  const { statements, warnings } = useMemo(
    () => buildAlterStatements(dialect, schema, table, structure, columns, droppedIndexes, newIndexes),
    [dialect, schema, table, structure, columns, droppedIndexes, newIndexes]
  )

  const submit = async (): Promise<void> => {
    if (statements.length === 0) return toast('info', uiText('DbDialogs.NoChanges'))
    setBusy(true)
    try {
      const res = await executeSqlWithConfirm(connectionId, statements, { database })
      if (res.ok) {
        toast('success', uiText('DbDialogs.SchemaUpdatedStatements', res.executed))
        onDone()
        onClose()
      } else {
        toast('error', uiText('DbDialogs.UpdateFailed', res.errors[0]))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('DbDialogs.EditSchema', table)} width={920}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Cancel')}</Button>
          <Button variant="primary" size="md" loading={busy} disabled={statements.length === 0} onClick={() => void submit()}>{uiText('DbDialogs.ApplyChanges')}{statements.length}）</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-[12px]">
            <thead className="bg-panel text-[11px] text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('DbDialogs.ColumnCannotRenameExistingColumns')}</th>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                <th className="px-2 py-1.5 text-center font-medium">{uiText('Common.Nullable')}</th>
                <th className="px-2 py-1.5 text-center font-medium">{uiText('Common.PrimaryKey')}</th>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Default')}</th>
                <th className="w-16 px-2 py-1.5 text-center font-medium">{uiText('Common.Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((c, i) => (
                <tr key={i} className={cn('border-t border-border', c.dropped && 'opacity-50 line-through')}>
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" disabled={!!c.original} value={c.name} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} placeholder={uiText('DbDialogs.NewColumn')} /></td>
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" list={`alter-types-${dialect}`} disabled={!!c.dropped || (!!c.original && dialect === 'sqlite')} value={c.dataType} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, dataType: e.target.value } : x)))} /></td>
                  <td className="px-1.5 py-1 text-center"><input type="checkbox" className="accent-[var(--primary)]" disabled={!!c.dropped || !!c.original} checked={c.nullable} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, nullable: e.target.checked } : x)))} /></td>
                  <td className="px-1.5 py-1 text-center"><input type="checkbox" className="accent-[var(--primary)]" disabled={!!c.dropped} checked={c.primaryKey} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, primaryKey: e.target.checked } : x)))} /></td>
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" disabled={!!c.dropped} value={c.defaultValue} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, defaultValue: e.target.value } : x)))} /></td>
                  <td className="px-1 py-1 text-center">
                    {c.original ? (
                      <button className="text-[11px] text-destructive hover:underline" onClick={() => setColumns(columns.map((x, idx) => (idx === i ? { ...x, dropped: !x.dropped } : x)))}>{c.dropped ? uiText('DbDialogs.Undo') : uiText('Common.Delete')}</button>
                    ) : (
                      <IconButton size="sm" title={uiText('Common.Remove')} onClick={() => setColumns(columns.filter((_, idx) => idx !== i))}><Trash2 size={12} className="text-destructive" /></IconButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id={`alter-types-${dialect}`}>{TYPE_HINTS[dialect].map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <Button variant="outline" size="xs" icon={<Plus size={12} />} onClick={() => setColumns([...columns, { name: '', dataType: TYPE_HINTS[dialect][2], nullable: true, primaryKey: false, autoIncrement: false, defaultValue: '' }])}>
          {uiText('DbDialogs.AddColumn')}</Button>

        <div>
          <div className="mb-1 text-[12px] font-semibold">{uiText('DbDialogs.ExistingIndexes')}</div>
          {structure.indexes.length === 0 ? (
            <div className="text-[12px] text-muted-foreground">{uiText('Common.NoIndexes')}</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {structure.indexes.map((idx) => (
                <label key={idx.name} className={cn('inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11.5px]', droppedIndexes.includes(idx.name) ? 'border-destructive/40 text-destructive line-through' : 'border-border')}>
                  <input type="checkbox" disabled={idx.primary} className="accent-[var(--primary)]" checked={droppedIndexes.includes(idx.name)} onChange={(e) => setDroppedIndexes(e.target.checked ? [...droppedIndexes, idx.name] : droppedIndexes.filter((n) => n !== idx.name))} />
                  {idx.name} ({idx.columns.join(', ')}){idx.unique ? ' UNIQUE' : ''}{idx.primary ? ' PK' : ''}
                </label>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="mb-1 text-[12px] font-semibold">{uiText('DbDialogs.NewIndex')}</div>
          <div className="space-y-1.5">
            {newIndexes.map((idx, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <input className="field-sm w-[180px] font-mono" placeholder={uiText('Common.IndexName')} value={idx.name} onChange={(e) => setNewIndexes(newIndexes.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} />
                <input className="field-sm min-w-0 flex-1 font-mono" placeholder={uiText('DbDialogs.ColumnsCommaSeparated')} value={idx.columns} onChange={(e) => setNewIndexes(newIndexes.map((x, n) => (n === i ? { ...x, columns: e.target.value } : x)))} />
                <label className="flex shrink-0 items-center gap-1 text-[12px]"><input type="checkbox" className="accent-[var(--primary)]" checked={idx.unique} onChange={(e) => setNewIndexes(newIndexes.map((x, n) => (n === i ? { ...x, unique: e.target.checked } : x)))} /> UNIQUE</label>
                <IconButton size="sm" title={uiText('Common.Remove')} onClick={() => setNewIndexes(newIndexes.filter((_, n) => n !== i))}><Trash2 size={12} /></IconButton>
              </div>
            ))}
            <Button variant="outline" size="xs" icon={<Plus size={12} />} onClick={() => setNewIndexes([...newIndexes, { name: '', columns: '', unique: false }])}>{uiText('DbDialogs.AddIndex')}</Button>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[12px] text-amber-700 dark:text-amber-400">
            {warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
          </div>
        )}
        {statements.length > 0 && (
          <div>
            <div className="mb-1 text-[12px] font-semibold">{uiText('DbDialogs.SqlToRun')}</div>
            <pre className="selectable max-h-[180px] overflow-auto rounded-lg border border-border bg-panel p-2.5 font-mono text-[11.5px] leading-relaxed">{statements.join('\n')}</pre>
          </div>
        )}
      </div>
    </Modal>
  )
}
