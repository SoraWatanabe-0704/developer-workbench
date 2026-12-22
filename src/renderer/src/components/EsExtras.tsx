import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { Database, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { EsAliasInfo, EsIndexInfo, EsIndexTemplateInfo, EsSnapshotInfo, EsSnapshotRepoInfo } from '@shared/types'
import { api, cn, errMsg, fmtTime } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Spinner, Textarea } from './ui'

type AdminTab = 'indices' | 'templates' | 'aliases' | 'snapshots' | 'reindex'

/** Elasticsearch 管理：索引 / 模板 / 别名 / 快照 / Reindex */
export function EsAdminModal({ open, connectionId: fixedConnectionId, defaultIndex, onClose, onDone }: {
  open: boolean
  connectionId?: string
  defaultIndex?: string
  onClose: () => void
  onDone?: () => void
}): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const esConns = connections.filter((c) => c.kind === 'elasticsearch')
  const [connectionId, setConnectionId] = useState(fixedConnectionId ?? '')
  const [tab, setTab] = useState<AdminTab>('indices')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)

  const [indices, setIndices] = useState<EsIndexInfo[]>([])
  const [newIndexName, setNewIndexName] = useState('')
  const [newIndexBody, setNewIndexBody] = useState('{\n  "settings": { "number_of_shards": 1 },\n  "mappings": {\n    "properties": {}\n  }\n}')

  const [templates, setTemplates] = useState<EsIndexTemplateInfo[]>([])
  const [tplName, setTplName] = useState('')
  const [tplBody, setTplBody] = useState('{\n  "index_patterns": ["logs-*"],\n  "priority": 100,\n  "template": {\n    "mappings": { "properties": {} }\n  }\n}')

  const [aliases, setAliases] = useState<EsAliasInfo[]>([])
  const [aliasAction, setAliasAction] = useState<'add' | 'remove'>('add')
  const [aliasIndex, setAliasIndex] = useState(defaultIndex ?? '')
  const [aliasName, setAliasName] = useState('')

  const [repos, setRepos] = useState<EsSnapshotRepoInfo[]>([])
  const [repoName, setRepoName] = useState('')
  const [repoBody, setRepoBody] = useState('{\n  "type": "fs",\n  "settings": {\n    "location": "/path/to/es-backups"\n  }\n}')
  const [selectedRepo, setSelectedRepo] = useState('')
  const [snapshots, setSnapshots] = useState<EsSnapshotInfo[]>([])
  const [snapName, setSnapName] = useState('')
  const [snapIndices, setSnapIndices] = useState('*')
  const [snapRestoreTo, setSnapRestoreTo] = useState('')
  const [snapRenamePattern, setSnapRenamePattern] = useState('')
  const [snapRenameReplacement, setSnapRenameReplacement] = useState('')

  const [reindexSource, setReindexSource] = useState(defaultIndex ?? '')
  const [reindexDest, setReindexDest] = useState(defaultIndex ? `${defaultIndex}_v2` : '')
  const [reindexQuery, setReindexQuery] = useState('')
  const [reindexResult, setReindexResult] = useState('')

  const loadIndices = useCallback(async (): Promise<void> => {
    if (!connectionId) return
    try {
      setIndices(await api.es.listIndices(connectionId))
    } catch (e) {
      toast('error', uiText('EsExtras.CannotReadIndexes') + errMsg(e))
    }
  }, [connectionId, toast])

  const loadTemplates = useCallback(async (): Promise<void> => {
    if (!connectionId) return
    setLoading(true)
    try {
      setTemplates(await api.es.listTemplates(connectionId))
    } catch (e) {
      toast('error', uiText('EsExtras.CannotReadTemplates') + errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [connectionId, toast])

  const loadAliases = useCallback(async (): Promise<void> => {
    if (!connectionId) return
    setLoading(true)
    try {
      setAliases(await api.es.listAliases(connectionId))
    } catch (e) {
      toast('error', uiText('EsExtras.CannotReadAliases') + errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [connectionId, toast])

  const loadRepos = useCallback(async (): Promise<void> => {
    if (!connectionId) return
    setLoading(true)
    try {
      const list = await api.es.listSnapshotRepos(connectionId)
      setRepos(list)
      if (list.length > 0 && !list.some((r) => r.name === selectedRepo)) setSelectedRepo(list[0].name)
    } catch (e) {
      toast('error', uiText('EsExtras.CannotReadRepositories') + errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [connectionId, selectedRepo, toast])

  const loadSnapshots = useCallback(
    async (repo: string): Promise<void> => {
      if (!connectionId || !repo) return setSnapshots([])
      try {
        setSnapshots(await api.es.listSnapshots(connectionId, repo))
      } catch (e) {
        toast('error', uiText('EsExtras.CannotReadSnapshots') + errMsg(e))
      }
    },
    [connectionId, toast]
  )

  useEffect(() => {
    if (!open) return
    setConnectionId(fixedConnectionId ?? esConns[0]?.id ?? '')
    setTab('indices')
    setAliasIndex(defaultIndex ?? '')
    setReindexSource(defaultIndex ?? '')
    setReindexDest(defaultIndex ? `${defaultIndex}_v2` : '')
    setReindexResult('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fixedConnectionId, defaultIndex])

  useEffect(() => {
    if (!open || !connectionId) return
    void loadIndices()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, connectionId])

  useEffect(() => {
    if (tab === 'templates' && connectionId) void loadTemplates()
    if (tab === 'aliases' && connectionId) void loadAliases()
    if (tab === 'snapshots' && connectionId) void loadRepos()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, connectionId])

  useEffect(() => {
    if (tab === 'snapshots' && selectedRepo) void loadSnapshots(selectedRepo)
  }, [tab, selectedRepo, loadSnapshots])

  const createIndex = async (): Promise<void> => {
    if (!newIndexName.trim()) return toast('warning', uiText('EsExtras.EnterIndexName'))
    let body: Record<string, unknown> | undefined
    if (newIndexBody.trim()) {
      try {
        body = JSON.parse(newIndexBody)
      } catch (e) {
        return toast('error', uiText('EsExtras.InvalidIndexConfiguration') + errMsg(e))
      }
    }
    setBusy(true)
    try {
      await api.es.createIndex(connectionId, newIndexName.trim(), body)
      toast('success', uiText('EsExtras.CreatedIndex', newIndexName.trim()))
      setNewIndexName('')
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', uiText('Common.CreateFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteIndex = async (name: string): Promise<void> => {
    const ok = await confirm({ title: uiText('EsExtras.DeleteIndex'), message: uiText('EsExtras.DeleteIndexAndAllItsDocuments', name), tone: 'danger', confirmLabel: uiText('EsExtras.DeleteIndex'), requireCheck: uiText('EsExtras.IConfirmDeletionOfThisIndex') })
    if (!ok) return
    try {
      await api.es.deleteIndex(connectionId, name)
      toast('success', uiText('EsExtras.DeletedIndex', name))
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', uiText('Common.DeleteFailed') + errMsg(e))
    }
  }

  const saveTemplate = async (): Promise<void> => {
    if (!tplName.trim()) return toast('warning', uiText('EsExtras.EnterTemplateName'))
    setBusy(true)
    try {
      await api.es.putTemplate(connectionId, tplName.trim(), tplBody)
      toast('success', uiText('EsExtras.IndexTemplateSaved'))
      setTplName('')
      void loadTemplates()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const removeTemplate = async (t: EsIndexTemplateInfo): Promise<void> => {
    const ok = await confirm({ title: uiText('EsExtras.DeleteIndexTemplate'), message: uiText('EsExtras.DeleteTemplate', t.name), tone: 'danger', confirmLabel: uiText('Common.Delete') })
    if (!ok) return
    try {
      await api.es.deleteTemplate(connectionId, t.name)
      toast('success', uiText('EsExtras.TemplateDeleted'))
      void loadTemplates()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const applyAlias = async (action: 'add' | 'remove' = aliasAction): Promise<void> => {
    if (!aliasIndex.trim() || !aliasName.trim()) return toast('warning', uiText('EsExtras.EnterIndexAndAlias'))
    try {
      await api.es.updateAlias(connectionId, action, aliasIndex.trim(), aliasName.trim())
      toast('success', action === 'add' ? uiText('EsExtras.AliasAdded') : uiText('EsExtras.AliasRemoved'))
      setAliasName('')
      void loadAliases()
      void loadIndices()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const createRepo = async (): Promise<void> => {
    if (!repoName.trim()) return toast('warning', uiText('EsExtras.EnterRepositoryName'))
    setBusy(true)
    try {
      await api.es.createSnapshotRepo(connectionId, repoName.trim(), repoBody)
      toast('success', uiText('EsExtras.RepositoryCreated'))
      setRepoName('')
      void loadRepos()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteRepo = async (name: string): Promise<void> => {
    const ok = await confirm({ title: uiText('EsExtras.DeleteRepository'), message: uiText('EsExtras.RemoveRepositoryFromTheCluster', name), tone: 'danger', confirmLabel: uiText('Common.Delete') })
    if (!ok) return
    try {
      await api.es.deleteSnapshotRepo(connectionId, name)
      toast('success', uiText('EsExtras.RepositoryDeleted'))
      if (selectedRepo === name) setSelectedRepo('')
      void loadRepos()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const createSnapshot = async (): Promise<void> => {
    if (!selectedRepo) return toast('warning', uiText('EsExtras.SelectARepository'))
    if (!snapName.trim()) return toast('warning', uiText('EsExtras.EnterSnapshotName'))
    setBusy(true)
    try {
      await api.es.createSnapshot(connectionId, selectedRepo, snapName.trim(), { indices: snapIndices || '*' })
      toast('success', uiText('EsExtras.SnapshotCreated', snapName.trim()))
      setSnapName('')
      void loadSnapshots(selectedRepo)
    } catch (e) {
      toast('error', uiText('EsExtras.SnapshotFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const restoreSnapshot = async (snapshotName: string): Promise<void> => {
    if (!selectedRepo) return
    const indices = snapRestoreTo.trim() || snapIndices.trim()
    const ok = await confirm({
      title: uiText('EsExtras.RestoreSnapshot'),
      message: uiText('EsExtras.RestoreSnapshotThisMayOverwriteExisting', snapshotName, snapRestoreTo.trim() ? uiText('EsExtras.RenameDestinationTo', snapRestoreTo.trim()) : uiText('EsExtras.RestoreToTheOriginalIndexIts')),
      tone: 'danger',
      confirmLabel: uiText('Common.Restore'),
      requireCheck: uiText('EsExtras.IConfirmThisSnapshotRestore')
    })
    if (!ok) return
    setBusy(true)
    try {
      await api.es.restoreSnapshot(connectionId, selectedRepo, snapshotName, {
        indices: indices || undefined,
        renamePattern: snapRenamePattern.trim() || undefined,
        renameReplacement: snapRenameReplacement.trim() || undefined
      })
      toast('success', uiText('EsExtras.Restored', snapshotName))
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', uiText('Common.RestoreFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const runReindex = async (): Promise<void> => {
    if (!reindexSource.trim() || !reindexDest.trim()) return toast('warning', uiText('EsExtras.EnterBothIndexes'))
    const ok = await confirm({ title: uiText('EsExtras.ConfirmReindex'), message: uiText('EsExtras.ReindexIntoThisCanTakeTime', reindexSource.trim(), reindexDest.trim(), reindexQuery.trim() ? uiText('EsExtras.MatchingDocumentsOnly') : uiText('EsExtras.AllDocuments')), confirmLabel: uiText('EsExtras.StartReindex'), tone: 'primary' })
    if (!ok) return
    setBusy(true)
    setReindexResult('')
    try {
      const res = await api.es.reindex(connectionId, reindexSource.trim(), reindexDest.trim(), reindexQuery.trim() || undefined)
      setReindexResult(JSON.stringify(res, null, 2))
      toast('success', uiText('EsExtras.ReindexComplete'))
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', uiText('EsExtras.ReindexFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('EsExtras.ElasticsearchIndexes')} width={920}
      footer={<Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>}
    >
      <div className="space-y-3">
        {!fixedConnectionId && (
          <Field label={uiText('EsExtras.EsConnection')} className="max-w-[320px]">
            <Select value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
              {esConns.map((c) => <option key={c.id} value={c.id}>{c.name}（{c.config.host}:{c.config.port}）</option>)}
            </Select>
          </Field>
        )}
        <div className="flex items-center gap-1 border-b border-border pb-2">
          {(
            [
              ['indices', uiText('EsExtras.Indexes')],
              ['templates', uiText('EsExtras.IndexTemplates')],
              ['aliases', uiText('EsExtras.Aliases')],
              ['snapshots', uiText('EsExtras.Snapshots')],
              ['reindex', 'Reindex']
            ] as [AdminTab, string][]
          ).map(([k, label]) => (
            <button key={k} className={cn('h-7 rounded-md px-3 text-[12px]', tab === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        {tab === 'indices' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="mb-2 text-[12.5px] font-semibold">{uiText('EsExtras.CreateIndex')}</div>
              <div className="grid grid-cols-12 gap-3">
                <Field label={uiText('Common.IndexName')} required className="col-span-4">
                  <Input mono value={newIndexName} onChange={(e) => setNewIndexName(e.target.value)} placeholder={uiText('EsExtras.EGOrders')} />
                </Field>
                <Field label={uiText('EsExtras.SettingsAndMappingsOptional')} className="col-span-8">
                  <Textarea className="font-mono" rows={4} value={newIndexBody} onChange={(e) => setNewIndexBody(e.target.value)} />
                </Field>
              </div>
              <div className="mt-2 flex justify-end">
                <Button variant="primary" size="sm" icon={<Plus size={12} />} loading={busy} onClick={() => void createIndex()}>{uiText('EsExtras.CreateIndex')}</Button>
              </div>
            </div>
            <div className="max-h-[260px] overflow-auto rounded-lg border border-border">
              {indices.length === 0 ? (
                <Empty icon={<Database size={22} />} title={uiText('Common.NoIndexes')} />
              ) : (
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Index')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.Health')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('EsExtras.Documents')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('EsExtras.Storage')}</th><th className="w-[42px]"></th></tr></thead>
                  <tbody>
                    {indices.map((i) => (
                      <tr key={i.name} className="border-t border-border">
                        <td className="px-2.5 py-1.5 font-mono">{i.name}</td>
                        <td className="px-2.5 py-1.5"><Badge color={i.health === 'green' ? 'green' : i.health === 'yellow' ? 'amber' : 'red'}>{i.health}</Badge></td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">{i.docsCount.toLocaleString()}</td>
                        <td className="px-2.5 py-1.5 text-right text-muted-foreground">{i.storeSize}</td>
                        <td className="px-1 py-1.5"><IconButton size="sm" title={uiText('EsExtras.DeleteIndex')} onClick={() => void deleteIndex(i.name)}><Trash2 size={12} className="text-destructive" /></IconButton></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-3">
            <div className="grid grid-cols-12 gap-3 rounded-lg border border-border bg-panel p-3">
              <Field label={uiText('EsExtras.TemplateName')} required className="col-span-4">
                <Input mono value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder={uiText('EsExtras.EGLogsTemplate')} />
              </Field>
              <Field label={uiText('EsExtras.TemplateJsonIndexPatternsTemplatePriority')} className="col-span-8">
                <Textarea className="font-mono" rows={6} value={tplBody} onChange={(e) => setTplBody(e.target.value)} />
              </Field>
              <div className="col-span-12 flex justify-end">
                <Button variant="primary" size="sm" loading={busy} onClick={() => void saveTemplate()}>{uiText('Common.SaveTemplate')}</Button>
              </div>
            </div>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
            ) : (
              <div className="max-h-[240px] overflow-auto rounded-lg border border-border">
                {templates.length === 0 ? <Empty title={uiText('EsExtras.NoIndexTemplates')} /> : templates.map((t) => (
                  <div key={t.name} className="border-b border-border p-2.5 last:border-b-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[12px] font-semibold">{t.name}</span>
                      <Badge color="blue">priority {t.priority ?? 0}</Badge>
                      <span className="truncate text-[11.5px] text-muted-foreground">patterns: {t.indexPatterns.join(', ')}</span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button variant="ghost" size="xs" onClick={() => { setTplName(t.name); setTplBody(t.body) }}>{uiText('Common.Edit')}</Button>
                        <IconButton size="sm" title={uiText('Common.DeleteTemplate')} onClick={() => void removeTemplate(t)}><Trash2 size={12} className="text-destructive" /></IconButton>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'aliases' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-panel p-3">
              <Field label={uiText('Common.Actions')} className="w-[110px]">
                <Select value={aliasAction} onChange={(e) => setAliasAction(e.target.value as 'add' | 'remove')}>
                  <option value="add">{uiText('EsExtras.AddAlias')}</option>
                  <option value="remove">{uiText('EsExtras.RemoveAlias')}</option>
                </Select>
              </Field>
              <Field label={uiText('Common.Index')} className="w-[200px]"><Input mono list="es-admin-indices" value={aliasIndex} onChange={(e) => setAliasIndex(e.target.value)} placeholder={uiText('EsExtras.EGOrders')} /></Field>
              <datalist id="es-admin-indices">{indices.map((i) => <option key={i.name} value={i.name} />)}</datalist>
              <Field label={uiText('EsExtras.Alias')} className="w-[200px]"><Input mono value={aliasName} onChange={(e) => setAliasName(e.target.value)} placeholder={uiText('EsExtras.EGOrders2')} /></Field>
              <Button variant="primary" size="sm" onClick={() => void applyAlias()}>{uiText('Common.Run')}</Button>
              <IconButton size="sm" title={uiText('Common.Refresh')} onClick={() => void loadAliases()}><RefreshCw size={13} /></IconButton>
            </div>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
            ) : (
              <div className="max-h-[280px] overflow-auto rounded-lg border border-border">
                {aliases.length === 0 ? <Empty title={uiText('EsExtras.NoAliases')} /> : (
                  <table className="w-full text-[11.5px]">
                    <thead className="bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.Alias')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.TargetIndex')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.WriteIndex')}</th><th className="w-[70px]"></th></tr></thead>
                    <tbody>
                      {aliases.map((a) => (
                        <tr key={a.alias} className="border-t border-border">
                          <td className="px-2.5 py-1.5 font-mono">{a.alias}</td>
                          <td className="px-2.5 py-1.5 font-mono text-muted-foreground">{a.indices.join(', ')}</td>
                          <td className="px-2.5 py-1.5">{a.isWriteIndex ? <Badge color="green">{uiText('EsExtras.Yes')}</Badge> : '—'}</td>
                          <td className="px-1 py-1.5"><Button variant="ghost" size="xs" onClick={() => { setAliasAction('remove'); setAliasIndex(a.indices[0] ?? ''); setAliasName(a.alias) }}>{uiText('Common.Remove')}</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'snapshots' && (
          <div className="space-y-3">
            <div className="grid grid-cols-12 gap-3 rounded-lg border border-border bg-panel p-3">
              <Field label={uiText('EsExtras.NewRepositoryName')} className="col-span-3"><Input mono value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder={uiText('EsExtras.EGBackupFs')} /></Field>
              <Field label={uiText('EsExtras.RepositoryTypeAndSettings')} className="col-span-7"><Textarea className="font-mono" rows={3} value={repoBody} onChange={(e) => setRepoBody(e.target.value)} /></Field>
              <div className="col-span-2 flex items-end"><Button variant="primary" size="sm" loading={busy} onClick={() => void createRepo()}>{uiText('EsExtras.CreateRepository')}</Button></div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium">{uiText('EsExtras.Repository')}</span>
              <Select className="h-7 w-[200px] text-[12px]" value={selectedRepo} onChange={(e) => setSelectedRepo(e.target.value)}>
                <option value="">{uiText('EsExtras.SelectRepository')}</option>
                {repos.map((r) => <option key={r.name} value={r.name}>{r.name}（{r.type}）</option>)}
              </Select>
              <IconButton size="sm" title={uiText('EsExtras.RefreshRepositories')} onClick={() => void loadRepos()}><RefreshCw size={13} /></IconButton>
              {selectedRepo && <Button variant="ghost" size="xs" icon={<Trash2 size={11} />} onClick={() => void deleteRepo(selectedRepo)}>{uiText('EsExtras.DeleteRepository2')}</Button>}
            </div>
            {selectedRepo && (
              <>
                <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3">
                  <Field label={uiText('EsExtras.SnapshotName')} className="w-[180px]"><Input mono value={snapName} onChange={(e) => setSnapName(e.target.value)} placeholder={uiText('EsExtras.EGSnap')} /></Field>
                  <Field label={uiText('EsExtras.IndexesCommaSeparatedOr')} className="w-[200px]"><Input mono value={snapIndices} onChange={(e) => setSnapIndices(e.target.value)} /></Field>
                  <Button variant="primary" size="sm" loading={busy} onClick={() => void createSnapshot()}>{uiText('EsExtras.CreateSnapshot')}</Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label={uiText('EsExtras.RestorePrefixOptional')}><Input mono value={snapRestoreTo} onChange={(e) => setSnapRestoreTo(e.target.value)} placeholder={uiText('EsExtras.HintOnly')} /></Field>
                  <Field label="rename_pattern"><Input mono value={snapRenamePattern} onChange={(e) => setSnapRenamePattern(e.target.value)} placeholder="(.+)" /></Field>
                  <Field label="rename_replacement"><Input mono value={snapRenameReplacement} onChange={(e) => setSnapRenameReplacement(e.target.value)} placeholder="restored_$1" /></Field>
                </div>
                <div className="max-h-[220px] overflow-auto rounded-lg border border-border">
                  {snapshots.length === 0 ? <Empty title={uiText('EsExtras.NoSnapshots')} /> : (
                    <table className="w-full text-[11.5px]">
                      <thead className="sticky top-0 bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.Snapshot')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Status')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Common.Index')}</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('EsExtras.StartTime')}</th><th className="w-[60px]"></th></tr></thead>
                      <tbody>
                        {snapshots.map((s) => (
                          <tr key={s.name} className="border-t border-border">
                            <td className="px-2.5 py-1.5 font-mono">{s.name}</td>
                            <td className="px-2.5 py-1.5"><Badge color={s.state === 'SUCCESS' ? 'green' : s.state === 'IN_PROGRESS' ? 'amber' : 'red'}>{s.state}</Badge></td>
                            <td className="max-w-[240px] truncate px-2.5 py-1.5 font-mono text-muted-foreground" title={(s.indices ?? []).join(', ')}>{(s.indices ?? []).join(', ')}</td>
                            <td className="px-2.5 py-1.5 text-muted-foreground">{s.startTime ? fmtTime(new Date(s.startTime).getTime()) : '—'}</td>
                            <td className="px-1 py-1.5"><Button variant="ghost" size="xs" loading={busy} onClick={() => void restoreSnapshot(s.name)}>{uiText('Common.Restore')}</Button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'reindex' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('EsExtras.SourceIndex')} required><Input mono list="es-admin-indices" value={reindexSource} onChange={(e) => setReindexSource(e.target.value)} /></Field>
              <Field label={uiText('EsExtras.TargetIndex2')} required><Input mono value={reindexDest} onChange={(e) => setReindexDest(e.target.value)} /></Field>
            </div>
            <Field label={uiText('EsExtras.OptionalQueryDslFilterJson')}>
              <Textarea className="font-mono" rows={4} value={reindexQuery} onChange={(e) => setReindexQuery(e.target.value)} placeholder={uiText('EsExtras.LeaveBlankForAllDocuments')} />
            </Field>
            <Button variant="primary" size="sm" icon={<Play size={12} />} loading={busy} onClick={() => void runReindex()}>{uiText('EsExtras.StartReindex')}</Button>
            {reindexResult && <pre className="selectable max-h-[200px] overflow-auto rounded-lg border border-border bg-panel p-2.5 font-mono text-[11.5px]">{reindexResult}</pre>}
          </div>
        )}
      </div>
    </Modal>
  )
}
