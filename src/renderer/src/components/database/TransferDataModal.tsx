import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, cn, errMsg, fmtDuration } from '../../lib/utils'
import { Button, Field, Input, Modal, Select } from '../ui'

// ------------------------------ 跨连接数据传输 ------------------------------

export function TransferDataModal({ open, source, onClose, onDone }: {
  open: boolean
  source: { connectionId: string; database?: string; schema?: string; table: string }
  onClose: () => void
  onDone?: () => void
}): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const dbConns = connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const srcConn = connections.find((c) => c.id === source.connectionId)
  const [targetConnId, setTargetConnId] = useState('')
  const [databases, setDatabases] = useState<string[]>([])
  const [targetDatabase, setTargetDatabase] = useState('')
  const [targetTable, setTargetTable] = useState(source.table)
  const [createIfNotExists, setCreateIfNotExists] = useState(true)
  const [truncateFirst, setTruncateFirst] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string>('')

  useEffect(() => {
    if (!open) return
    setTargetConnId('')
    setDatabases([])
    setTargetDatabase('')
    setTargetTable(source.table)
    setCreateIfNotExists(true)
    setTruncateFirst(false)
    setResult('')
  }, [open, source.table])

  const loadTarget = async (id: string): Promise<void> => {
    setTargetConnId(id)
    setResult('')
    if (!id) return setDatabases([])
    const c = connections.find((x) => x.id === id)
    if (c?.kind === 'sqlite') {
      setDatabases([])
      setTargetDatabase('')
      return
    }
    try {
      const list = await api.db.listDatabases(id)
      setDatabases(list)
      setTargetDatabase(c?.config.database && list.includes(c.config.database) ? c.config.database : (list[0] ?? ''))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const submit = async (): Promise<void> => {
    if (!targetConnId) return toast('warning', uiText('DbDialogs.SelectADestination'))
    if (!targetTable.trim()) return toast('warning', uiText('DbDialogs.EnterDestinationTable'))
    setBusy(true)
    setResult('')
    try {
      const res = await api.db.transferData({
        source,
        target: { connectionId: targetConnId, database: targetDatabase || undefined, table: targetTable.trim() },
        createIfNotExists,
        truncateFirst
      })
      if (res.ok) {
        setResult(uiText('DbDialogs.TransferredRowsTo', res.copiedRows, res.targetTable, res.created ? uiText('DbDialogs.CreatedDestinationTable') : '', fmtDuration(res.durationMs)))
        toast('success', uiText('DbDialogs.TransferredRows', res.copiedRows))
        onDone?.()
      } else {
        setResult(uiText('DbDialogs.TransferFailedAfterRows', res.copiedRows, res.error))
        toast('error', res.error || uiText('DbDialogs.TransferFailed'))
      }
    } catch (e) {
      setResult('✕ ' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('DbDialogs.TransferBetweenConnections')} width={620}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
          <Button variant="primary" size="md" loading={busy} icon={<ArrowRightLeft size={14} />} onClick={() => void submit()}>{uiText('DbDialogs.StartTransfer')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg border border-border bg-panel p-3 text-[12.5px]">
          <div className="text-[11px] text-muted-foreground">{uiText('DbDialogs.SourceTable')}</div>
          <div className="mt-0.5 font-mono">{srcConn?.name ?? source.connectionId} / {source.database ? source.database + '.' : ''}{source.table}</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={uiText('DbDialogs.Destination')} required>
            <Select value={targetConnId} onChange={(e) => void loadTarget(e.target.value)}>
              <option value="">{uiText('DbDialogs.SelectDestination')}</option>
              {dbConns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
            </Select>
          </Field>
          <Field label={uiText('DbDialogs.DestinationDatabase')}>
            {databases.length > 0 ? (
              <Select value={targetDatabase} onChange={(e) => setTargetDatabase(e.target.value)}>
                {databases.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            ) : (
              <Input disabled value={targetDatabase || uiText('DbDialogs.DefaultDatabaseSqliteFile')} />
            )}
          </Field>
        </div>
        <Field label={uiText('DbDialogs.DestinationTable2')} required>
          <Input mono value={targetTable} onChange={(e) => setTargetTable(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-4 text-[12px]">
          <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={createIfNotExists} onChange={(e) => setCreateIfNotExists(e.target.checked)} />  {uiText('DbDialogs.CreateMissingDestinationTableWithMatching')}</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={truncateFirst} onChange={(e) => setTruncateFirst(e.target.checked)} />  {uiText('DbDialogs.ClearDestinationBeforeTransfer')}</label>
        </div>
        <div className="text-[11.5px] text-muted-foreground">{uiText('DbDialogs.MatchColumnsByNameAndWrite')}</div>
        {result && <div className={cn('rounded-lg border p-2.5 text-[12px]', result.startsWith('✓') ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400' : 'border-destructive/30 bg-destructive/8 text-destructive')}>{result}</div>}
      </div>
    </Modal>
  )
}
