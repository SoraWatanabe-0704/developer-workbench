import { uiText } from '../../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { DbDialect } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { Button, Field, IconButton, Input, Modal } from '../ui'
import { executeSqlWithConfirm } from '../../lib/sqlRun'
import { type ColumnDef, generateCreateTableSql, TYPE_HINTS } from './tableSql'

// ------------------------------ 新建表 ------------------------------

export function CreateTableModal({ open, connectionId, database, schema, onClose, onDone }: {
  open: boolean
  connectionId: string
  database?: string
  schema?: string
  onClose: () => void
  onDone?: (table: string) => void
}): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const conn = connections.find((c) => c.id === connectionId)
  const dialect: DbDialect = (conn?.kind && (DB_KINDS as readonly string[]).includes(conn.kind) ? conn.kind : 'mysql') as DbDialect
  const [table, setTable] = useState('')
  const [columns, setColumns] = useState<ColumnDef[]>([{ name: 'id', dataType: 'INT', nullable: false, primaryKey: true, autoIncrement: true, defaultValue: '' }, { name: '', dataType: 'VARCHAR(255)', nullable: true, primaryKey: false, autoIncrement: false, defaultValue: '' }])
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState('')

  useEffect(() => {
    if (open) {
      setTable('')
      setColumns([
        { name: 'id', dataType: dialect === 'postgres' ? 'INTEGER' : dialect === 'sqlite' ? 'INTEGER' : 'INT', nullable: false, primaryKey: true, autoIncrement: true, defaultValue: '' },
        { name: '', dataType: TYPE_HINTS[dialect][2], nullable: true, primaryKey: false, autoIncrement: false, defaultValue: '' }
      ])
      setPreview('')
    }
  }, [open, dialect])

  const validColumns = columns.filter((c) => c.name.trim())
  const sql = useMemo(() => (table.trim() && validColumns.length ? generateCreateTableSql(dialect, schema, table.trim(), validColumns) : ''), [dialect, schema, table, validColumns])

  const submit = async (): Promise<void> => {
    if (!table.trim()) return toast('warning', uiText('DbDialogs.EnterTableName'))
    if (validColumns.length === 0) return toast('warning', uiText('DbDialogs.DefineAtLeastOneColumn'))
    if (new Set(validColumns.map((c) => c.name.trim())).size !== validColumns.length) return toast('warning', uiText('DbDialogs.DuplicateColumnName'))
    setBusy(true)
    try {
      const res = await executeSqlWithConfirm(connectionId, [sql], { database })
      if (res.ok) {
        toast('success', uiText('DbDialogs.CreatedTable', table.trim()))
        onDone?.(table.trim())
        onClose()
      } else {
        toast('error', uiText('Common.CreateFailed') + res.errors.join('; '))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('DbDialogs.NewTable', database ? ` · ${database}` : '')} width={860}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Cancel')}</Button>
          <Button variant="outline" size="md" onClick={() => setPreview(preview ? '' : sql)}>{uiText('DbDialogs.PreviewSql')}</Button>
          <Button variant="primary" size="md" loading={busy} onClick={() => void submit()}>{uiText('DbDialogs.CreateTable')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={uiText('DbDialogs.TableName')} required>
          <Input autoFocus mono value={table} onChange={(e) => setTable(e.target.value)} placeholder={uiText('DbDialogs.EGUsers')} />
        </Field>
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-[12px]">
            <thead className="bg-panel text-[11px] text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Column')}</th>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                <th className="px-2 py-1.5 text-center font-medium">{uiText('Common.Nullable')}</th>
                <th className="px-2 py-1.5 text-center font-medium">{uiText('Common.PrimaryKey')}</th>
                <th className="px-2 py-1.5 text-center font-medium">{uiText('DbDialogs.AutoIncrement')}</th>
                <th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Default')}</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {columns.map((c, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" value={c.name} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} placeholder={uiText('Common.Column')} /></td>
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" list={`types-${dialect}`} value={c.dataType} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, dataType: e.target.value } : x)))} /></td>
                  <td className="px-1.5 py-1 text-center"><input type="checkbox" className="accent-[var(--primary)]" checked={c.nullable} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, nullable: e.target.checked } : x)))} /></td>
                  <td className="px-1.5 py-1 text-center"><input type="checkbox" className="accent-[var(--primary)]" checked={c.primaryKey} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, primaryKey: e.target.checked, nullable: e.target.checked ? false : x.nullable } : x)))} /></td>
                  <td className="px-1.5 py-1 text-center"><input type="checkbox" className="accent-[var(--primary)]" checked={c.autoIncrement} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, autoIncrement: e.target.checked } : x)))} /></td>
                  <td className="px-1.5 py-1"><input className="field-sm w-full font-mono" value={c.defaultValue} onChange={(e) => setColumns(columns.map((x, idx) => (idx === i ? { ...x, defaultValue: e.target.value } : x)))} placeholder={uiText('DbDialogs.EGXCurrentTimestamp')} /></td>
                  <td className="px-1 py-1 text-center"><IconButton size="sm" title={uiText('DbDialogs.DeleteColumn')} onClick={() => setColumns(columns.filter((_, idx) => idx !== i))}><Trash2 size={12} className="text-destructive" /></IconButton></td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id={`types-${dialect}`}>{TYPE_HINTS[dialect].map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <Button variant="outline" size="xs" icon={<Plus size={12} />} onClick={() => setColumns([...columns, { name: '', dataType: TYPE_HINTS[dialect][2], nullable: true, primaryKey: false, autoIncrement: false, defaultValue: '' }])}>
          {uiText('DbDialogs.AddColumn')}</Button>
        {(preview || sql) && (
          <pre className="selectable max-h-[180px] overflow-auto rounded-lg border border-border bg-panel p-2.5 font-mono text-[11.5px] leading-relaxed">{preview || sql}</pre>
        )}
      </div>
    </Modal>
  )
}
