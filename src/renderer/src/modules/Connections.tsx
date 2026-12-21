import { useMemo, useState } from 'react'
import { Copy, Download, Eye, EyeOff, Pencil, PlugZap, Plus, Search, Star, Trash2, Upload } from 'lucide-react'
import { CONNECTION_KIND_META, type Connection, type ConnectionKind, type ConnectionTestResult } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, connectionSubtitle, errMsg, fmtTime, KIND_COLORS, relativeTime } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Input, Modal, Select } from '../components/ui'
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
  const [envText, setEnvText] = useState('')
  const [ioSecrets, setIoSecrets] = useState(false)
  const [ioText, setIoText] = useState('')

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
      if (res.ok) toast('success', `「${c.name}」连接成功${res.serverVersion ? `（${res.serverVersion}）` : ''}`)
      else toast('error', `「${c.name}」连接失败：${res.message || res.detail || '未知错误'}`)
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
      toast('success', `已复制为「${c.name} 副本」`)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const doRemove = async (c: Connection): Promise<void> => {
    const ok = await confirm({
      title: '删除连接',
      message: `确定删除连接「${c.name}」吗？`,
      details: ['连接的配置以及已保存的密码 / 密钥（安全存储中）会一并删除，且不可恢复。', '已打开的该连接标签页可能需要重新打开。'],
      tone: 'danger',
      confirmLabel: '删除连接',
      requireCheck: '我确认删除该连接及其保存的凭据'
    })
    if (!ok) return
    try {
      await api.connections.remove(c.id)
      await refreshConnections()
      toast('success', '连接已删除')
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
      toast('success', `已生成导出内容（${text.length} 字符），可复制或另存为文件`)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const saveExportFile = async (): Promise<void> => {
    try {
      const p = await api.dialog.pickSavePath('workbench-connections.json', [{ name: 'JSON', extensions: ['json'] }])
      if (!p) return
      await api.file.writeText(p, ioText)
      toast('success', `已导出到 ${p}`)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const doImport = async (text: string): Promise<void> => {
    try {
      const n = await api.connections.importJSON(text)
      await refreshConnections()
      toast('success', `已导入 ${n} 个连接`)
      setIoOpen(false)
      setIoText('')
    } catch (e) {
      toast('error', '导入失败：' + errMsg(e))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-panel px-4 py-1.5">
        <PlugZap size={16} className="shrink-0 text-primary" />
        <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold">连接管理</span>
        <Badge color="gray" className="shrink-0 whitespace-nowrap">{connections.length} 个连接</Badge>
        <div className="mx-1 h-5 w-px shrink-0 bg-border" />
        <div className="relative w-[200px] shrink-0">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input className="field-sm w-full pl-7 text-[12px]" placeholder="搜索名称 / 主机 / 分组" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
        </div>
        <div className="w-[120px] shrink-0">
          <Select className="h-7 w-full text-[12px]" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">全部类型</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>{CONNECTION_KIND_META[k].label}</option>
            ))}
          </Select>
        </div>
        <div className="w-[120px] shrink-0">
          <Select className="h-7 w-full text-[12px]" value={envFilter} onChange={(e) => setEnvFilter(e.target.value)}>
            <option value="">全部环境</option>
            {environments.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </Select>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" icon={<Download size={13} />} onClick={() => setIoOpen(true)}>
            导出 / 导入
          </Button>
          <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
            新建连接
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {filtered.length === 0 ? (
          <Empty
            icon={<PlugZap size={28} />}
            title={connections.length === 0 ? '还没有任何连接' : '没有匹配的连接'}
            desc={connections.length === 0 ? '支持 MySQL、PostgreSQL、Oracle、SQL Server、SQLite 数据库，以及 SSH、Redis、Elasticsearch。' : '调整搜索关键词或筛选条件试试。'}
            action={<Button variant="primary" size="md" icon={<Plus size={14} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>新建连接</Button>}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full text-[12.5px]">
              <thead className="bg-panel text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="w-[34px] px-2 py-2"></th>
                  <th className="px-3 py-2 text-left font-medium">名称</th>
                  <th className="px-3 py-2 text-left font-medium">类型</th>
                  <th className="px-3 py-2 text-left font-medium">连接地址</th>
                  <th className="px-3 py-2 text-left font-medium">环境</th>
                  <th className="px-3 py-2 text-left font-medium">分组</th>
                  <th className="px-3 py-2 text-left font-medium">更新时间</th>
                  <th className="px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const env = envOf(c.environmentId)
                  const tr = testResults[c.id]
                  return (
                    <tr key={c.id} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2 py-2 text-center">
                        <button onClick={() => void toggleFav(c)} title={c.favorite ? '取消收藏' : '收藏'}>
                          <Star size={14} className={cn(c.favorite ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground hover:text-amber-400')} />
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{c.name}</span>
                          {tr && <Badge color={tr.ok ? 'green' : 'red'}>{tr.ok ? '可用' : '不可用'}</Badge>}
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
                            {env.isProduction && <Badge color="red">生产</Badge>}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{c.group || '—'}</td>
                      <td className="px-3 py-2 text-muted-foreground" title={fmtTime(c.updatedAt)}>{relativeTime(c.updatedAt)}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-0.5">
                          <Button variant="outline" size="xs" loading={!!testing[c.id]} icon={<PlugZap size={11} />} onClick={() => void doTest(c)}>测试</Button>
                          <IconButton size="sm" title="复制连接" onClick={() => void doDuplicate(c)}><Copy size={13} /></IconButton>
                          <IconButton size="sm" title="编辑" onClick={() => setModal({ open: true, kind: c.kind, editId: c.id })}><Pencil size={13} /></IconButton>
                          <IconButton size="sm" title="删除" onClick={() => void doRemove(c)}><Trash2 size={13} className="text-destructive" /></IconButton>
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
          提示：密码 / 私钥等敏感字段不会出现在连接列表与导出（除非显式勾选“包含凭据”）；每台服务器第一次 SSH 连接时会展示主机指纹并要求信任（TOFU）。
        </div>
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
      <Modal open={ioOpen} onClose={() => setIoOpen(false)} title="导出 / 导入连接" width={640}>
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">导出</div>
            <label className="mb-2 flex items-start gap-2 text-[12px] text-muted-foreground">
              <input type="checkbox" className="mt-[3px] accent-[var(--primary)]" checked={ioSecrets} onChange={(e) => setIoSecrets(e.target.checked)} />
              <span>包含凭据（以本机密钥加密后的密文形式导出，不落明文）。<b className="text-destructive">安全提示：</b>含凭据的导出文件仅能在同一台设备的数据目录下恢复；请妥善保管，不要提交到代码仓库或发送给他人。</span>
            </label>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" icon={<Eye size={13} />} onClick={() => void doExport()}>生成导出 JSON</Button>
              <Button variant="outline" size="sm" disabled={!ioText} icon={<Download size={13} />} onClick={() => void saveExportFile()}>另存为文件…</Button>
            </div>
            {ioText && <textarea readOnly className="field field-mono mt-2 h-[110px] resize-none text-[11px]" value={ioText} />}
          </div>
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">导入</div>
            <div className="mb-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<Upload size={13} />}
                onClick={async () => {
                  const p = await api.dialog.pickFile({ filters: [{ name: 'JSON', extensions: ['json'] }], title: '选择连接导出文件' })
                  if (!p) return
                  try {
                    await doImport(await api.file.readText(p))
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                从文件导入…
              </Button>
              {ioText && <Button variant="primary" size="sm" icon={<Upload size={13} />} onClick={() => void doImport(ioText)}>导入上方 JSON</Button>}
            </div>
            <textarea className="field field-mono h-[90px] resize-none text-[11px]" placeholder="粘贴导出文件 JSON 内容" value={ioText.startsWith('{') && ioText.includes('"connections"') ? '' : ioText} onChange={(e) => setIoText(e.target.value)} />
            <div className="mt-1.5 text-[11px] text-muted-foreground">导入会为每个连接生成新 ID（不会覆盖现有连接），凭据字段会重新写入安全存储。</div>
          </div>
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="mb-2 text-[12.5px] font-semibold">从 .env 导入连接</div>
            <div className="mb-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const p = await api.dialog.pickFile({ title: '选择 .env 文件' })
                  if (!p) return
                  try {
                    const res = await api.connections.importEnv(await api.file.readText(p))
                    toast(res.created > 0 ? 'success' : 'info', `从 .env 导入：新增 ${res.created} 个连接${res.skipped ? `，跳过已存在 ${res.skipped} 个` : ''}`)
                    if (res.warnings.length) toast('info', res.warnings.slice(0, 2).join('；'))
                    void useApp.getState().refreshConnections()
                  } catch (e) {
                    toast('error', '导入失败：' + errMsg(e))
                  }
                }}
              >
                选择 .env 文件…
              </Button>
              <span className="self-center text-[11px] text-muted-foreground">支持 DATABASE_URL / MYSQL_* / PG* / REDIS_URL / REDIS_* / ELASTICSEARCH_URL 等变量</span>
            </div>
            <textarea
              className="field field-mono h-[80px] resize-none text-[11px]"
              placeholder={'示例：\nDATABASE_URL=postgres://user:pass@localhost:5432/app\nREDIS_URL=redis://:password@localhost:6379/0'}
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
            />
            <div className="mt-2 flex justify-end">
              <Button
                variant="primary"
                size="sm"
                disabled={!envText.trim()}
                onClick={async () => {
                  try {
                    const res = await api.connections.importEnv(envText)
                    toast(res.created > 0 ? 'success' : 'info', `从 .env 导入：新增 ${res.created} 个连接${res.skipped ? `，跳过已存在 ${res.skipped} 个` : ''}`)
                    if (res.warnings.length) toast('info', res.warnings.slice(0, 2).join('；'))
                    setEnvText('')
                    void useApp.getState().refreshConnections()
                  } catch (e) {
                    toast('error', '导入失败：' + errMsg(e))
                  }
                }}
              >
                导入上方 .env 内容
              </Button>
            </div>
          </div>
          <div className="flex justify-end"><Button variant="ghost" size="md" onClick={() => setIoOpen(false)}>关闭</Button></div>
        </div>
      </Modal>
    </div>
  )
}