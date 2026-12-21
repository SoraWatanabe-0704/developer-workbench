import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUp,
  ArrowUpFromLine,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Pencil,
  RefreshCw,
  Search,
  Server,
  Trash2,
  X
} from 'lucide-react'
import type { SftpEntry, SftpListResult, TransferProgress, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtBytes, fmtTime, uid } from '../lib/utils'
import { Badge, Button, Field, IconButton, Input, Modal, Spinner } from '../components/ui'
import { FileEditorPane } from './FileEditor'

function joinRemote(dir: string, name: string): string {
  return (dir === '/' ? '' : dir.replace(/\/+$/, '')) + '/' + name
}
function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

interface PaneProps {
  title: string
  icon: React.ReactNode
  data: SftpListResult | null
  loading: boolean
  error: string | null
  selected: Set<string>
  onToggle: (e: SftpEntry) => void
  onEnterDir: (path: string) => void
  onOpenFile: (e: SftpEntry) => void
  onRefresh: () => void
  pathInput: string
  setPathInput: (v: string) => void
  onGo: (path: string) => void
  accent: string
}

function FilePane(p: PaneProps): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-1 flex-col border-r border-border last:border-r-0">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-panel px-2.5">
        <span style={{ color: p.accent }}>{p.icon}</span>
        <span className="text-[12.5px] font-semibold">{p.title}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <IconButton size="sm" title="上级目录" disabled={!p.data?.parent} onClick={() => p.data?.parent && p.onGo(p.data.parent)}>
            <ArrowUp size={13} />
          </IconButton>
          <IconButton size="sm" title="刷新" onClick={p.onRefresh}>
            <RefreshCw size={13} />
          </IconButton>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <IconButton size="sm" title="回到根目录/主目录" onClick={() => p.onGo(p.title.includes('本地') ? '~' : '/')}>
          <HardDrive size={13} />
        </IconButton>
        <input
          className="field-sm min-w-0 flex-1 field-mono text-[11.5px]"
          value={p.pathInput}
          onChange={(e) => p.setPathInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && p.onGo(p.pathInput)}
          placeholder="输入路径后回车"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {p.loading && !p.data ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
        ) : p.error ? (
          <div className="p-3 text-[12px] text-destructive break-all">{p.error}</div>
        ) : (
          <div className="py-1">
            {p.data?.parent && (
              <button className="flex h-[28px] w-full items-center gap-2 px-2.5 text-left text-[12.5px] text-muted-foreground hover:bg-muted/70" onDoubleClick={() => p.onGo(p.data!.parent!)} onClick={() => p.onGo(p.data!.parent!)}>
                <ArrowLeft size={13} /> ..
              </button>
            )}
            {p.data?.entries.map((e) => {
              const sel = p.selected.has(e.path)
              return (
                <div
                  key={e.path}
                  className={cn('flex h-[28px] cursor-pointer items-center gap-2 px-2.5 text-[12.5px] hover:bg-muted/70', sel && 'bg-accent')}
                  onClick={() => p.onToggle(e)}
                  onDoubleClick={() => (e.type === 'directory' ? p.onEnterDir(e.path) : p.onOpenFile(e))}
                  title={`${e.path}\n${e.permissions} · ${fmtBytes(e.size)} · ${fmtTime(e.mtime)}`}
                >
                  {e.type === 'directory' ? <Folder size={14} className="shrink-0 text-amber-500" /> : <span className="w-[14px] shrink-0 text-center text-[11px] text-muted-foreground">·</span>}
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className="w-[66px] shrink-0 text-right text-[10.5px] text-muted-foreground">{e.type === 'directory' ? '' : fmtBytes(e.size)}</span>
                  <span className="w-[92px] shrink-0 text-right text-[10.5px] text-muted-foreground">{e.mtime ? fmtTime(e.mtime).slice(5, 16) : ''}</span>
                </div>
              )
            })}
            {p.data && p.data.entries.length === 0 && <div className="py-6 text-center text-[12px] text-muted-foreground">（空目录）</div>}
          </div>
        )}
      </div>
    </div>
  )
}

export function SftpBrowser({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connectionId = tab.params.connectionId ?? ''
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const conn = connections.find((c) => c.id === connectionId)

  // 远程面板
  const [rPath, setRPath] = useState(tab.params.path || '/')
  const [rPathInput, setRPathInput] = useState(tab.params.path || '/')
  const [rData, setRData] = useState<SftpListResult | null>(null)
  const [rLoading, setRLoading] = useState(false)
  const [rErr, setRErr] = useState<string | null>(null)
  const [rSel, setRSel] = useState<Set<string>>(new Set())
  // 本地面板
  const [lPath, setLPath] = useState('')
  const [lPathInput, setLPathInput] = useState('')
  const [lData, setLData] = useState<SftpListResult | null>(null)
  const [lLoading, setLLoading] = useState(false)
  const [lErr, setLErr] = useState<string | null>(null)
  const [lSel, setLSel] = useState<Set<string>>(new Set())

  const [transfers, setTransfers] = useState<TransferProgress[]>([])
  const [editFile, setEditFile] = useState<{ connectionId?: string; path: string } | null>(null)
  const [inputModal, setInputModal] = useState<{ type: 'mkdir' | 'rename'; value: string } | null>(null)
  const [search, setSearch] = useState<{ kw: string; results: SftpEntry[] | null } | null>(null)

  const loadRemote = useCallback(
    async (path: string) => {
      if (!connectionId) return
      setRLoading(true)
      setRErr(null)
      try {
        const res = await api.sftp.list(connectionId, path)
        setRData(res)
        setRPath(res.path)
        setRPathInput(res.path)
        setRSel(new Set())
      } catch (e) {
        setRErr(errMsg(e))
      } finally {
        setRLoading(false)
      }
    },
    [connectionId]
  )

  const loadLocal = useCallback(async (path: string) => {
    setLLoading(true)
    setLErr(null)
    try {
      const res = await api.sftp.localList(path)
      setLData(res)
      setLPath(res.path)
      setLPathInput(res.path)
      setLSel(new Set())
    } catch (e) {
      setLErr(errMsg(e))
    } finally {
      setLLoading(false)
    }
  }, [])

  useEffect(() => {
    if (connectionId) void loadRemote(tab.params.path || '/')
    void api.app
      .home()
      .then((h) => loadLocal(h))
      .catch(() => loadLocal('.'))
    const off = api.events.onSftpProgress((p) => {
      setTransfers((list) => {
        const idx = list.findIndex((t) => t.id === p.id)
        if (idx < 0) return [...list, p]
        const next = [...list]
        next[idx] = p
        return next
      })
    })
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId])

  const startTransfer = async (direction: 'upload' | 'download', localPath: string, remotePath: string): Promise<void> => {
    const id = uid('tr_')
    const base: TransferProgress = {
      id,
      connectionId,
      direction,
      fileName: baseName(direction === 'upload' ? localPath : remotePath),
      localPath,
      remotePath,
      transferred: 0,
      total: 0,
      percent: 0,
      status: 'running'
    }
    setTransfers((l) => [...l, base])
    try {
      if (direction === 'upload') await api.sftp.upload(connectionId, localPath, remotePath, id)
      else await api.sftp.download(connectionId, remotePath, localPath, id)
      setTransfers((l) => l.map((t) => (t.id === id ? { ...t, status: 'done', percent: 100 } : t)))
      toast('success', `${direction === 'upload' ? '上传' : '下载'}完成：${base.fileName}`)
      void loadRemote(rPath)
      void loadLocal(lPath || '~')
    } catch (e) {
      const msg = errMsg(e)
      setTransfers((l) => l.map((t) => (t.id === id ? { ...t, status: /cancel/i.test(msg) ? 'cancelled' : 'error', error: msg } : t)))
      if (!/cancel/i.test(msg)) toast('error', `${direction === 'upload' ? '上传' : '下载'}失败：${msg}`)
      else toast('info', '传输已取消')
    }
  }

  const uploadSelected = async (): Promise<void> => {
    const files = (lData?.entries ?? []).filter((e) => lSel.has(e.path) && e.type !== 'directory')
    if (files.length === 0) return toast('info', '请先在本地（左侧）选择要上传的文件')
    for (const f of files) await startTransfer('upload', f.path, joinRemote(rPath, f.name))
  }

  const downloadSelected = async (): Promise<void> => {
    const files = (rData?.entries ?? []).filter((e) => rSel.has(e.path) && e.type !== 'directory')
    if (files.length === 0) return toast('info', '请先在远程（右侧）选择要下载的文件')
    const dir = await api.dialog.pickDirectory('选择下载保存目录')
    if (!dir) return
    for (const f of files) await startTransfer('download', `${dir.replace(/[\\/]+$/, '')}/${f.name}`, f.path)
  }

  const deleteSelectedRemote = async (): Promise<void> => {
    const items = (rData?.entries ?? []).filter((e) => rSel.has(e.path))
    if (items.length === 0) return
    const ok = await confirm({
      title: '删除远程文件',
      message: `确定删除远程的 ${items.length} 项吗？目录会递归删除，此操作不可撤销。`,
      details: items.map((i) => i.path),
      tone: 'danger',
      confirmLabel: '删除',
      requireCheck: '我确认要删除以上远程文件/目录'
    })
    if (!ok) return
    for (const it of items) {
      try {
        await api.sftp.delete(connectionId, it.path, true)
      } catch (e) {
        toast('error', `删除 ${it.name} 失败：${errMsg(e)}`)
      }
    }
    toast('success', '删除完成')
    void loadRemote(rPath)
  }

  const doInputModal = async (): Promise<void> => {
    if (!inputModal || !inputModal.value.trim()) return
    try {
      if (inputModal.type === 'mkdir') {
        await api.sftp.mkdir(connectionId, joinRemote(rPath, inputModal.value.trim()))
        toast('success', '目录已创建')
      } else {
        const sel = [...rSel][0]
        if (sel) {
          await api.sftp.rename(connectionId, sel, joinRemote(rPath, inputModal.value.trim()))
          toast('success', '重命名成功')
        }
      }
      setInputModal(null)
      void loadRemote(rPath)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const runSearch = async (): Promise<void> => {
    const kw = promptSearch.current?.value.trim()
    if (!kw) return
    try {
      const results = await api.sftp.search(connectionId, rPath, kw)
      setSearch({ kw, results })
    } catch (e) {
      toast('error', '搜索失败：' + errMsg(e))
    }
  }

  const promptSearch = useMemo(() => ({ current: null as HTMLInputElement | null }), [])
  void promptSearch

  const activeTransfers = transfers.filter((t) => t.status !== 'done')

  if (!conn) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Server size={26} />
        该标签页缺少 SSH 连接信息
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 工具栏 */}
      <div className="flex h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-panel px-2.5">
        <FolderOpen size={14} className="text-indigo-500" />
        <span className="text-[13px] font-semibold">SFTP</span>
        <span className="text-[11.5px] text-muted-foreground">{conn.name} · {conn.config.username}@{conn.config.host}</span>
        <Badge color={rErr ? 'red' : 'green'}>{rErr ? '未连接' : 'SFTP 就绪'}</Badge>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button variant="outline" size="sm" icon={<FolderPlus size={13} />} onClick={() => setInputModal({ type: 'mkdir', value: '' })}>
          新建文件夹
        </Button>
        <Button variant="outline" size="sm" icon={<Pencil size={13} />} disabled={rSel.size !== 1} onClick={() => setInputModal({ type: 'rename', value: baseName([...rSel][0] ?? '') })}>
          重命名
        </Button>
        <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} disabled={rSel.size === 0} onClick={() => void deleteSelectedRemote()}>
          删除远程
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button variant="ghost" size="sm" icon={<ArrowUpFromLine size={13} />} disabled={lSel.size === 0} onClick={() => void uploadSelected()} title="把左侧本地选中的文件上传到右侧当前目录">
          上传 →
        </Button>
        <Button variant="ghost" size="sm" icon={<ArrowDownToLine size={13} />} disabled={rSel.size === 0} onClick={() => void downloadSelected()} title="把右侧远程选中的文件下载到本地">
          ← 下载
        </Button>
        <div className="ml-auto flex items-center gap-1">
          <Search size={13} className="text-muted-foreground" />
          <input
            ref={(el) => {
              promptSearch.current = el
            }}
            className="field-sm w-[160px] text-[11.5px]"
            placeholder="搜索远程文件（Enter）"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void runSearch()
            }}
          />
        </div>
      </div>

      {/* 搜索面板 */}
      {search && (
        <div className="shrink-0 border-b border-border bg-panel px-3 py-2">
          <div className="mb-1 flex items-center gap-2 text-[12px]">
            <span className="font-medium">在 {rPath} 下搜索「{search.kw}」</span>
            {search.results === null ? <Spinner size={12} /> : <span className="text-muted-foreground">{search.results.length} 个结果</span>}
            <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setSearch(null)}>
              <X size={13} />
            </button>
          </div>
          {search.results && (
            <div className="max-h-[140px] space-y-0.5 overflow-y-auto">
              {search.results.map((r) => (
                <div key={r.path} className="flex items-center gap-2 rounded px-1.5 py-1 text-[12px] hover:bg-muted/70">
                  <Folder size={12} className="text-amber-500" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{r.path}</span>
                  <button
                    className="text-[11px] text-primary hover:underline"
                    onClick={() => {
                      const dir = r.type === 'directory' ? r.path : r.path.slice(0, r.path.lastIndexOf('/')) || '/'
                      void loadRemote(dir)
                    }}
                  >
                    打开目录
                  </button>
                  {r.type !== 'directory' && (
                    <button className="text-[11px] text-primary hover:underline" onClick={() => setEditFile({ connectionId, path: r.path })}>
                      编辑
                    </button>
                  )}
                </div>
              ))}
              {search.results.length === 0 && <div className="text-[12px] text-muted-foreground">没有匹配的文件</div>}
            </div>
          )}
        </div>
      )}

      {/* 双栏 */}
      <div className="flex min-h-0 flex-1">
        <FilePane
          title="本地文件"
          icon={<HardDrive size={14} />}
          accent="#0f766e"
          data={lData}
          loading={lLoading}
          error={lErr}
          selected={lSel}
          pathInput={lPathInput}
          setPathInput={setLPathInput}
          onGo={(p) => void loadLocal(p)}
          onRefresh={() => void loadLocal(lPath || '~')}
          onToggle={(e) => setLSel((s) => { const n = new Set(s); if (n.has(e.path)) n.delete(e.path); else n.add(e.path); return n })}
          onEnterDir={(p) => void loadLocal(p)}
          onOpenFile={(e) => setEditFile({ connectionId: undefined, path: e.path })}
        />
        <FilePane
          title="远程文件"
          icon={<Server size={14} />}
          accent="#4f46e5"
          data={rData}
          loading={rLoading}
          error={rErr}
          selected={rSel}
          pathInput={rPathInput}
          setPathInput={setRPathInput}
          onGo={(p) => void loadRemote(p)}
          onRefresh={() => void loadRemote(rPath)}
          onToggle={(e) => setRSel((s) => { const n = new Set(s); if (n.has(e.path)) n.delete(e.path); else n.add(e.path); return n })}
          onEnterDir={(p) => void loadRemote(p)}
          onOpenFile={(e) => setEditFile({ connectionId, path: e.path })}
        />
      </div>

      {/* 传输进度 */}
      {transfers.length > 0 && (
        <div className="max-h-[130px] shrink-0 overflow-y-auto border-t border-border bg-panel px-3 py-2">
          <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
            <span>传输列表（{activeTransfers.length} 进行中 / 共 {transfers.length}）</span>
            <button className="hover:text-foreground" onClick={() => setTransfers((l) => l.filter((t) => t.status === 'running'))}>
              清除已完成
            </button>
          </div>
          <div className="space-y-1">
            {transfers.slice(-6).map((t) => (
              <div key={t.id} className="flex items-center gap-2 text-[11.5px]">
                <span className="w-[16px]">{t.direction === 'upload' ? '↑' : '↓'}</span>
                <span className="w-[150px] truncate font-mono">{t.fileName}</span>
                <div className="relative h-[6px] flex-1 overflow-hidden rounded-full bg-muted">
                  <div className={cn('h-full rounded-full transition-all', t.status === 'error' ? 'bg-destructive' : t.status === 'done' ? 'bg-emerald-500' : t.status === 'cancelled' ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${t.status === 'done' ? 100 : Math.max(2, t.percent)}%` }} />
                </div>
                <span className="w-[120px] text-right text-muted-foreground">
                  {t.status === 'running' ? `${fmtBytes(t.transferred)}${t.total ? ' / ' + fmtBytes(t.total) : ''}` : t.status === 'done' ? '完成' : t.status === 'cancelled' ? '已取消' : '失败'}
                </span>
                {t.status === 'running' && (
                  <button className="text-[11px] text-muted-foreground hover:text-destructive" onClick={() => void api.sftp.cancelTransfer(t.id)}>
                    取消
                  </button>
                )}
                {t.status === 'error' && (
                  <button className="text-[11px] text-primary hover:underline" onClick={() => void startTransfer(t.direction, t.localPath, t.remotePath)}>
                    重试
                  </button>
                )}
                {t.error && <span className="max-w-[180px] truncate text-destructive" title={t.error}>{t.error}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-panel px-3 text-[11px] text-muted-foreground">
        <span>双击目录进入 / 双击文件在编辑器中打开（远程保存会检测外部变更）</span>
        <span className="ml-auto">本地已选 {lSel.size} · 远程已选 {rSel.size}</span>
      </div>

      {/* 新建文件夹 / 重命名 */}
      <Modal
        open={!!inputModal}
        onClose={() => setInputModal(null)}
        title={inputModal?.type === 'mkdir' ? '新建远程文件夹' : '重命名远程文件/目录'}
        width={420}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setInputModal(null)}>取消</Button>
            <Button variant="primary" size="md" onClick={() => void doInputModal()}>确定</Button>
          </>
        }
      >
        <Field label={inputModal?.type === 'mkdir' ? `将在 ${rPath} 下创建` : '新名称'}>
          <Input autoFocus mono value={inputModal?.value ?? ''} onChange={(e) => setInputModal((m) => (m ? { ...m, value: e.target.value } : m))} onKeyDown={(e) => e.key === 'Enter' && void doInputModal()} placeholder={inputModal?.type === 'mkdir' ? '例如：logs' : ''} />
        </Field>
      </Modal>

      {/* 文件编辑弹窗 */}
      <Modal
        open={!!editFile}
        onClose={() => setEditFile(null)}
        title={<span className="font-mono text-[12.5px]">{editFile?.connectionId ? '远程文件' : '本地文件'} · {editFile?.path}</span>}
        width="min(1080px, 92vw)"
        bodyClassName="!p-0 h-[68vh]"
      >
        {editFile && <FileEditorPane connectionId={editFile.connectionId} path={editFile.path} onSaved={() => { void loadRemote(rPath); void loadLocal(lPath || '~'); void loadRemote(rPath) }} />}
      </Modal>
    </div>
  )
}