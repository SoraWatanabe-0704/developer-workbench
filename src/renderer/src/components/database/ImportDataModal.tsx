import { uiText } from '../../lib/i18n'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Upload } from 'lucide-react'
import type { DbDialect, TableStructure } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg } from '../../lib/utils'
import { Button, Modal, Select } from '../ui'
import { executeSqlWithConfirm } from '../../lib/sqlRun'
import { parseCsv } from './parseCsv'

export function ImportDataModal({ open, connectionId, database, schema, table, structure, onClose, onDone }: {
  open: boolean
  connectionId: string
  database?: string
  schema?: string
  table: string
  structure: TableStructure | null
  onClose: () => void
  onDone: () => void
}): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const conn = connections.find((c) => c.id === connectionId)
  const dialect: DbDialect = (conn?.kind && (DB_KINDS as readonly string[]).includes(conn.kind) ? conn.kind : 'mysql') as DbDialect
  const tableColumns = useMemo(() => structure?.columns.map((c) => c.name) ?? [], [structure])
  const [filePath, setFilePath] = useState('')
  const [format, setFormat] = useState<'csv' | 'json' | 'sql'>('csv')
  const [hasHeader, setHasHeader] = useState(true)
  const [truncateFirst, setTruncateFirst] = useState(false)
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<unknown[][]>([])
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [parseError, setParseError] = useState('')

  useEffect(() => {
    if (!open) return
    setFilePath('')
    setFormat('csv')
    setHasHeader(true)
    setTruncateFirst(false)
    setHeaders([])
    setRows([])
    setMapping({})
    setParseError('')
  }, [open])

  const parse = useCallback(
    (path: string, fmt: 'csv' | 'json' | 'sql', header: boolean): void => {
      setParseError('')
      void api.file
        .readText(path)
        .then((text) => {
          if (fmt === 'csv') {
            const all = parseCsv(text)
            if (all.length === 0) throw new Error(uiText('DbDialogs.EmptyCsv'))
            const hdr = header ? all[0].map((h, i) => h.trim() || `col_${i + 1}`) : (all[0] ?? []).map((_, i) => tableColumns[i] ?? `col_${i + 1}`)
            const data = header ? all.slice(1) : all
            setHeaders(hdr)
            setRows(data)
            const map: Record<string, string> = {}
            hdr.forEach((h) => {
              const m = tableColumns.find((c) => c.toLowerCase() === h.toLowerCase())
              if (m) map[h] = m
            })
            setMapping(map)
          } else if (fmt === 'json') {
            const parsed = JSON.parse(text) as unknown
            const arr = Array.isArray(parsed) ? parsed : [parsed]
            if (arr.length === 0) throw new Error(uiText('DbDialogs.EmptyJsonArray'))
            let cols: string[]
            if (arr.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
              cols = [...new Set(arr.flatMap((r) => Object.keys(r as Record<string, unknown>)))]
              setHeaders(cols)
              setRows(arr.map((r) => cols.map((c) => (r as Record<string, unknown>)[c])))
              const map: Record<string, string> = {}
              cols.forEach((h) => {
                const m = tableColumns.find((c) => c.toLowerCase() === h.toLowerCase())
                if (m) map[h] = m
              })
              setMapping(map)
            } else if (arr.every((r) => Array.isArray(r))) {
              cols = (arr[0] as unknown[]).map((_, i) => tableColumns[i] ?? `col_${i + 1}`)
              setHeaders(cols)
              setRows(arr as unknown[][])
              const map: Record<string, string> = {}
              cols.forEach((h) => {
                const m = tableColumns.find((c) => c.toLowerCase() === h.toLowerCase())
                if (m) map[h] = m
              })
              setMapping(map)
            } else {
              throw new Error(uiText('DbDialogs.ExpectedAnArrayOfObjectsOr'))
            }
          } else {
            setHeaders([])
            setRows([])
          }
        })
        .catch((e) => setParseError(errMsg(e)))
    },
    [tableColumns]
  )

  const pickFile = async (): Promise<void> => {
    const filters = format === 'csv' ? [{ name: 'CSV', extensions: ['csv', 'tsv', 'txt'] }] : format === 'json' ? [{ name: 'JSON', extensions: ['json'] }] : [{ name: 'SQL', extensions: ['sql', 'txt'] }]
    const path = await api.dialog.pickFile({ title: uiText('DbDialogs.SelectFileToImport'), filters })
    if (!path) return
    const ext = path.toLowerCase().split('.').pop() ?? ''
    const fmt: 'csv' | 'json' | 'sql' = ext === 'json' ? 'json' : ext === 'sql' ? 'sql' : 'csv'
    setFormat(fmt)
    setFilePath(path)
    if (fmt !== 'sql') parse(path, fmt, hasHeader)
  }

  const mappedColumns = headers.filter((h) => mapping[h])
  const targetColumns = mappedColumns.map((h) => mapping[h])

  const submit = async (): Promise<void> => {
    if (!filePath) return toast('warning', uiText('DbDialogs.SelectAFileFirst'))
    setBusy(true)
    try {
      if (format === 'sql') {
        const text = await api.file.readText(filePath)
        const stmts = text.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean)
        const res = await executeSqlWithConfirm(connectionId, stmts, { database })
        if (res.ok) {
          toast('success', uiText('DbDialogs.RanSqlStatements', res.executed))
          onDone()
          onClose()
        } else toast('error', uiText('Common.ExecutionFailed') + res.errors[0])
        return
      }
      if (mappedColumns.length === 0) return toast('warning', uiText('DbDialogs.MapAtLeastOneColumn'))
      const colIdx = mappedColumns.map((h) => headers.indexOf(h))
      const payload = rows.map((r) => colIdx.map((i) => {
        const v = r[i]
        return v === undefined ? null : v
      }))
      const res = await api.db.importRows({ connectionId, database, schema, table, columns: targetColumns, rows: payload, truncateFirst })
      if (res.failed > 0) {
        toast('error', uiText('DbDialogs.ImportFinishedWithFailedRows', res.failed, res.errors[0] ?? ''))
      } else {
        toast('success', uiText('DbDialogs.ImportedRows', res.inserted))
      }
      if (res.inserted > 0) {
        onDone()
        if (res.failed === 0) onClose()
      }
    } catch (e) {
      toast('error', uiText('Common.ImportFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('DbDialogs.ImportData', table)} width={720}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Cancel')}</Button>
          <Button variant="primary" size="md" loading={busy} disabled={!filePath || (format !== 'sql' && rows.length === 0)} onClick={() => void submit()}>
            {format === 'sql' ? uiText('DbDialogs.RunSql') : uiText('DbDialogs.Import', rows.length ? uiText('DbDialogs.Rows', rows.length) : '')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" icon={<Upload size={13} />} onClick={() => void pickFile()}>{uiText('DbDialogs.SelectCsvJsonOrSql')}</Button>
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">{filePath || uiText('DbDialogs.NoFileSelected')}</span>
        </div>
        {format !== 'sql' && (
          <>
            <div className="flex items-center gap-3 text-[12px]">
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={hasHeader} onChange={(e) => { setHasHeader(e.target.checked); if (filePath) parse(filePath, format, e.target.checked) }} />  {uiText('DbDialogs.FirstRowContainsHeaders')}</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={truncateFirst} onChange={(e) => setTruncateFirst(e.target.checked)} />  {uiText('DbDialogs.ClearDestinationBeforeImport')}</label>
              <span className="ml-auto text-muted-foreground">{uiText('DbDialogs.DestinationTable')} {tableColumns.length}  {uiText('DbDialogs.Columns')} {dialect}</span>
            </div>
            {parseError && <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-2 text-[12px] text-destructive">{parseError}</div>}
            {headers.length > 0 && (
              <div className="max-h-[200px] overflow-auto rounded-lg border border-border">
                <table className="w-full text-[12px]">
                  <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2 py-1.5 text-left font-medium">{uiText('DbDialogs.FileColumn')}</th><th className="px-2 py-1.5 text-left font-medium">{uiText('DbDialogs.TableColumn')}</th><th className="px-2 py-1.5 text-left font-medium">{uiText('DbDialogs.Sample')}</th></tr></thead>
                  <tbody>
                    {headers.map((h, i) => (
                      <tr key={h + i} className="border-t border-border">
                        <td className="px-2 py-1 font-mono">{h}</td>
                        <td className="px-2 py-1">
                          <Select className="h-6 w-[180px] text-[11.5px]" value={mapping[h] ?? ''} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}>
                            <option value="">{uiText('DbDialogs.SkipColumn')}</option>
                            {tableColumns.map((c) => <option key={c} value={c}>{c}</option>)}
                          </Select>
                        </td>
                        <td className="max-w-[220px] truncate px-2 py-1 font-mono text-[11px] text-muted-foreground">{String(rows[0]?.[i] ?? '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > 0 && <div className="text-[11.5px] text-muted-foreground">{uiText('DbDialogs.Preview')} {rows.length}  {uiText('DbDialogs.RowsMapped')} {mappedColumns.length}  {uiText('DbDialogs.Columns2')}<code>{targetColumns.join(', ')}</code>）</div>}
          </>
        )}
        {format === 'sql' && filePath && <div className="rounded-lg border border-border bg-panel p-2.5 text-[12px] text-muted-foreground">{uiText('DbDialogs.StatementsRunIndividuallyReviewAllWrites')}</div>}
      </div>
    </Modal>
  )
}
