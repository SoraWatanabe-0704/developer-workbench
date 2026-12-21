import { useEffect, useState } from 'react'
import { ArrowRightLeft, Bot, ChevronDown, ChevronRight, Columns3, Database as DbIcon, Download, FolderTree, GitCompare, Pencil, Plus, RefreshCw, Server, SquareTerminal, Terminal, Trash2, Layers, Search, Braces, Table2, Upload, Wrench } from 'lucide-react'
import type { Connection, DbObjectType, DbObjects } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg, KIND_COLORS, KIND_SHORT, cn, connectionSubtitle } from '../../lib/utils'
import { openSshTerminal } from '../../lib/terminal'
import { ConnectionModal } from '../ConnectionModal'
import { Badge, Empty, IconButton, Spinner } from '../ui'
import { askAiAboutDbObject } from '../../lib/aiActions'
import { CreateTableModal, DumpRestoreModal, SchemaCompareModal } from '../DbDialogs'
import { PortForwardModal } from '../SshExtras'
import { EsAdminModal } from '../EsExtras'

// ------------------------------ 通用小组件 ------------------------------

export function SidebarHeader({ title, children }: { title: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</span>
      <div className="flex items-center gap-0.5">{children}</div>
    </div>
  )
}

export function KindBadge({ conn }: { conn: Connection }): React.JSX.Element {
  return (
    <span
      className="inline-flex h-[18px] min-w-[26px] shrink-0 items-center justify-center rounded px-1 text-[9.5px] font-bold leading-none text-white"
      style={{ background: KIND_COLORS[conn.kind] }}
    >
      {KIND_SHORT[conn.kind]}
    </span>
  )
}

function ConnRow({ conn, active, depth = 0, expandable, expanded, onToggleExpand, onDoubleClick, onClick, actions, primaryAction, onEdit, title }: {
  conn: Connection
  title?: string
  active?: boolean
  depth?: number
  expandable?: boolean
  expanded?: boolean
  onToggleExpand?: (e: React.MouseEvent) => void
  onDoubleClick?: () => void
  onClick?: () => void
  actions?: React.ReactNode
  /** 常驻显示的主操作按钮（不随 hover 隐藏），如连接行的 SQL 打开按钮 */
  primaryAction?: React.ReactNode
  onEdit?: () => void
}): React.JSX.Element {
  return (
    <div
      className={cn('group flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md pr-1.5 text-[12.5px] transition-colors hover:bg-muted/70', active && 'bg-accent text-accent-foreground')}
      style={{ paddingLeft: 8 + depth * 14 }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {expandable ? (
        <button className="flex h-4 w-4 items-center justify-center text-muted-foreground hover:text-foreground" onClick={onToggleExpand}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
      ) : (
        <span className="w-4" />
      )}
      <KindBadge conn={conn} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium leading-tight">{conn.name}</div>
      </div>
      {conn.environmentId && <EnvDot envId={conn.environmentId} />}
      {/* 悬停辅助按钮固定占位（opacity 切换），避免 hover 时把右侧常驻的打开 SQL 图标挤走 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <div className="pointer-events-none flex items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
          {actions}
          {onEdit && (
            <IconButton
              size="sm"
              title="编辑连接"
              onClick={(e) => {
                e.stopPropagation()
                onEdit()
              }}
            >
              <Pencil size={12} />
            </IconButton>
          )}
        </div>
        {primaryAction}
      </div>
    </div>
  )
}

export function EnvDot({ envId }: { envId: string }): React.JSX.Element | null {
  const env = useApp((s) => s.environments.find((e) => e.id === envId))
  if (!env) return null
  return <span title={`环境：${env.name}`} className="h-2 w-2 shrink-0 rounded-full" style={{ background: env.color }} />
}

function TreeItem({ label, icon, depth, onClick, onDoubleClick, title, badge, action, active }: {
  label: string
  icon?: React.ReactNode
  depth: number
  onClick?: () => void
  onDoubleClick?: () => void
  title?: string
  badge?: React.ReactNode
  action?: React.ReactNode
  active?: boolean
}): React.JSX.Element {
  return (
    <div
      className={cn('group flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md pr-1.5 text-[12.5px] text-foreground/85 hover:bg-muted/70', active && 'bg-accent text-accent-foreground')}
      style={{ paddingLeft: 26 + depth * 14 }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      title={title}
    >
      {icon}
      <span className={cn('min-w-0 flex-1 truncate', title === undefined ? '' : '')}>{label}</span>
      {badge}
      {action && <span className="hidden group-hover:flex">{action}</span>}
    </div>
  )
}

// ------------------------------ 数据库浏览器 ------------------------------

function SqlTableNode({ connId, database, schema, table, kind }: { connId: string; database?: string; schema?: string; table: string; kind: 'table' | 'view' }): React.JSX.Element {
  const openTab = useApp((s) => s.openTab)
  const explainView = async (): Promise<void> => {
    const res = await askAiAboutDbObject({ connectionId: connId, database, schema }, 'view', table)
    if (!res.ok && res.message) useApp.getState().toast('error', res.message)
  }
  return (
    <TreeItem
      label={table}
      depth={3}
      icon={kind === 'view' ? <Search size={12} className="shrink-0 text-purple-500" /> : <Table2 size={12} className="shrink-0 text-teal-600 dark:text-teal-400" />}
      onClick={() => openTab({ type: 'table-data', title: `${table}`, params: { connectionId: connId, database, schema, table }, dedupeKey: `table-data:${connId}:${database ?? ''}:${table}` })}
      title={`${table}（单击查看数据）`}
      action={
        <span className="flex items-center">
          {kind === 'view' && (
            <IconButton
              size="sm"
              title="AI 解释视图定义"
              onClick={(e) => {
                e.stopPropagation()
                void explainView()
              }}
            >
              <Bot size={12} />
            </IconButton>
          )}
          <IconButton
            size="sm"
            title="查看表结构"
            onClick={(e) => {
              e.stopPropagation()
              openTab({ type: 'table-structure', title: `结构 · ${table}`, params: { connectionId: connId, database, schema, table }, dedupeKey: `table-structure:${connId}:${database ?? ''}:${table}` })
            }}
          >
            <Braces size={12} />
          </IconButton>
        </span>
      }
    />
  )
}

function DbObjectsList({ connId, database, schema }: { connId: string; database?: string; schema?: string }): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const [objs, setObjs] = useState<DbObjects | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showMore, setShowMore] = useState(false)
  const [explainingKey, setExplainingKey] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  const explainObj = async (type: DbObjectType, name: string): Promise<void> => {
    const key = `${type}:${name}`
    setExplainingKey(key)
    const res = await askAiAboutDbObject({ connectionId: connId, database, schema }, type, name)
    setExplainingKey(null)
    if (!res.ok && res.message) toast('error', res.message)
  }
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.db
      .listObjects(connId, database)
      .then((o) => alive && setObjs(o))
      .catch((e) => alive && setError(errMsg(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [connId, database, reloadKey])
  if (loading && !objs) return <div className="flex items-center gap-1.5 py-1 pl-12 text-[12px] text-muted-foreground"><Spinner size={11} /> 加载对象…</div>
  if (error) return <div className="py-1 pl-12 pr-2 text-[11.5px] text-destructive break-all">{error}</div>
  if (!objs) return <></>
  const empty = objs.tables.length + objs.views.length + objs.procedures.length + objs.functions.length + objs.triggers.length === 0
  return (
    <div>
      <div className="flex h-[26px] items-center pl-8">
        <button
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] text-primary hover:bg-muted/70"
          onClick={() => setCreateOpen(true)}
          title="在当前库中新建表"
        >
          <Plus size={12} /> 新建表
        </button>
      </div>
      <CreateTableModal open={createOpen} connectionId={connId} database={database} schema={schema} onClose={() => setCreateOpen(false)} onDone={() => setReloadKey((k) => k + 1)} />
      {empty && <div className="py-1 pl-12 text-[12px] text-muted-foreground">（空库：没有表）</div>}
      {objs.tables.map((t) => (
        <SqlTableNode key={t} connId={connId} database={database} schema={schema} table={t} kind="table" />
      ))}
      {objs.views.map((t) => (
        <SqlTableNode key={'v:' + t} connId={connId} database={database} schema={schema} table={t} kind="view" />
      ))}
      {(objs.procedures.length > 0 || objs.functions.length > 0 || objs.triggers.length > 0) && (
        <>
          <button className="mt-0.5 pl-12 text-[11.5px] text-primary hover:underline" onClick={() => setShowMore((v) => !v)}>
            {showMore ? '收起' : `更多对象（存储过程 ${objs.procedures.length} · 函数 ${objs.functions.length} · 触发器 ${objs.triggers.length}）`}
          </button>
          {showMore && (
            <div className="py-1 pl-12 pr-2 text-[11.5px] text-muted-foreground">
              {([
                ['procedure', 'PROC', objs.procedures, 'p:'],
                ['function', 'FUNC', objs.functions, 'f:'],
                ['trigger', 'TRIGGER', objs.triggers, 't:']
              ] as [DbObjectType, string, string[], string][]).map(([type, label, list, prefix]) =>
                list.map((name) => (
                  <div key={prefix + name} className="group flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate" title={name}>{label} · {name}</span>
                    <button
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-primary disabled:opacity-50"
                      title={`AI 解释${type === 'procedure' ? '存储过程' : type === 'function' ? '函数' : '触发器'}定义（自动读取定义正文）`}
                      disabled={explainingKey === `${type}:${name}`}
                      onClick={() => void explainObj(type, name)}
                    >
                      {explainingKey === `${type}:${name}` ? <Spinner size={10} /> : <Bot size={11} />}
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function DbDatabaseNode({ conn, database }: { conn: Connection; database: string }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const openTab = useApp((s) => s.openTab)
  const activeTabId = useApp((s) => s.activeTabId)
  const tabs = useApp((s) => s.tabs)
  const activeTab = tabs.find((t) => t.id === activeTabId)
  const active = activeTab?.type === 'sql' && activeTab.params.connectionId === conn.id && activeTab.params.database === database
  const openSql = (): void => {
    // 选中数据库即打开（或聚焦）针对该库的 SQL 编辑窗，默认数据库已带入
    openTab({ type: 'sql', title: `SQL · ${conn.name}/${database}`, params: { connectionId: conn.id, database }, dedupeKey: `sql:${conn.id}:${database}` })
  }
  return (
    <div>
      <TreeItem
        label={database}
        depth={1}
        active={active}
        icon={
          <button
            className="flex h-4 w-4 items-center justify-center text-muted-foreground hover:text-foreground"
            title={expanded ? '收起表' : '展开表'}
            onClick={(e) => {
              e.stopPropagation()
              setExpanded((v) => !v)
            }}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        }
        onClick={openSql}
        title={`${database}（点击打开该库的 SQL 编辑器）`}
      />
      {expanded && <DbObjectsList connId={conn.id} database={database} schema={conn.kind === 'sqlserver' ? 'dbo' : undefined} />}
    </div>
  )
}

function DbConnItem({ conn, onEdit }: { conn: Connection; onEdit: () => void }): React.JSX.Element {
  const openTab = useApp((s) => s.openTab)
  const toast = useApp((s) => s.toast)
  const activeTabId = useApp((s) => s.activeTabId)
  const tabs = useApp((s) => s.tabs)
  const activeTab = tabs.find((t) => t.id === activeTabId)
  const [expanded, setExpanded] = useState(false)
  const [dbs, setDbs] = useState<string[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (force = false): Promise<void> => {
    if (conn.kind === 'sqlite') {
      if (force) await api.db.disconnect(conn.id).catch(() => undefined)
      setLoading(true)
      setError(null)
      try {
        // SQLite 无“库”层级，用占位列表触发对象加载
        setDbs(['main'])
      } catch (e) {
        setError(errMsg(e))
      } finally {
        setLoading(false)
      }
      return
    }
    if (force) await api.db.disconnect(conn.id).catch(() => undefined)
    setLoading(true)
    setError(null)
    try {
      const list = await api.db.listDatabases(conn.id)
      setDbs(Array.isArray(list) ? list : [])
    } catch (e) {
      setError(errMsg(e))
      setDbs(null)
    } finally {
      setLoading(false)
    }
  }

  const toggle = (e: React.MouseEvent): void => {
    e.stopPropagation()
    if (expanded) {
      setExpanded(false)
      return
    }
    setExpanded(true)
    if (!dbs) void load()
  }

  const openSql = (e: React.MouseEvent): void => {
    e.stopPropagation()
    openTab({ type: 'sql', title: `SQL · ${conn.name}`, params: { connectionId: conn.id, database: conn.config.database } })
  }

  return (
    <div>
      <ConnRow
        conn={conn}
        active={activeTab?.params.connectionId === conn.id && activeTab.type === 'sql'}
        expandable
        expanded={expanded}
        onToggleExpand={toggle}
        onClick={() => {
          setExpanded((v) => !v)
          if (!expanded && !dbs) void load()
        }}
        onEdit={onEdit}
        primaryAction={
          <button
            type="button"
            title="打开 SQL 编辑器"
            onClick={openSql}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-primary/35 bg-primary/10 text-primary transition-colors hover:border-primary/60 hover:bg-primary/20"
          >
            <Terminal size={13} />
          </button>
        }
        actions={
          <>
            <IconButton
              size="sm"
              title="刷新（断开重连）"
              onClick={(e) => {
                e.stopPropagation()
                setDbs(null)
                setExpanded(true)
                void load(true)
              }}
            >
              <RefreshCw size={12} />
            </IconButton>
          </>
        }
      />
      {expanded && (
        <div>
          {loading && <div className="flex items-center gap-1.5 py-1 pl-8 text-[12px] text-muted-foreground"><Spinner size={11} /> 连接中…</div>}
          {error && <div className="py-1 pl-8 pr-2 text-[11.5px] text-destructive break-all">{error}</div>}
          {dbs && conn.kind === 'sqlite' && <DbObjectsList connId={conn.id} />}
          {dbs &&
            conn.kind !== 'sqlite' &&
            dbs.map((d) => <DbDatabaseNode key={d} conn={conn} database={d} />)}
          {dbs && conn.kind !== 'sqlite' && dbs.length === 0 && <div className="py-1 pl-8 text-[12px] text-muted-foreground">没有可见的数据库</div>}
        </div>
      )}
      {!expanded && error && <div className="truncate py-0.5 pl-8 pr-2 text-[11px] text-destructive">{error}</div>}
    </div>
  )
}

export function DatabaseSidebar(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const [modal, setModal] = useState<{ open: boolean; kind?: Connection['kind']; editId?: string | null }>({ open: false })
  const [compareOpen, setCompareOpen] = useState(false)
  const [dumpMode, setDumpMode] = useState<'dump' | 'restore' | null>(null)
  const list = connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind)).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="数据库连接">
        <IconButton size="sm" title="Schema 对比" onClick={() => setCompareOpen(true)}>
          <GitCompare size={14} />
        </IconButton>
        <IconButton size="sm" title="导出 SQL Dump" onClick={() => setDumpMode('dump')}>
          <Download size={14} />
        </IconButton>
        <IconButton size="sm" title="执行 SQL 文件恢复" onClick={() => setDumpMode('restore')}>
          <Upload size={14} />
        </IconButton>
        <IconButton size="sm" title="新建数据库连接" onClick={() => setModal({ open: true, kind: 'mysql', editId: null })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {list.length === 0 ? (
          <Empty
            icon={<DbIcon size={28} />}
            title="还没有数据库连接"
            desc="支持 MySQL / PostgreSQL / Oracle / SQL Server / SQLite，点击右上角 + 新建。"
            action={<button className="text-[12.5px] font-medium text-primary hover:underline" onClick={() => setModal({ open: true, kind: 'mysql', editId: null })}>新建连接</button>}
          />
        ) : (
          list.map((c) => <DbConnItem key={c.id} conn={c} onEdit={() => setModal({ open: true, editId: c.id })} />)
        )}
      </div>
      <ConnectionModal
        open={modal.open}
        initialKind={modal.kind}
        kinds={DB_KINDS}
        editId={modal.editId}
        onClose={() => setModal({ open: false })}
        onDeleted={() => setModal({ open: false })}
      />
      <SchemaCompareModal open={compareOpen} defaultConnectionId={list[0]?.id} onClose={() => setCompareOpen(false)} />
      <DumpRestoreModal open={!!dumpMode} mode={dumpMode ?? 'dump'} defaultConnectionId={list[0]?.id} onClose={() => setDumpMode(null)} />
    </div>
  )
}

// ------------------------------ 服务器（SSH）浏览器 ------------------------------

function SshConnRow({ conn, onEdit }: { conn: Connection; onEdit: () => void }): React.JSX.Element {
  const openTab = useApp((s) => s.openTab)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    void api.ssh.status(conn.id).then((r) => setConnected(r.connected)).catch(() => undefined)
    return api.events.onSshStatus((p) => {
      if (p.connectionId === conn.id) setConnected(p.status === 'connected')
    })
  }, [conn.id])
  return (
    <ConnRow
      conn={conn}
      onEdit={onEdit}
      onDoubleClick={() => openSshTerminal(conn)}
      actions={
        <>
          <span title={connected ? 'SSH 已连接' : 'SSH 未连接'} className={cn('mx-0.5 h-2 w-2 rounded-full', connected ? 'bg-emerald-500' : 'bg-muted-foreground/40')} />
          <IconButton size="sm" title="打开 SSH 终端" onClick={(e) => { e.stopPropagation(); openSshTerminal(conn) }}>
            <SquareTerminal size={13} />
          </IconButton>
          <IconButton
            size="sm"
            title="SFTP 文件管理"
            onClick={(e) => {
              e.stopPropagation()
              openTab({ type: 'sftp', title: `SFTP · ${conn.name}`, params: { connectionId: conn.id, path: '.' }, dedupeKey: `sftp:${conn.id}` })
            }}
          >
            <FolderTree size={13} />
          </IconButton>
        </>
      }
      title={connectionSubtitle(conn)}
    />
  )
}

export function ServersSidebar(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const [modal, setModal] = useState<{ open: boolean; editId?: string | null }>({ open: false })
  const [forwardOpen, setForwardOpen] = useState(false)
  const list = connections.filter((c) => c.kind === 'ssh').sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="服务器（SSH）">
        <IconButton size="sm" title="端口转发管理" onClick={() => setForwardOpen(true)}>
          <ArrowRightLeft size={14} />
        </IconButton>
        <IconButton size="sm" title="新建 SSH 连接" onClick={() => setModal({ open: true, editId: null })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {list.length === 0 ? (
          <Empty icon={<Server size={28} />} title="还没有服务器" desc="新建 SSH 连接后即可打开交互式终端与 SFTP 文件管理。" action={<button className="text-[12.5px] font-medium text-primary hover:underline" onClick={() => setModal({ open: true, editId: null })}>新建 SSH 连接</button>} />
        ) : (
          <>
            {list.map((c) => (
              <SshConnRow key={c.id} conn={c} onEdit={() => setModal({ open: true, editId: c.id })} />
            ))}
            <div className="px-2 pt-3 text-[11px] leading-relaxed text-muted-foreground">双击连接打开 SSH 终端；SFTP 图标进入文件管理；也支持跳板机与私钥认证。</div>
          </>
        )}
      </div>
      <ConnectionModal open={modal.open} initialKind="ssh" kinds={['ssh']} editId={modal.editId} onClose={() => setModal({ open: false })} />
      <PortForwardModal open={forwardOpen} defaultConnectionId={list[0]?.id} onClose={() => setForwardOpen(false)} />
    </div>
  )
}

// ------------------------------ Redis 浏览器 ------------------------------

export function RedisSidebar(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const openTab = useApp((s) => s.openTab)
  const [modal, setModal] = useState<{ open: boolean; editId?: string | null }>({ open: false })
  const list = connections.filter((c) => c.kind === 'redis').sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="Redis 连接">
        <IconButton size="sm" title="新建 Redis 连接" onClick={() => setModal({ open: true, editId: null })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {list.length === 0 ? (
          <Empty icon={<Layers size={28} />} title="还没有 Redis 连接" desc="支持 Standalone / Sentinel / Cluster，TLS 与 ACL 认证。" action={<button className="text-[12.5px] font-medium text-primary hover:underline" onClick={() => setModal({ open: true, editId: null })}>新建 Redis 连接</button>} />
        ) : (
          list.map((c) => (
            <ConnRow
              key={c.id}
              conn={c}
              onEdit={() => setModal({ open: true, editId: c.id })}
              onDoubleClick={() => openTab({ type: 'redis-browser', title: `Redis · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `redis:${c.id}` })}
              actions={
                <>
                  <IconButton size="sm" title="Key 浏览器" onClick={(e) => { e.stopPropagation(); openTab({ type: 'redis-browser', title: `Redis · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `redis:${c.id}` }) }}>
                    <Layers size={13} />
                  </IconButton>
                  <IconButton size="sm" title="命令控制台" onClick={(e) => { e.stopPropagation(); openTab({ type: 'redis-command', title: `Redis 命令 · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `redis-cmd:${c.id}` }) }}>
                    <Terminal size={13} />
                  </IconButton>
                </>
              }
            />
          ))
        )}
      </div>
      <ConnectionModal open={modal.open} initialKind="redis" kinds={['redis']} editId={modal.editId} onClose={() => setModal({ open: false })} />
    </div>
  )
}

// ------------------------------ Elasticsearch 浏览器 ------------------------------

function EsConnItem({ conn, onEdit }: { conn: Connection; onEdit: () => void }): React.JSX.Element {
  const openTab = useApp((s) => s.openTab)
  const [expanded, setExpanded] = useState(false)
  const [indices, setIndices] = useState<{ name: string; health: string; docsCount: number }[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [kw, setKw] = useState('')

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await api.es.listIndices(conn.id, kw.trim() ? `*${kw.trim()}*` : undefined)
      setIndices(list.map((i) => ({ name: i.name, health: i.health, docsCount: i.docsCount })))
    } catch (e) {
      setError(errMsg(e))
      setIndices(null)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <ConnRow
        conn={conn}
        expandable
        expanded={expanded}
        onToggleExpand={(e) => {
          e.stopPropagation()
          setExpanded((v) => !v)
          if (!expanded && !indices) void load()
        }}
        onClick={() => {
          setExpanded((v) => !v)
          if (!expanded && !indices) void load()
        }}
        onEdit={onEdit}
        actions={
          <IconButton size="sm" title="DSL 控制台" onClick={(e) => { e.stopPropagation(); openTab({ type: 'es-dsl', title: `ES DSL · ${conn.name}`, params: { connectionId: conn.id }, dedupeKey: `es-dsl:${conn.id}` }) }}>
            <Braces size={13} />
          </IconButton>
        }
      />
      {expanded && (
        <div className="pb-1">
          <div className="flex items-center gap-1 py-1 pl-8 pr-2">
            <input
              className="field-sm min-w-0 flex-1 text-[11.5px]"
              placeholder="过滤索引名（支持 * 通配）"
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void load()}
            />
            <IconButton size="sm" title="刷新索引" onClick={() => void load()}>
              <RefreshCw size={12} />
            </IconButton>
          </div>
          {loading && <div className="flex items-center gap-1.5 py-1 pl-9 text-[12px] text-muted-foreground"><Spinner size={11} /> 加载索引…</div>}
          {error && <div className="py-1 pl-9 pr-2 text-[11.5px] text-destructive break-all">{error}</div>}
          {indices && indices.length === 0 && <div className="py-1 pl-9 text-[12px] text-muted-foreground">没有匹配的索引</div>}
          {indices?.map((idx) => (
            <TreeItem
              key={idx.name}
              label={idx.name}
              depth={1}
              icon={<Search size={12} className="shrink-0 text-amber-600" />}
              badge={<Badge color={idx.health === 'green' ? 'green' : idx.health === 'yellow' ? 'amber' : 'red'}>{idx.health}</Badge>}
              onClick={() => openTab({ type: 'es-index', title: `ES · ${idx.name}`, params: { connectionId: conn.id, index: idx.name }, dedupeKey: `es-index:${conn.id}:${idx.name}` })}
              title={`${idx.name} · ${idx.docsCount} 条文档`}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function EsSidebar(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const [modal, setModal] = useState<{ open: boolean; editId?: string | null }>({ open: false })
  const [adminOpen, setAdminOpen] = useState(false)
  const list = connections.filter((c) => c.kind === 'elasticsearch').sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="Elasticsearch">
        <IconButton size="sm" title="索引管理（模板 / 别名 / 快照 / Reindex）" onClick={() => setAdminOpen(true)}>
          <Wrench size={13} />
        </IconButton>
        <IconButton size="sm" title="新建 ES 连接" onClick={() => setModal({ open: true, editId: null })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {list.length === 0 ? (
          <Empty icon={<Search size={28} />} title="还没有 ES 连接" desc="支持 Basic / API Key 认证与 HTTPS，连接后可浏览索引、搜索文档、执行 DSL。" action={<button className="text-[12.5px] font-medium text-primary hover:underline" onClick={() => setModal({ open: true, editId: null })}>新建 ES 连接</button>} />
        ) : (
          list.map((c) => <EsConnItem key={c.id} conn={c} onEdit={() => setModal({ open: true, editId: c.id })} />)
        )}
      </div>
      <ConnectionModal open={modal.open} initialKind="elasticsearch" kinds={['elasticsearch']} editId={modal.editId} onClose={() => setModal({ open: false })} />
      <EsAdminModal open={adminOpen} onClose={() => setAdminOpen(false)} />
    </div>
  )
}

export function TreeActionDelete({ onDelete }: { onDelete: () => void }): React.JSX.Element {
  return (
    <IconButton size="sm" title="删除" onClick={(e) => { e.stopPropagation(); onDelete() }}>
      <Trash2 size={12} />
    </IconButton>
  )
}