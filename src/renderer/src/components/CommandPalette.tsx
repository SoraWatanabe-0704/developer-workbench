import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AppWindow,
  Bot,
  CopyPlus,
  Database,
  FileClock,
  Globe2,
  Layers,
  Moon,
  PlugZap,
  Search,
  Send,
  Server,
  Settings as SettingsIcon,
  SquareTerminal,
  Sun,
  Table2,
  Terminal
} from 'lucide-react'
import { CONNECTION_KIND_META, type ApiItem, type Connection } from '@shared/types'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { api, cn, connectionSubtitle } from '../lib/utils'
import { openLocalTerminal, openSshTerminal } from '../lib/terminal'

interface PaletteItem {
  id: string
  group: string
  title: string
  subtitle?: string
  icon?: React.ReactNode
  shortcut?: string
  run: () => void
}

export function CommandPalette(): React.JSX.Element | null {
  const open = useApp((s) => s.paletteOpen)
  const mode = useApp((s) => s.paletteMode)
  const setPalette = useApp((s) => s.setPalette)
  const connections = useApp((s) => s.connections)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const openTab = useApp((s) => s.openTab)
  const updateSettings = useApp((s) => s.updateSettings)
  const updateLayout = useApp((s) => s.updateLayout)
  const settings = useApp((s) => s.settings)

  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [apiItems, setApiItems] = useState<ApiItem[]>([])
  const [tables, setTables] = useState<{ conn: Connection; name: string }[]>([])
  const [tablesLoading, setTablesLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const tablesLoaded = useRef(false)
  const tablesLoadingRef = useRef(false)

  // 打开时重置
  useEffect(() => {
    if (!open) return
    setQuery('')
    setIndex(0)
    setTimeout(() => inputRef.current?.focus(), 0)
    void api.api
      .listItems()
      .then((items) => setApiItems(items.filter((i) => i.type === 'request')))
      .catch(() => setApiItems([]))
    if (!tablesLoaded.current && !tablesLoadingRef.current) {
      tablesLoadingRef.current = true
      setTablesLoading(true)
      const dbConns = useApp
        .getState()
        .connections.filter((c) => CONNECTION_KIND_META[c.kind].isDatabase)
        .slice(0, 4)
      void Promise.allSettled(
        dbConns.map(async (conn) => {
          let db: string | undefined
          try {
            const dbs = await api.db.listDatabases(conn.id)
            db = dbs[0]
          } catch {
            return []
          }
          const objs = await api.db.listObjects(conn.id, db)
          return objs.tables.map((t) => ({ conn, name: t, database: db }))
        })
      ).then((results) => {
        const merged: { conn: Connection; name: string; database?: string }[] = []
        for (const r of results) if (r.status === 'fulfilled') merged.push(...r.value)
        setTables(merged as { conn: Connection; name: string }[])
        tablesLoaded.current = true
        tablesLoadingRef.current = false
        setTablesLoading(false)
      })
    }
  }, [open])

  const paletteItems = useMemo((): PaletteItem[] => {
    const commands: PaletteItem[] = [
      { id: 'm:dashboard', group: '模块', title: '打开：首页 Dashboard', icon: <Activity size={14} />, run: () => setActiveModule('dashboard') },
      { id: 'm:database', group: '模块', title: '打开：数据库管理', icon: <Database size={14} />, run: () => setActiveModule('database') },
      { id: 'm:servers', group: '模块', title: '打开：服务器（SSH / SFTP）', icon: <Server size={14} />, run: () => setActiveModule('servers') },
      { id: 'm:redis', group: '模块', title: '打开：Redis', icon: <Layers size={14} />, run: () => setActiveModule('redis') },
      { id: 'm:es', group: '模块', title: '打开：Elasticsearch', icon: <Search size={14} />, run: () => setActiveModule('elasticsearch') },
      { id: 'm:api', group: '模块', title: '打开：API Client', icon: <Send size={14} />, run: () => setActiveModule('api') },
      { id: 'm:connections', group: '模块', title: '打开：连接管理', icon: <PlugZap size={14} />, run: () => setActiveModule('connections') },
      { id: 'm:environments', group: '模块', title: '打开：环境管理', icon: <Globe2 size={14} />, run: () => setActiveModule('environments') },
      { id: 'm:logs', group: '模块', title: '打开：操作日志', icon: <FileClock size={14} />, run: () => setActiveModule('logs') },
      { id: 'm:settings', group: '模块', title: '打开：设置', icon: <SettingsIcon size={14} />, shortcut: settings.shortcuts.openSettings, run: () => setActiveModule('settings') },
      { id: 'a:terminal', group: '操作', title: '新建本地终端', icon: <SquareTerminal size={14} />, shortcut: 'Mod+T', run: () => openLocalTerminal() },
      { id: 'a:new-window', group: '窗口', title: '新建窗口', icon: <AppWindow size={14} />, shortcut: settings.shortcuts.newWindow || 'Mod+Shift+N', run: () => void useApp.getState().newWindow() },
      {
        id: 'a:tab-new-window',
        group: '窗口',
        title: '当前标签页：在新窗口中打开（保留原标签）',
        icon: <CopyPlus size={14} />,
        run: () => {
          const st = useApp.getState()
          if (st.activeTabId) void st.openTabInNewWindow(st.activeTabId)
          else st.toast('info', '当前没有激活的标签页')
        }
      },
      {
        id: 'a:tab-move-window',
        group: '窗口',
        title: '当前标签页：移到新窗口',
        icon: <AppWindow size={14} />,
        run: () => {
          const st = useApp.getState()
          if (st.activeTabId) void st.moveTabToWindow(st.activeTabId)
          else st.toast('info', '当前没有激活的标签页')
        }
      },
      { id: 'a:ai', group: '操作', title: settings.layout.aiPanelOpen ? '隐藏 AI 助手面板' : '显示 AI 助手面板', icon: <Bot size={14} />, shortcut: settings.shortcuts.toggleAi, run: () => updateLayout({ aiPanelOpen: !settings.layout.aiPanelOpen }) },
      { id: 'a:bottom', group: '操作', title: settings.layout.bottomPanelOpen ? '隐藏底部面板' : '显示底部面板（终端 / 输出 / 操作日志）', icon: <Terminal size={14} />, run: () => updateLayout({ bottomPanelOpen: !settings.layout.bottomPanelOpen }) },
      { id: 'a:sidebar', group: '操作', title: settings.layout.sidebarCollapsed ? '显示左侧边栏' : '隐藏左侧边栏', icon: <Layers size={14} />, run: () => updateLayout({ sidebarCollapsed: !settings.layout.sidebarCollapsed }) },
      { id: 'a:theme-light', group: '操作', title: '切换主题：浅色', icon: <Sun size={14} />, run: () => void updateSettings({ theme: 'light' }) },
      { id: 'a:theme-dark', group: '操作', title: '切换主题：深色', icon: <Moon size={14} />, run: () => void updateSettings({ theme: 'dark' }) },
      { id: 'a:theme-system', group: '操作', title: '切换主题：跟随系统', icon: <Activity size={14} />, run: () => void updateSettings({ theme: 'system' }) },
      {
        id: 'a:ai-clear',
        group: '操作',
        title: 'AI 助手：清空对话',
        icon: <Bot size={14} />,
        run: () => {
          useAiStore.getState().clear()
          useApp.getState().toast('success', 'AI 对话已清空')
        }
      },
      {
        id: 'a:ai-settings',
        group: '操作',
        title: 'AI 助手：管理模型配置',
        icon: <Bot size={14} />,
        run: () => {
          setActiveModule('settings')
          useApp.getState().setSettingsPath('ai')
        }
      }
    ]
    return commands
  }, [setActiveModule, openTab, updateSettings, updateLayout, settings.layout.aiPanelOpen, settings.layout.bottomPanelOpen, settings.layout.sidebarCollapsed, settings.shortcuts])

  const searchItems = useMemo((): PaletteItem[] => {
    const items: PaletteItem[] = []
    for (const c of connections) {
      const meta = CONNECTION_KIND_META[c.kind]
      const sub = `${meta.label} · ${connectionSubtitle(c)}`
      items.push({
        id: 'conn:' + c.id,
        group: '连接',
        title: c.name,
        subtitle: sub,
        icon: c.kind === 'ssh' ? <Server size={14} /> : c.kind === 'redis' ? <Layers size={14} /> : c.kind === 'elasticsearch' ? <Search size={14} /> : <Database size={14} />,
        run: () => {
          if (c.kind === 'ssh') {
            setActiveModule('servers')
          } else if (c.kind === 'redis') setActiveModule('redis')
          else if (c.kind === 'elasticsearch') setActiveModule('elasticsearch')
          else setActiveModule('database')
        }
      })
      if (c.kind === 'ssh') {
        items.push({ id: 'ssh-term:' + c.id, group: '连接', title: `打开 SSH 终端：${c.name}`, subtitle: `${c.config.username || 'root'}@${c.config.host ?? ''}`, icon: <SquareTerminal size={14} />, run: () => openSshTerminal(c) })
      }
    }
    for (const t of tables) {
      items.push({
        id: 'table:' + t.conn.id + ':' + t.name,
        group: '数据表',
        title: t.name,
        subtitle: `${t.conn.name}`,
        icon: <Table2 size={14} />,
        run: () => {
          setActiveModule('database')
          void api.db
            .listDatabases(t.conn.id)
            .then((dbs) => {
              openTab({ type: 'table-data', title: `${t.name} · 数据`, params: { connectionId: t.conn.id, database: dbs[0], table: t.name }, dedupeKey: `table-data:${t.conn.id}:${t.name}` })
            })
            .catch(() => openTab({ type: 'table-data', title: `${t.name} · 数据`, params: { connectionId: t.conn.id, table: t.name }, dedupeKey: `table-data:${t.conn.id}:${t.name}` }))
        }
      })
    }
    for (const it of apiItems) {
      items.push({
        id: 'api:' + it.id,
        group: 'API 请求',
        title: it.name,
        subtitle: `${(it.data as { method?: string }).method ?? 'GET'} ${(it.data as { url?: string }).url ?? ''}`,
        icon: <Send size={14} />,
        run: () => {
          setActiveModule('api')
          openTab({ type: 'api', title: it.name, params: { requestId: it.id, collectionId: it.collectionId }, dedupeKey: 'api:' + it.id })
        }
      })
    }
    return items
  }, [connections, tables, apiItems, setActiveModule, openTab])

  const q = query.trim().toLowerCase()
  const isCommandMode = mode === 'commands' || query.startsWith('>')
  const cleanQ = query.startsWith('>') ? query.slice(1).trim().toLowerCase() : q

  const results = useMemo((): PaletteItem[] => {
    const pool = isCommandMode ? paletteItems : [...paletteItems.filter((p) => p.group === '操作').slice(0, 3), ...searchItems]
    if (!cleanQ) return pool.slice(0, 40)
    const tokens = cleanQ.split(/\s+/)
    return pool
      .filter((it) => {
        const hay = `${it.title} ${it.subtitle ?? ''} ${it.group}`.toLowerCase()
        return tokens.every((t) => hay.includes(t))
      })
      .slice(0, 60)
  }, [isCommandMode, paletteItems, searchItems, cleanQ])

  useEffect(() => {
    setIndex(0)
  }, [query, mode])

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [index])

  if (!open) return null

  const execute = (it: PaletteItem | undefined): void => {
    if (!it) return
    setPalette(false)
    // 延迟到面板关闭后执行，避免焦点问题
    setTimeout(() => it.run(), 0)
  }

  // 按分组展示
  const grouped: { group: string; items: { it: PaletteItem; idx: number }[] }[] = []
  results.forEach((it, i) => {
    let g = grouped.find((x) => x.group === it.group)
    if (!g) {
      g = { group: it.group, items: [] }
      grouped.push(g)
    }
    g.items.push({ it, idx: i })
  })

  // 分组索引还原：results 的顺序与 grouped 顺序可能因为搜索结果的 group 交错而不一致，这里按 results 顺序分组渲染
  const orderedGroups: { group: string; rows: { it: PaletteItem; idx: number }[] }[] = []
  const groupOrder: string[] = []
  results.forEach((it, i) => {
    if (!groupOrder.includes(it.group)) groupOrder.push(it.group)
  })
  for (const gname of groupOrder) {
    orderedGroups.push({ group: gname, rows: results.map((it, i) => ({ it, idx: i })).filter((r) => r.it.group === gname) })
  }
  void grouped

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/30 pt-[12vh]" onMouseDown={() => setPalette(false)}>
      <div className="menu-pop flex w-[min(680px,92vw)] flex-col overflow-hidden !rounded-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <span className="font-mono text-[13px] font-bold text-primary">{isCommandMode ? '>' : '⌕'}</span>
          <input
            ref={inputRef}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
            placeholder={isCommandMode ? '输入命令，如：终端 / 主题 / 设置' : '搜索连接、数据表、API 请求、命令；输入 > 仅显示命令'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((i) => Math.min(results.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                execute(results[index])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setPalette(false)
              }
            }}
          />
          {tablesLoading && <span className="text-[11px] text-muted-foreground">加载数据表索引…</span>}
          <span className="kbd">Esc</span>
        </div>
        <div ref={listRef} className="max-h-[56vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-muted-foreground">{tablesLoading ? '正在加载数据表索引…' : '没有匹配的结果'}</div>
          ) : (
            orderedGroups.map((g) => (
              <div key={g.group} className="mb-1">
                <div className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{g.group}</div>
                {g.rows.map(({ it, idx }) => (
                  <button
                    key={it.id}
                    data-idx={idx}
                    className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left', idx === index ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/70')}
                    onMouseMove={() => setIndex(idx)}
                    onClick={() => execute(it)}
                  >
                    <span className="shrink-0 text-muted-foreground">{it.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{it.title}</span>
                      {it.subtitle && <span className="block truncate text-[11px] text-muted-foreground">{it.subtitle}</span>}
                    </span>
                    {it.shortcut && <span className="kbd shrink-0">{it.shortcut.replace('Mod', 'Ctrl').replace(/\+/g, '+')}</span>}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-border bg-panel/60 px-3 text-[11px] text-muted-foreground">
          <span><span className="kbd">↑</span> <span className="kbd">↓</span> 选择</span>
          <span><span className="kbd">Enter</span> 执行</span>
          <span><span className="kbd">Esc</span> 关闭</span>
          <span className="ml-auto">{tables.length > 0 ? `${tables.length} 张表索引` : tablesLoading ? '索引加载中' : `${connections.length} 个连接`}</span>
        </div>
      </div>
    </div>
  )
}