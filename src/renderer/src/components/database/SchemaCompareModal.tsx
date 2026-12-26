import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { GitCompare, Table2 } from 'lucide-react'
import type { SchemaDiffResult } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg, fmtTime } from '../../lib/utils'
import { Badge, Button, Empty, Modal, Select } from '../ui'

// ------------------------------ Schema 对比 ------------------------------

export function SchemaCompareModal({ open, defaultConnectionId, onClose }: { open: boolean; defaultConnectionId?: string; onClose: () => void }): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const dbConns = connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const [aConn, setAConn] = useState(defaultConnectionId ?? '')
  const [bConn, setBConn] = useState('')
  const [aDbs, setADbs] = useState<string[]>([])
  const [bDbs, setBDbs] = useState<string[]>([])
  const [aDb, setADb] = useState('')
  const [bDb, setBDb] = useState('')
  const [busy, setBusy] = useState(false)
  const [diff, setDiff] = useState<SchemaDiffResult | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const loadDbs = async (id: string, setter: (v: string[]) => void, dbSetter: (v: string) => void): Promise<void> => {
    setter([])
    dbSetter('')
    if (!id) return
    const c = connections.find((x) => x.id === id)
    if (c?.kind === 'sqlite') return
    try {
      const list = await api.db.listDatabases(id)
      setter(list)
      if (c?.config.database && list.includes(c.config.database)) dbSetter(c.config.database)
      else if (list.length > 0) dbSetter(list[0])
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    if (!open) return
    setDiff(null)
    const init = defaultConnectionId || dbConns[0]?.id || ''
    setAConn(init)
    setBConn('')
    void loadDbs(init, setADbs, setADb)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const run = async (): Promise<void> => {
    if (!aConn || !bConn) return toast('warning', uiText('DbDialogs.SelectTwoConnections'))
    setBusy(true)
    try {
      const res = await api.db.compareSchema({ a: { connectionId: aConn, database: aDb || undefined }, b: { connectionId: bConn, database: bDb || undefined } })
      setDiff(res)
    } catch (e) {
      toast('error', uiText('DbDialogs.ComparisonFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const statusBadge = (s: string): React.JSX.Element =>
    s === 'same' ? <Badge color="green">{uiText('DbDialogs.Identical')}</Badge> : s === 'different' ? <Badge color="amber">{uiText('DbDialogs.Different')}</Badge> : s === 'onlyA' ? <Badge color="blue">{uiText('DbDialogs.AOnly')}</Badge> : <Badge color="purple">{uiText('DbDialogs.BOnly')}</Badge>

  return (
    <Modal open={open} onClose={onClose} title={uiText('Common.CompareSchemas')} width={900}
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
          <Button variant="primary" size="md" loading={busy} icon={<GitCompare size={14} />} onClick={() => void run()}>{uiText('DbDialogs.Compare')}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {([['A', aConn, setAConn, aDbs, aDb, setADb, setADbs], ['B', bConn, setBConn, bDbs, bDb, setBDb, setBDbs]] as const).map(([label, cid, setCid, dbs, db, setDb, setDbs]) => (
            <div key={label} className="rounded-lg border border-border p-3">
              <div className="mb-2 text-[12px] font-semibold">{uiText('Common.Connect')} {label}</div>
              <div className="space-y-2">
                <Select value={cid} onChange={(e) => { setCid(e.target.value); void loadDbs(e.target.value, setDbs as (v: string[]) => void, setDb as (v: string) => void) }}>
                  <option value="">{uiText('DbDialogs.SelectConnection')}</option>
                  {dbConns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
                </Select>
                {dbs.length > 0 && (
                  <Select value={db} onChange={(e) => setDb(e.target.value)}>
                    <option value="">{uiText('Common.DefaultDatabase')}</option>
                    {dbs.map((d) => <option key={d} value={d}>{d}</option>)}
                  </Select>
                )}
              </div>
            </div>
          ))}
        </div>
        {diff && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <Badge color="green">{uiText('DbDialogs.Identical')} {diff.summary.same}</Badge>
              <Badge color="amber">{uiText('DbDialogs.Different')} {diff.summary.different}</Badge>
              <Badge color="blue">{uiText('DbDialogs.AOnly')} {diff.summary.onlyA}</Badge>
              <Badge color="purple">{uiText('DbDialogs.BOnly')} {diff.summary.onlyB}</Badge>
              <span className="ml-auto text-muted-foreground">{uiText('DbDialogs.GeneratedAt')} {fmtTime(diff.generatedAt)}</span>
            </div>
            <div className="max-h-[360px] space-y-1.5 overflow-auto">
              {diff.tables.length === 0 && <Empty title={uiText('DbDialogs.NoTablesOnEitherSide')} />}
              {diff.tables.filter((t) => t.status !== 'same').map((t) => (
                <div key={t.name} className="rounded-lg border border-border bg-card">
                  <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-muted/40" onClick={() => setExpanded({ ...expanded, [t.name]: !expanded[t.name] })}>
                    <Table2 size={13} className="text-teal-600" />
                    <span className="font-mono font-medium">{t.name}</span>
                    {statusBadge(t.status)}
                    <span className="ml-auto text-[11px] text-muted-foreground">{expanded[t.name] ? uiText('Common.Collapse') : uiText('DbDialogs.DifferingColumns', t.columns.filter((c) => c.status !== 'same').length)}</span>
                  </button>
                  {expanded[t.name] && (
                    <div className="border-t border-border px-3 py-2">
                      <table className="w-full text-[11.5px]">
                        <thead className="text-muted-foreground"><tr><th className="py-1 text-left font-medium">{uiText('Common.Columns3')}</th><th className="py-1 text-left font-medium">{uiText('Common.Status')}</th><th className="py-1 text-left font-medium">A</th><th className="py-1 text-left font-medium">B</th></tr></thead>
                        <tbody>
                          {t.columns.map((c) => (
                            <tr key={c.name} className="border-t border-border/60">
                              <td className="py-1 font-mono">{c.name}</td>
                              <td className="py-1">{statusBadge(c.status)}</td>
                              <td className="py-1 font-mono text-muted-foreground">{c.a ?? '—'}</td>
                              <td className="py-1 font-mono text-muted-foreground">{c.b ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(t.indexesOnlyA.length > 0 || t.indexesOnlyB.length > 0) && (
                        <div className="mt-2 flex flex-wrap gap-2 text-[11.5px]">
                          {t.indexesOnlyA.length > 0 && <span className="text-blue-600">{uiText('DbDialogs.IndexesOnlyInA')}{t.indexesOnlyA.join(', ')}</span>}
                          {t.indexesOnlyB.length > 0 && <span className="text-purple-600">{uiText('DbDialogs.IndexesOnlyInB')}{t.indexesOnlyB.join(', ')}</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {diff.tables.length > 0 && diff.tables.every((t) => t.status === 'same') && <div className="py-4 text-center text-[12.5px] text-emerald-600">{uiText('DbDialogs.SchemasMatch')}</div>}
              {diff.tables.some((t) => t.status === 'same') && <div className="pt-1 text-[11.5px] text-muted-foreground">{uiText('DbDialogs.Also')} {diff.summary.same}  {uiText('DbDialogs.IdenticalTablesCollapsed')}</div>}
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
