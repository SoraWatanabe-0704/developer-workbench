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
      toast('error', '读取索引失败：' + errMsg(e))
    }
  }, [connectionId, toast])

  const loadTemplates = useCallback(async (): Promise<void> => {
    if (!connectionId) return
    setLoading(true)
    try {
      setTemplates(await api.es.listTemplates(connectionId))
    } catch (e) {
      toast('error', '读取索引模板失败：' + errMsg(e))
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
      toast('error', '读取别名失败：' + errMsg(e))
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
      toast('error', '读取快照仓库失败：' + errMsg(e))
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
        toast('error', '读取快照列表失败：' + errMsg(e))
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
    if (!newIndexName.trim()) return toast('warning', '请输入索引名')
    let body: Record<string, unknown> | undefined
    if (newIndexBody.trim()) {
      try {
        body = JSON.parse(newIndexBody)
      } catch (e) {
        return toast('error', '索引配置不是合法 JSON：' + errMsg(e))
      }
    }
    setBusy(true)
    try {
      await api.es.createIndex(connectionId, newIndexName.trim(), body)
      toast('success', `索引 ${newIndexName.trim()} 已创建`)
      setNewIndexName('')
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', '创建失败：' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteIndex = async (name: string): Promise<void> => {
    const ok = await confirm({ title: '删除索引', message: `确定删除索引「${name}」及其全部文档吗？此操作不可恢复。`, tone: 'danger', confirmLabel: '删除索引', requireCheck: '我确认要删除该索引' })
    if (!ok) return
    try {
      await api.es.deleteIndex(connectionId, name)
      toast('success', `已删除索引 ${name}`)
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', '删除失败：' + errMsg(e))
    }
  }

  const saveTemplate = async (): Promise<void> => {
    if (!tplName.trim()) return toast('warning', '请输入模板名')
    setBusy(true)
    try {
      await api.es.putTemplate(connectionId, tplName.trim(), tplBody)
      toast('success', '索引模板已保存')
      setTplName('')
      void loadTemplates()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const removeTemplate = async (t: EsIndexTemplateInfo): Promise<void> => {
    const ok = await confirm({ title: '删除索引模板', message: `确定删除索引模板「${t.name}」吗？`, tone: 'danger', confirmLabel: '删除' })
    if (!ok) return
    try {
      await api.es.deleteTemplate(connectionId, t.name)
      toast('success', '模板已删除')
      void loadTemplates()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const applyAlias = async (action: 'add' | 'remove' = aliasAction): Promise<void> => {
    if (!aliasIndex.trim() || !aliasName.trim()) return toast('warning', '请输入索引名与别名')
    try {
      await api.es.updateAlias(connectionId, action, aliasIndex.trim(), aliasName.trim())
      toast('success', action === 'add' ? '别名已添加' : '别名已移除')
      setAliasName('')
      void loadAliases()
      void loadIndices()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const createRepo = async (): Promise<void> => {
    if (!repoName.trim()) return toast('warning', '请输入仓库名')
    setBusy(true)
    try {
      await api.es.createSnapshotRepo(connectionId, repoName.trim(), repoBody)
      toast('success', '快照仓库已创建')
      setRepoName('')
      void loadRepos()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteRepo = async (name: string): Promise<void> => {
    const ok = await confirm({ title: '删除快照仓库', message: `确定删除快照仓库「${name}」的注册信息吗？（不会删除磁盘上的快照文件）`, tone: 'danger', confirmLabel: '删除' })
    if (!ok) return
    try {
      await api.es.deleteSnapshotRepo(connectionId, name)
      toast('success', '仓库已删除')
      if (selectedRepo === name) setSelectedRepo('')
      void loadRepos()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const createSnapshot = async (): Promise<void> => {
    if (!selectedRepo) return toast('warning', '请选择快照仓库')
    if (!snapName.trim()) return toast('warning', '请输入快照名')
    setBusy(true)
    try {
      await api.es.createSnapshot(connectionId, selectedRepo, snapName.trim(), { indices: snapIndices || '*' })
      toast('success', `快照 ${snapName.trim()} 创建完成`)
      setSnapName('')
      void loadSnapshots(selectedRepo)
    } catch (e) {
      toast('error', '创建快照失败：' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const restoreSnapshot = async (snapshotName: string): Promise<void> => {
    if (!selectedRepo) return
    const indices = snapRestoreTo.trim() || snapIndices.trim()
    const ok = await confirm({
      title: '恢复快照',
      message: `确定从快照「${snapshotName}」恢复数据吗？${snapRestoreTo.trim() ? `将重命名目标为 ${snapRestoreTo.trim()}` : '会恢复到原索引（要求索引名称不被占用或已关闭）'}，可能覆盖现有数据。`,
      tone: 'danger',
      confirmLabel: '恢复',
      requireCheck: '我确认要恢复该快照'
    })
    if (!ok) return
    setBusy(true)
    try {
      await api.es.restoreSnapshot(connectionId, selectedRepo, snapshotName, {
        indices: indices || undefined,
        renamePattern: snapRenamePattern.trim() || undefined,
        renameReplacement: snapRenameReplacement.trim() || undefined
      })
      toast('success', `快照 ${snapshotName} 已恢复`)
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', '恢复失败：' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const runReindex = async (): Promise<void> => {
    if (!reindexSource.trim() || !reindexDest.trim()) return toast('warning', '请输入源索引与目标索引')
    const ok = await confirm({ title: 'Reindex 确认', message: `将把 ${reindexSource.trim()} 的文档重新索引到 ${reindexDest.trim()}${reindexQuery.trim() ? '（仅匹配查询条件的文档）' : '（全部文档）'}，可能耗时较长并占用集群资源。`, confirmLabel: '开始 Reindex', tone: 'primary' })
    if (!ok) return
    setBusy(true)
    setReindexResult('')
    try {
      const res = await api.es.reindex(connectionId, reindexSource.trim(), reindexDest.trim(), reindexQuery.trim() || undefined)
      setReindexResult(JSON.stringify(res, null, 2))
      toast('success', 'Reindex 完成')
      void loadIndices()
      onDone?.()
    } catch (e) {
      toast('error', 'Reindex 失败：' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Elasticsearch 索引管理" width={920}
      footer={<Button variant="ghost" size="md" onClick={onClose}>关闭</Button>}
    >
      <div className="space-y-3">
        {!fixedConnectionId && (
          <Field label="ES 连接" className="max-w-[320px]">
            <Select value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>
              {esConns.map((c) => <option key={c.id} value={c.id}>{c.name}（{c.config.host}:{c.config.port}）</option>)}
            </Select>
          </Field>
        )}
        <div className="flex items-center gap-1 border-b border-border pb-2">
          {(
            [
              ['indices', '索引'],
              ['templates', '索引模板'],
              ['aliases', '别名'],
              ['snapshots', '快照'],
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
              <div className="mb-2 text-[12.5px] font-semibold">创建索引</div>
              <div className="grid grid-cols-12 gap-3">
                <Field label="索引名" required className="col-span-4">
                  <Input mono value={newIndexName} onChange={(e) => setNewIndexName(e.target.value)} placeholder="如 orders-2026" />
                </Field>
                <Field label="配置（settings / mappings，可留空）" className="col-span-8">
                  <Textarea className="font-mono" rows={4} value={newIndexBody} onChange={(e) => setNewIndexBody(e.target.value)} />
                </Field>
              </div>
              <div className="mt-2 flex justify-end">
                <Button variant="primary" size="sm" icon={<Plus size={12} />} loading={busy} onClick={() => void createIndex()}>创建索引</Button>
              </div>
            </div>
            <div className="max-h-[260px] overflow-auto rounded-lg border border-border">
              {indices.length === 0 ? (
                <Empty icon={<Database size={22} />} title="没有索引" />
              ) : (
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">索引</th><th className="px-2.5 py-1.5 text-left font-medium">健康</th><th className="px-2.5 py-1.5 text-right font-medium">文档数</th><th className="px-2.5 py-1.5 text-right font-medium">存储</th><th className="w-[42px]"></th></tr></thead>
                  <tbody>
                    {indices.map((i) => (
                      <tr key={i.name} className="border-t border-border">
                        <td className="px-2.5 py-1.5 font-mono">{i.name}</td>
                        <td className="px-2.5 py-1.5"><Badge color={i.health === 'green' ? 'green' : i.health === 'yellow' ? 'amber' : 'red'}>{i.health}</Badge></td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">{i.docsCount.toLocaleString()}</td>
                        <td className="px-2.5 py-1.5 text-right text-muted-foreground">{i.storeSize}</td>
                        <td className="px-1 py-1.5"><IconButton size="sm" title="删除索引" onClick={() => void deleteIndex(i.name)}><Trash2 size={12} className="text-destructive" /></IconButton></td>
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
              <Field label="模板名" required className="col-span-4">
                <Input mono value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="如 logs-template" />
              </Field>
              <Field label="模板定义（index_patterns / template / priority）" className="col-span-8">
                <Textarea className="font-mono" rows={6} value={tplBody} onChange={(e) => setTplBody(e.target.value)} />
              </Field>
              <div className="col-span-12 flex justify-end">
                <Button variant="primary" size="sm" loading={busy} onClick={() => void saveTemplate()}>保存模板</Button>
              </div>
            </div>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
            ) : (
              <div className="max-h-[240px] overflow-auto rounded-lg border border-border">
                {templates.length === 0 ? <Empty title="没有索引模板" /> : templates.map((t) => (
                  <div key={t.name} className="border-b border-border p-2.5 last:border-b-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[12px] font-semibold">{t.name}</span>
                      <Badge color="blue">priority {t.priority ?? 0}</Badge>
                      <span className="truncate text-[11.5px] text-muted-foreground">patterns: {t.indexPatterns.join(', ')}</span>
                      <div className="ml-auto flex items-center gap-1">
                        <Button variant="ghost" size="xs" onClick={() => { setTplName(t.name); setTplBody(t.body) }}>编辑</Button>
                        <IconButton size="sm" title="删除模板" onClick={() => void removeTemplate(t)}><Trash2 size={12} className="text-destructive" /></IconButton>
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
              <Field label="操作" className="w-[110px]">
                <Select value={aliasAction} onChange={(e) => setAliasAction(e.target.value as 'add' | 'remove')}>
                  <option value="add">添加别名</option>
                  <option value="remove">移除别名</option>
                </Select>
              </Field>
              <Field label="索引" className="w-[200px]"><Input mono list="es-admin-indices" value={aliasIndex} onChange={(e) => setAliasIndex(e.target.value)} placeholder="如 orders-2026" /></Field>
              <datalist id="es-admin-indices">{indices.map((i) => <option key={i.name} value={i.name} />)}</datalist>
              <Field label="别名" className="w-[200px]"><Input mono value={aliasName} onChange={(e) => setAliasName(e.target.value)} placeholder="如 orders" /></Field>
              <Button variant="primary" size="sm" onClick={() => void applyAlias()}>执行</Button>
              <IconButton size="sm" title="刷新" onClick={() => void loadAliases()}><RefreshCw size={13} /></IconButton>
            </div>
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
            ) : (
              <div className="max-h-[280px] overflow-auto rounded-lg border border-border">
                {aliases.length === 0 ? <Empty title="没有别名" /> : (
                  <table className="w-full text-[11.5px]">
                    <thead className="bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">别名</th><th className="px-2.5 py-1.5 text-left font-medium">指向索引</th><th className="px-2.5 py-1.5 text-left font-medium">写索引</th><th className="w-[70px]"></th></tr></thead>
                    <tbody>
                      {aliases.map((a) => (
                        <tr key={a.alias} className="border-t border-border">
                          <td className="px-2.5 py-1.5 font-mono">{a.alias}</td>
                          <td className="px-2.5 py-1.5 font-mono text-muted-foreground">{a.indices.join(', ')}</td>
                          <td className="px-2.5 py-1.5">{a.isWriteIndex ? <Badge color="green">是</Badge> : '—'}</td>
                          <td className="px-1 py-1.5"><Button variant="ghost" size="xs" onClick={() => { setAliasAction('remove'); setAliasIndex(a.indices[0] ?? ''); setAliasName(a.alias) }}>移除</Button></td>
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
              <Field label="新建快照仓库名" className="col-span-3"><Input mono value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="如 backup_fs" /></Field>
              <Field label="仓库配置（type / settings）" className="col-span-7"><Textarea className="font-mono" rows={3} value={repoBody} onChange={(e) => setRepoBody(e.target.value)} /></Field>
              <div className="col-span-2 flex items-end"><Button variant="primary" size="sm" loading={busy} onClick={() => void createRepo()}>创建仓库</Button></div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium">选择仓库</span>
              <Select className="h-7 w-[200px] text-[12px]" value={selectedRepo} onChange={(e) => setSelectedRepo(e.target.value)}>
                <option value="">选择仓库…</option>
                {repos.map((r) => <option key={r.name} value={r.name}>{r.name}（{r.type}）</option>)}
              </Select>
              <IconButton size="sm" title="刷新仓库" onClick={() => void loadRepos()}><RefreshCw size={13} /></IconButton>
              {selectedRepo && <Button variant="ghost" size="xs" icon={<Trash2 size={11} />} onClick={() => void deleteRepo(selectedRepo)}>删除该仓库</Button>}
            </div>
            {selectedRepo && (
              <>
                <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3">
                  <Field label="快照名" className="w-[180px]"><Input mono value={snapName} onChange={(e) => setSnapName(e.target.value)} placeholder="如 snap-2026-12-21" /></Field>
                  <Field label="包含索引（逗号分隔或 *）" className="w-[200px]"><Input mono value={snapIndices} onChange={(e) => setSnapIndices(e.target.value)} /></Field>
                  <Button variant="primary" size="sm" loading={busy} onClick={() => void createSnapshot()}>创建快照</Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="恢复时目标索引前缀（可选）"><Input mono value={snapRestoreTo} onChange={(e) => setSnapRestoreTo(e.target.value)} placeholder="仅作提示" /></Field>
                  <Field label="rename_pattern"><Input mono value={snapRenamePattern} onChange={(e) => setSnapRenamePattern(e.target.value)} placeholder="(.+)" /></Field>
                  <Field label="rename_replacement"><Input mono value={snapRenameReplacement} onChange={(e) => setSnapRenameReplacement(e.target.value)} placeholder="restored_$1" /></Field>
                </div>
                <div className="max-h-[220px] overflow-auto rounded-lg border border-border">
                  {snapshots.length === 0 ? <Empty title="该仓库暂无快照" /> : (
                    <table className="w-full text-[11.5px]">
                      <thead className="sticky top-0 bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">快照</th><th className="px-2.5 py-1.5 text-left font-medium">状态</th><th className="px-2.5 py-1.5 text-left font-medium">索引</th><th className="px-2.5 py-1.5 text-left font-medium">开始时间</th><th className="w-[60px]"></th></tr></thead>
                      <tbody>
                        {snapshots.map((s) => (
                          <tr key={s.name} className="border-t border-border">
                            <td className="px-2.5 py-1.5 font-mono">{s.name}</td>
                            <td className="px-2.5 py-1.5"><Badge color={s.state === 'SUCCESS' ? 'green' : s.state === 'IN_PROGRESS' ? 'amber' : 'red'}>{s.state}</Badge></td>
                            <td className="max-w-[240px] truncate px-2.5 py-1.5 font-mono text-muted-foreground" title={(s.indices ?? []).join(', ')}>{(s.indices ?? []).join(', ')}</td>
                            <td className="px-2.5 py-1.5 text-muted-foreground">{s.startTime ? fmtTime(new Date(s.startTime).getTime()) : '—'}</td>
                            <td className="px-1 py-1.5"><Button variant="ghost" size="xs" loading={busy} onClick={() => void restoreSnapshot(s.name)}>恢复</Button></td>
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
              <Field label="源索引" required><Input mono list="es-admin-indices" value={reindexSource} onChange={(e) => setReindexSource(e.target.value)} /></Field>
              <Field label="目标索引" required><Input mono value={reindexDest} onChange={(e) => setReindexDest(e.target.value)} /></Field>
            </div>
            <Field label="过滤查询（可选，Query DSL JSON，如 {&quot;range&quot;:{&quot;@timestamp&quot;:{&quot;gte&quot;:&quot;now-7d&quot;}}}）">
              <Textarea className="font-mono" rows={4} value={reindexQuery} onChange={(e) => setReindexQuery(e.target.value)} placeholder="留空则迁移全部文档" />
            </Field>
            <Button variant="primary" size="sm" icon={<Play size={12} />} loading={busy} onClick={() => void runReindex()}>开始 Reindex</Button>
            {reindexResult && <pre className="selectable max-h-[200px] overflow-auto rounded-lg border border-border bg-panel p-2.5 font-mono text-[11.5px]">{reindexResult}</pre>}
          </div>
        )}
      </div>
    </Modal>
  )
}
