import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Download, FileUp } from 'lucide-react'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, cn, errMsg, fmtDuration } from '../../lib/utils'
import { Button, Field, Input, Modal, Select } from '../ui'

// ------------------------------ Dump / Restore ------------------------------

export function DumpRestoreModal({ open, mode, defaultConnectionId, onClose }: { open: boolean; mode: 'dump' | 'restore'; defaultConnectionId?: string; onClose: () => void }): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const dbConns = connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const [connectionId, setConnectionId] = useState(defaultConnectionId ?? '')
  const [databases, setDatabases] = useState<string[]>([])
  const [database, setDatabase] = useState('')
  const [tables, setTables] = useState('')
  const [includeStructure, setIncludeStructure] = useState(true)
  const [includeData, setIncludeData] = useState(true)
  const [maxRows, setMaxRows] = useState('5000')
  const [filePath, setFilePath] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')

  useEffect(() => {
    if (!open) return
    const init = defaultConnectionId || dbConns[0]?.id || ''
    setConnectionId(init)
    setDatabase('')
    setTables('')
    setIncludeStructure(true)
    setIncludeData(true)
    setMaxRows('5000')
    setFilePath('')
    setResult('')
    void loadDbs(init)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode])

  const loadDbs = async (id: string): Promise<void> => {
    setDatabases([])
    setDatabase('')
    if (!id) return
    const c = connections.find((x) => x.id === id)
    if (!c || c.kind === 'sqlite') return
    try {
      const list = await api.db.listDatabases(id)
      setDatabases(list)
      if (c.config.database && list.includes(c.config.database)) setDatabase(c.config.database)
      else if (list.length > 0) setDatabase(list[0])
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const run = async (): Promise<void> => {
    if (!connectionId) return toast('warning', uiText('DbDialogs.SelectAConnection'))
    setBusy(true)
    setResult('')
    try {
      if (mode === 'dump') {
        const res = await api.db.dumpToFile({
          connectionId,
          database: database || undefined,
          tables: tables.split(',').map((s) => s.trim()).filter(Boolean),
          includeStructure,
          includeData,
          maxRowsPerTable: Math.max(1, Number(maxRows) || 5000)
        })
        if (!res) return
        setResult(uiText('DbDialogs.ExportedTablesStatementsKb', res.path, res.tables, res.statements, (res.bytes / 1024).toFixed(1), fmtDuration(res.durationMs), res.warnings.length ? '\n⚠ ' + res.warnings.join('\n⚠ ') : ''))
        toast('success', uiText('DbDialogs.SqlDumpExported'))
      } else {
        if (!filePath) return toast('warning', uiText('DbDialogs.SelectASqlFile'))
        const res = await api.db.restoreFromFile({ connectionId, database: database || undefined, filePath })
        if (!res) return
        setResult(uiText('DbDialogs.RestoredSucceeded', res.ok ? '✓' : '✕', res.statements, res.failed ? uiText('DbDialogs.Failed', res.failed) : '', fmtDuration(res.durationMs), res.errors.length ? '\n' + res.errors.slice(0, 8).join('\n') : ''))
        toast(res.ok ? 'success' : 'error', res.ok ? uiText('DbDialogs.SqlFileExecuted') : uiText('DbDialogs.StatementsFailed', res.failed))
      }
    } catch (e) {
      setResult('✕ ' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const pickRestoreFile = async (): Promise<void> => {
    const path = await api.dialog.pickFile({ title: uiText('DbDialogs.SelectSqlFile'), filters: [{ name: 'SQL', extensions: ['sql', 'txt'] }] })
    if (path) setFilePath(path)
  }

  return (
    <Modal open={open} onClose={onClose} title={mode === 'dump' ? uiText('Common.ExportSqlDump') : uiText('Common.RestoreSqlFile')} width={620}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
          <Button variant="primary" size="md" loading={busy} icon={mode === 'dump' ? <Download size={14} /> : <FileUp size={14} />} onClick={() => void run()}>
            {mode === 'dump' ? uiText('Common.Export') : uiText('DbDialogs.Restore')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={uiText('Common.DatabaseConnections')} required>
            <Select value={connectionId} onChange={(e) => { setConnectionId(e.target.value); void loadDbs(e.target.value) }}>
              <option value="">{uiText('DbDialogs.SelectConnection')}</option>
              {dbConns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
            </Select>
          </Field>
          <Field label={uiText('Common.Database')} hint={databases.length === 0 ? uiText('DbDialogs.SqliteDefaultDatabase') : undefined}>
            {databases.length > 0 ? (
              <Select value={database} onChange={(e) => setDatabase(e.target.value)}>
                <option value="">{uiText('Common.DefaultDatabase')}</option>
                {databases.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            ) : (
              <Input disabled value={uiText('DbDialogs.DefaultDatabase')} />
            )}
          </Field>
        </div>
        {mode === 'dump' ? (
          <>
            <Field label={uiText('DbDialogs.TablesCommaSeparatedBlankForAll')} hint={uiText('DbDialogs.ExportLargeSchemasInBatches')}>
              <Input mono value={tables} onChange={(e) => setTables(e.target.value)} placeholder="users, orders" />
            </Field>
            <div className="flex flex-wrap gap-4 text-[12px]">
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={includeStructure} onChange={(e) => setIncludeStructure(e.target.checked)} />  {uiText('DbDialogs.ExportSchemaDdl')}</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={includeData} onChange={(e) => setIncludeData(e.target.checked)} />  {uiText('DbDialogs.ExportDataInsert')}</label>
            </div>
            {includeData && (
              <Field label={uiText('DbDialogs.RowLimitPerTable')} hint={uiText('DbDialogs.LargeLimitsMayProduceVeryLarge')}>
                <Input className="h-7 w-[140px]" type="number" min={1} value={maxRows} onChange={(e) => setMaxRows(e.target.value)} />
              </Field>
            )}
            <div className="text-[11.5px] text-muted-foreground">{uiText('DbDialogs.ExportSqlDdlAndInsertFor')}</div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" icon={<FileUp size={13} />} onClick={() => void pickRestoreFile()}>{uiText('DbDialogs.SelectSqlFile')}</Button>
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">{filePath || uiText('DbDialogs.NoFileSelected')}</span>
            </div>
            <div className="text-[11.5px] text-muted-foreground">{uiText('DbDialogs.StatementsRunIndividuallyVerifyTheDestination')}</div>
          </>
        )}
        {result && <pre className={cn('selectable whitespace-pre-wrap break-all rounded-lg border p-2.5 text-[12px]', result.startsWith('✓') ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400' : 'border-destructive/30 bg-destructive/8 text-destructive')}>{result}</pre>}
      </div>
    </Modal>
  )
}
