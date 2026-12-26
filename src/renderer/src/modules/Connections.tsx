import { studio } from '../studio/state'
import { tr } from '../lib/dbText'
import { uiText } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { Copy, Download, Eye, EyeOff, Pencil, PlugZap, Plus, Search, Star, Trash2, Upload } from 'lucide-react'
import { CONNECTION_KIND_META, type Connection, type ConnectionKind, type ConnectionTestResult } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, connectionSubtitle, errMsg, fmtTime, KIND_COLORS, relativeTime } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Input, Modal, Select } from '../components/ui'
import { EnvImport } from '../components/EnvImport'
import { ConnectionModal } from '../components/ConnectionModal'

const KINDS = Object.keys(CONNECTION_KIND_META) as ConnectionKind[]

export function Connections(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const envOf = useApp((s) => s.envOf)

  const [keyword, setKeyword] = useState('')
  const [kindFilter, setKindFilter] = useState('')
  const [envFilter, setEnvFilter] = useState('')
  const [modal, setModal] = useState<{ open: boolean; kind: ConnectionKind; editId?: string }>({ open: false, kind: 'mysql' })
  const [testing, setTesting] = useState<Record<string, boolean>>({})
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({})
  const [ioOpen, setIoOpen] = useState(false)
  const [ioSecrets, setIoSecrets] = useState(false)
  const [ioText, setIoText] = useState('')
  const [importText, setImportText] = useState('')

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return connections.filter((c) => {
      if (kindFilter && c.kind !== kindFilter) return false
      if (envFilter && c.environmentId !== envFilter) return false
      if (!kw) return true
      return `${c.name} ${c.group} ${c.remark} ${connectionSubtitle(c)}`.toLowerCase().includes(kw)
    })
  }, [connections, keyword, kindFilter, envFilter])

  const doTest = async (c: Connection): Promise<void> => {
    setTesting((t) => ({ ...t, [c.id]: true }))
    try {
      const res = await api.connections.test({ id: c.id, kind: c.kind, name: c.name, config: c.config })
      setTestResults((r) => ({ ...r, [c.id]: res }))
      if (res.ok) toast('success', uiText('Connections.ConnectedTo', c.name, res.serverVersion ? `（${res.serverVersion}）` : ''))
      else toast('error', uiText('Connections.Failed', c.name, res.message || res.detail || uiText('ApiClient.UnknownError')))
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setTesting((t) => ({ ...t, [c.id]: false }))
    }
  }

  const doDuplicate = async (c: Connection): Promise<void> => {
    try {
      await api.connections.duplicate(c.id)
      await refreshConnections()
      toast('success', uiText('Connections.CopiedAsCopy', c.name))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const doRemove = async (c: Connection): Promise<void> => {
    const ok = await confirm({
      title: uiText('Common.DeleteConnection'),
      message: uiText('MiscSidebar.DeleteConnection', c.name),
      details: [uiText('Connections.ThisPermanentlyDeletesTheConfigurationAnd'), uiText('Connections.YouMayNeedToReopenRelated'), ...(c.kind === 'ssh' ? [uiText('Forward.cascade')] : [])],
      tone: 'danger',
      confirmLabel: uiText('Common.DeleteConnection'),
      requireCheck: uiText('Connections.DeleteThisConnectionAndItsSaved')
    })
    if (!ok) return
    try {
      await api.connections.remove(c.id)
      await refreshConnections()
      toast('success', uiText('Common.ConnectionDeleted'))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const toggleFav = async (c: Connection): Promise<void> => {
    try {
      await api.connections.setFavorite(c.id, !c.favorite)
      await refreshConnections()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const doExport = async (): Promise<void> => {
    try {
      const text = await api.connections.exportJSON(ioSecrets)
      setIoText(text)
      toast('success', uiText('Connections.GeneratedCharactersCopyOrSaveAs', text.length))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const saveExportFile = async (): Promise<void> => {
    try {
      const p = await api.dialog.pickSavePath('workbench-connections.json', [{ name: 'JSON', extensions: ['json'] }])
      if (!p) return
      await api.file.writeText(p, ioText)
      toast('success', uiText('Common.ExportedTo', p))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const doImport = async (text: string): Promise<void> => {
    try {
      const n = await api.connections.importJSON(text)
      await refreshConnections()
      toast('success', uiText('Common.ImportedConnections', n))
      setIoOpen(false)
      setImportText('')
    } catch (e) {
      toast('error', uiText('Common.ImportFailed') + errMsg(e))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="management-bar flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-panel px-4 py-1.5">
        <PlugZap size={16} className="shrink-0 text-primary" />
        <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold">{uiText('MiscSidebar.Connections')}</span>
        <Badge color="gray" className="shrink-0 whitespace-nowrap">{connections.length}  {uiText('Connections.Connections')}</Badge>
        <div className="mx-1 h-5 w-px shrink-0 bg-border" />
        <div className="relative w-[200px] shrink-0">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input className="field-sm w-full pl-7 text-[12px]" placeholder={uiText('Connections.SearchNameHostOrGroup')} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        </div>
        <div className="w-[120px] shrink-0">
          <Select className="h-7 w-full text-[12px]" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">{uiText('Connections.AllTypes')}</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>{CONNECTION_KIND_META[k].label}</option>
            ))}
          </Select>
        </div>
        <div className="w-[120px] shrink-0">
          <Select className="h-7 w-full text-[12px]" value={envFilter} onChange={(e) => setEnvFilter(e.target.value)}>
            <option value="">{uiText('Connections.AllEnvironments')}</option>
            {environments.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </Select>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" onClick={() => studio('nacos')}>Nacos</Button>
          <Button variant="ghost" size="sm" onClick={() => studio('resources')}>{tr('服务关联', 'Service links')}</Button>
          <Button variant="ghost" size="sm" icon={<Download size={13} />} onClick={() => setIoOpen(true)}>
            {uiText('Connections.ExportImport')}</Button>
          <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
            {uiText('Common.NewConnection')}</Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {filtered.length === 0 ? (
          <Empty
            icon={<PlugZap size={28} />}
            title={connections.length === 0 ? uiText('Common.NoConnectionsYet') : uiText('Connections.NoConnectionsFound')}
            desc={connections.length === 0 ? uiText('Connections.ConnectToADatabaseServerRedis') : uiText('Connections.TryDifferentFilters')}
            action={connections.length ? <Button onClick={() => { setKeyword(''); setKindFilter(''); setEnvFilter('') }}>{uiText('Connections.ResetFilters')}</Button> : <Button variant="primary" size="md" icon={<Plus size={14} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>{uiText('Common.NewConnection')}</Button>}
          />
        ) : (
          <div className="connection-table overflow-auto rounded-xl border border-border bg-card">
            <table className="w-full text-[12.5px]">
              <thead className="bg-panel text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="w-[34px] px-2 py-2"></th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Common.Name')}</th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Common.Type')}</th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Connections.Address')}</th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Common.Environment')}</th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Connections.Group')}</th>
                  <th className="px-3 py-2 text-left font-medium">{uiText('Connections.Updated')}</th>
                  <th className="px-3 py-2 text-right font-medium">{uiText('Common.Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const env = envOf(c.environmentId)
                  const tr = testResults[c.id]
                  return (
                    <tr key={c.id} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2 py-2 text-center">
                        <button onClick={() => void toggleFav(c)} title={c.favorite ? uiText('Connections.Unfavorite') : uiText('Common.Favorite')}>
                          <Star size={14} className={cn(c.favorite ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground hover:text-amber-400')} />
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{c.name}</span>
                          {tr && <Badge color={tr.ok ? 'green' : 'red'}>{tr.ok ? uiText('Connections.Available') : uiText('Connections.Unavailable')}</Badge>}
                        </div>
                        {c.remark && <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-muted-foreground" title={c.remark}>{c.remark}</div>}
                        {tr && !tr.ok && tr.message && <div className="mt-0.5 max-w-[320px] truncate text-[11px] text-destructive" title={tr.message}>{tr.message}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block h-2 w-2 rounded-full" style={{ background: KIND_COLORS[c.kind] }} />
                          {CONNECTION_KIND_META[c.kind].label}
                        </span>
                      </td>
                      <td className="max-w-[260px] truncate px-3 py-2 font-mono text-[11.5px]" title={connectionSubtitle(c)}>{connectionSubtitle(c)}</td>
                      <td className="px-3 py-2">
                        {env ? (
                          <span className="inline-flex items-center gap-1.5 text-[12px]">
                            <span className="inline-block h-2 w-2 rounded-full" style={{ background: env.color }} />
                            {env.name}
                            {env.isProduction && <Badge color="red">{uiText('MiscSidebar.Production')}</Badge>}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{c.group || '—'}</td>
                      <td className="px-3 py-2 text-muted-foreground" title={fmtTime(c.updatedAt)}>{relativeTime(c.updatedAt)}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-0.5">
                          <Button variant="outline" size="xs" loading={!!testing[c.id]} icon={<PlugZap size={11} />} onClick={() => void doTest(c)}>{uiText('Common.Test')}</Button>
                          <IconButton size="sm" title={uiText('Connections.Duplicate')} onClick={() => void doDuplicate(c)}><Copy size={13} /></IconButton>
                          <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => setModal({ open: true, kind: c.kind, editId: c.id })}><Pencil size={13} /></IconButton>
                          <IconButton size="sm" title={uiText('Common.Delete')} onClick={() => void doRemove(c)}><Trash2 size={13} className="text-destructive" /></IconButton>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 text-[11.5px] text-muted-foreground">
          {uiText('Connections.CheckExportedCredentialsBeforeSharingVerify')}</div>
      </div>

      <ConnectionModal
        open={modal.open}
        initialKind={modal.kind}
        editId={modal.editId}
        onClose={() => setModal({ open: false, kind: modal.kind })}
        onSaved={() => {
          setModal({ open: false, kind: modal.kind })
          void refreshConnections()
        }}
        onDeleted={() => {
          setModal({ open: false, kind: modal.kind })
          void refreshConnections()
        }}
      />

      {/* 导出 / 导入 */}
      <Modal open={ioOpen} onClose={() => setIoOpen(false)} title={uiText('Connections.ExportImportConnections')} width={640}>
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">{uiText('Common.Export')}</div>
            <label className="mb-2 flex items-start gap-2 text-[12px] text-muted-foreground">
              <input type="checkbox" className="mt-[3px] accent-[var(--primary)]" checked={ioSecrets} onChange={(e) => setIoSecrets(e.target.checked)} />
              <span>{uiText('Connections.IncludeCredentialsEncryptedOnThisDevice')}<b className="text-destructive">{uiText('Connections.Security')}</b>{uiText('Connections.RestoreOnTheSameDeviceAnd')}</span>
            </label>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" icon={<Eye size={13} />} onClick={() => void doExport()}>{uiText('Connections.GenerateJson')}</Button>
              <Button variant="outline" size="sm" disabled={!ioText} icon={<Download size={13} />} onClick={() => void saveExportFile()}>{uiText('Connections.SaveAs')}</Button>
            </div>
            {ioText && <textarea readOnly className="field field-mono mt-2 h-[110px] resize-none text-[11px]" value={ioText} />}
          </div>
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">{uiText('Common.Import')}</div>
            <div className="mb-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<Upload size={13} />}
                onClick={async () => {
                  const p = await api.dialog.pickFile({ filters: [{ name: 'JSON', extensions: ['json'] }], title: uiText('Common.SelectConnectionFile') })
                  if (!p) return
                  try {
                    await doImport(await api.file.readText(p))
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                {uiText('Connections.ImportFile')}</Button>
              {importText.trim() && <Button variant="primary" size="sm" icon={<Upload size={13} />} onClick={() => void doImport(importText)}>{uiText('Connections.ImportPastedJson')}</Button>}
            </div>
            <textarea className="field field-mono h-[90px] resize-none text-[11px]" placeholder={uiText('Connections.PasteExportedJson')} value={importText} onChange={(e) => setImportText(e.target.value)} />
            <div className="mt-1.5 text-[11px] text-muted-foreground">{uiText('Connections.ImportedConnectionsReceiveNewIdsCredentials')}</div>
          </div>
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">{uiText('Common.ImportEnvConnections')}</div>
            <EnvImport />
          </div>
          <div className="flex justify-end"><Button variant="ghost" size="md" onClick={() => setIoOpen(false)}>{uiText('Common.Close')}</Button></div>
        </div>
      </Modal>
    </div>
  )
}