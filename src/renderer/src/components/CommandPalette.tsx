import { openDiagram } from '../diagram/open'
import {useScope,useStudio,studio,groupTitle,title,pages,known} from '../studio/state'
import { uiText } from '../lib/i18n'
import { indexedTables, loadObjects } from '../lib/tableIndex'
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
import { CONNECTION_KIND_META, type ApiItem } from '@shared/types'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { api, cn, connectionSubtitle, shortcutLabel } from '../lib/utils'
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
  const {connections,p}=useScope()
  const clips=useStudio(s=>s.library.clips)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const openTab = useApp((s) => s.openTab)
  const updateSettings = useApp((s) => s.updateSettings)
  const updateLayout = useApp((s) => s.updateLayout)
  const settings = useApp((s) => s.settings)

  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [apiItems, setApiItems] = useState<ApiItem[]>([])
  const [tables, setTables] = useState(indexedTables)
  const [indexError, setIndexError] = useState('')
  const [tablesLoading, setTablesLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const loadTables = async (id: string): Promise<void> => {
    const conn = connections.find(c => c.id === id)
    if (!conn || tablesLoading) return
    setIndexError('')
    setTablesLoading(true)
    try {
      const db = conn.config.database || (await api.db.listDatabases(id))[0]
      await loadObjects(id, db)
      setTables(indexedTables())
      inputRef.current?.focus()
    } catch (error) {
      setIndexError(String(error))
    } finally {
      setTablesLoading(false)
    }
  }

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
  }, [open])

  const paletteItems = useMemo((): PaletteItem[] => {
    const commands: PaletteItem[] = [
      { id: 'm:dashboard', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenDashboard'), icon: <Activity size={14} />, run: () => setActiveModule('dashboard') },
      { id:'m:diagram',group:uiText('Common.Modules'),title:uiText('Common.DiagramsAndVisio'),icon:<Layers size={14}/>,run:()=>openDiagram() },
      { id: 'm:database', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenDatabases'), icon: <Database size={14} />, run: () => setActiveModule('database') },
      { id: 'm:servers', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenServersSshSftp'), icon: <Server size={14} />, run: () => setActiveModule('servers') },
      { id: 'm:redis', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenRedis'), icon: <Layers size={14} />, run: () => setActiveModule('redis') },
      { id: 'm:kafka', group: uiText('Common.Modules'), title: 'Kafka', icon: <Layers size={14} />, run: () => setActiveModule('kafka') },
      { id: 'm:es', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenElasticsearch'), icon: <Search size={14} />, run: () => setActiveModule('elasticsearch') },
      { id: 'm:api', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenApiClient'), icon: <Send size={14} />, run: () => setActiveModule('api') },
      { id: 'm:connections', group: uiText('Common.Modules'), title: uiText('CommandPalette.ManageConnections'), icon: <PlugZap size={14} />, run: () => setActiveModule('connections') },
      { id: 'm:environments', group: uiText('Common.Modules'), title: uiText('CommandPalette.ManageEnvironments'), icon: <Globe2 size={14} />, run: () => setActiveModule('environments') },
      { id: 'm:logs', group: uiText('Common.Modules'), title: uiText('CommandPalette.ViewActivityLog'), icon: <FileClock size={14} />, run: () => setActiveModule('logs') },
      { id: 'm:settings', group: uiText('Common.Modules'), title: uiText('CommandPalette.OpenSettings'), icon: <SettingsIcon size={14} />, shortcut: settings.shortcuts.openSettings, run: () => setActiveModule('settings') },
      { id: 'a:sql', group: uiText('Common.Actions'), title: uiText('Common.NewSqlEditor'), icon: <Database size={14} />, shortcut: settings.shortcuts.newTab, run: () => openTab({ type: 'sql', title: uiText('Common.SqlEditor'), params: {} }) },
      { id: 'a:terminal', group: uiText('Common.Actions'), title: uiText('CommandPalette.NewLocalTerminal'), icon: <SquareTerminal size={14} />, run: () => openLocalTerminal() },
      { id: 'a:new-window', group: uiText('CommandPalette.Window'), title: uiText('Common.NewWindow'), icon: <AppWindow size={14} />, shortcut: settings.shortcuts.newWindow || 'Mod+Shift+N', run: () => void useApp.getState().newWindow() },
      {
        id: 'a:tab-new-window',
        group: uiText('CommandPalette.Window'),
        title: uiText('CommandPalette.OpenActiveTabInNewWindow'),
        icon: <CopyPlus size={14} />,
        run: () => {
          const st = useApp.getState()
          if (st.activeTabId) void st.openTabInNewWindow(st.activeTabId)
          else st.toast('info', uiText('CommandPalette.NoActiveTab'))
        }
      },
      {
        id: 'a:tab-move-window',
        group: uiText('CommandPalette.Window'),
        title: uiText('CommandPalette.MoveActiveTabToNewWindow'),
        icon: <AppWindow size={14} />,
        run: () => {
          const st = useApp.getState()
          if (st.activeTabId) void st.moveTabToWindow(st.activeTabId)
          else st.toast('info', uiText('CommandPalette.NoActiveTab'))
        }
      },
      { id: 'a:ai', group: uiText('Common.Actions'), title: settings.layout.aiPanelOpen ? uiText('CommandPalette.HideAiAssistant') : uiText('CommandPalette.ShowAiAssistant'), icon: <Bot size={14} />, shortcut: settings.shortcuts.toggleAi, run: () => updateLayout({ aiPanelOpen: !settings.layout.aiPanelOpen }) },
      { id: 'a:bottom', group: uiText('Common.Actions'), title: settings.layout.bottomPanelOpen ? uiText('CommandPalette.HideBottomPanel') : uiText('CommandPalette.ShowBottomPanel'), icon: <Terminal size={14} />, run: () => updateLayout({ bottomPanelOpen: !settings.layout.bottomPanelOpen }) },
      { id: 'a:sidebar', group: uiText('Common.Actions'), title: settings.layout.sidebarCollapsed ? uiText('CommandPalette.ShowSidebar') : uiText('CommandPalette.HideSidebar'), icon: <Layers size={14} />, run: () => updateLayout({ sidebarCollapsed: !settings.layout.sidebarCollapsed }) },
      { id: 'a:theme-light', group: uiText('Common.Actions'), title: uiText('CommandPalette.LightTheme'), icon: <Sun size={14} />, run: () => void updateSettings({ theme: 'light' }) },
      { id: 'a:theme-dark', group: uiText('Common.Actions'), title: uiText('CommandPalette.DarkTheme'), icon: <Moon size={14} />, run: () => void updateSettings({ theme: 'dark' }) },
      { id: 'a:theme-system', group: uiText('Common.Actions'), title: uiText('CommandPalette.SystemTheme'), icon: <Activity size={14} />, run: () => void updateSettings({ theme: 'system' }) },
      {
        id: 'a:ai-clear',
        group: uiText('Common.Actions'),
        title: uiText('CommandPalette.ClearAiChat'),
        icon: <Bot size={14} />,
        run: () => {
          useAiStore.getState().clear()
          useApp.getState().toast('success', uiText('CommandPalette.ChatCleared'))
        }
      },
      {
        id: 'a:ai-settings',
        group: uiText('Common.Actions'),
        title: uiText('CommandPalette.ManageModels'),
        icon: <Bot size={14} />,
        run: () => {
          setActiveModule('settings')
          useApp.getState().setSettingsPath('ai')
        }
      }
    ]
    return commands
  }, [setActiveModule, openTab, updateSettings, updateLayout, settings.layout.aiPanelOpen, settings.layout.bottomPanelOpen, settings.layout.sidebarCollapsed, settings.shortcuts, settings.locale])

  const searchItems = useMemo((): PaletteItem[] => {
    const items: PaletteItem[] = []
    for (const c of connections) {
      const meta = CONNECTION_KIND_META[c.kind]
      const sub = `${meta.label} · ${connectionSubtitle(c)}`
      items.push({
        id: 'conn:' + c.id,
        group: uiText('Common.Connect'),
        title: c.name,
        subtitle: sub,
        icon: c.kind === 'ssh' ? <Server size={14} /> : c.kind === 'redis' ? <Layers size={14} /> : c.kind === 'elasticsearch' ? <Search size={14} /> : <Database size={14} />,
        run: () => {
          if (c.kind === 'ssh') {
            setActiveModule('servers')
          } else if (c.kind === 'redis') setActiveModule('redis')
          else if (c.kind === 'kafka') openTab({ type: 'kafka', title: c.name, params: { connectionId: c.id }, dedupeKey: 'kafka:' + c.id })
          else if (c.kind === 'elasticsearch') setActiveModule('elasticsearch')
          else setActiveModule('database')
        }
      })
      if (c.kind === 'ssh') {
        items.push({ id: 'ssh-term:' + c.id, group: uiText('Common.Connect'), title: uiText('CommandPalette.OpenSshTerminal', c.name), subtitle: `${c.config.username || 'root'}@${c.config.host ?? ''}`, icon: <SquareTerminal size={14} />, run: () => openSshTerminal(c) })
      }
    }
    for (const it of apiItems) {
      if(p&&!p.collections.includes(it.collectionId))continue
      items.push({
        id: 'api:' + it.id,
        group: uiText('CommandPalette.ApiRequests'),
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
  }, [connections, apiItems, setActiveModule, openTab, settings.locale])

  const q = query.trim().toLowerCase()
  const prefix=/^[@#:/$◉!~>]/.test(q)?q[0]:''
  const isCommandMode = prefix==='>'||(!prefix&&mode==='commands')
  const cleanQ = prefix ? query.slice(1).trim().toLowerCase() : q

  const results = useMemo((): PaletteItem[] => {
    const extras:PaletteItem[]=[
      ...Object.keys(pages).map(key=>({id:'!'+key,title:title(key),subtitle:groupTitle(key)+' · '+key,group:'Tools',run:()=>studio(key)})),
      ...clips.filter(c=>!p||!c.project||c.project===p.id).map(c=>({id:'~'+c.id,title:c.name,subtitle:c.tags,group:c.kind,run:()=>studio(c.kind==='Markdown'?'notes':'clips',undefined,c.id)})),
      ...[...known].filter(([,v])=>connections.some(c=>c.id===v.tab.params.connectionId)).map(([id,v])=>({id,title:v.title,subtitle:v.tab.title,group:id[0],run:()=>openTab(v.tab)}))
    ]
    const pool = isCommandMode ? paletteItems : [...paletteItems.filter(p => p.group === uiText('Common.Actions')).slice(0, 3), ...searchItems,...extras]
    const tokens = cleanQ.split(/\s+/)
    const matches = (text: string): boolean => {
      const lower = text.toLowerCase()
      return tokens.every(token => lower.includes(token))
    }
    const recent=JSON.parse(sessionStorage.getItem('palette.recent')||'[]') as string[]
    const found = pool.filter(it=>!prefix||isCommandMode||it.id.startsWith(prefix==='@'?'conn:':prefix==='/'?'api:':prefix)).filter(it => matches([it.title, it.subtitle, it.group].join(' '))).sort((a,b)=>(recent.includes(a.id)?recent.indexOf(a.id):100)-(recent.includes(b.id)?recent.indexOf(b.id):100)).slice(0, 60)
    if (!isCommandMode&&(!prefix||prefix==='#')) {
      for (const group of tables) {
        const conn = connections.find(c => c.id === group.connectionId && c.updatedAt === group.version)
        if (!conn || Date.now() >= group.expires) continue
        const subtitle = [conn.name, group.database].filter(Boolean).join(' · ')
        for (const name of group.tables) {
          if (found.length >= 60) return found
          if (!matches(name + ' ' + subtitle)) continue
          const key = JSON.stringify([conn.id, group.database, name])
          found.push({
            id: 'table:' + key, group: uiText('CommandPalette.Tables'), title: name, subtitle, icon: <Table2 size={14} />,
            run: () => openTab({ type: 'table-data', title: name + uiText('CommandPalette.Data'),
              params: { connectionId: conn.id, database: group.database, table: name }, dedupeKey: 'table-data:' + key })
          })
        }
      }
    }
    return found
  }, [prefix,clips,p,isCommandMode, paletteItems, searchItems, cleanQ, tables, connections, openTab])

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
    if(!it.id.startsWith('$')&&!it.id.startsWith(':')&&!it.id.startsWith('◉')){
      const recent=JSON.parse(sessionStorage.getItem('palette.recent')||'[]') as string[]
      sessionStorage.setItem('palette.recent',JSON.stringify([it.id,...recent.filter(id=>id!==it.id)].slice(0,12)))
    }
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
    <div className="dialog-backdrop fixed inset-0 z-[80] flex items-start justify-center bg-black/30 pt-[12vh]" onMouseDown={() => setPalette(false)}>
      <div className="menu-pop flex w-[min(680px,92vw)] flex-col overflow-hidden !rounded-2xl animate-slide-up" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-border px-4 py-3.5">
          <span className="font-mono text-[13px] font-bold text-primary">{isCommandMode ? '>' : <Search size={16} />}</span>
          <input
            ref={inputRef}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
            placeholder={isCommandMode ? uiText('CommandPalette.SearchCommands') : '@连接  #表  :字段  /API  $Redis  ◉Kafka  !工具  ~片段  >命令'}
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
          {!isCommandMode && <select className="field-sm max-w-[165px]" value="" disabled={tablesLoading}
            aria-label={uiText('CommandPalette.LoadTables')} onChange={e => void loadTables(e.target.value)}>
            <option value="" disabled>{uiText('CommandPalette.LoadTables')}</option>
            {connections.filter(c => CONNECTION_KIND_META[c.kind].isDatabase).map(c =>
              <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>}
          {tablesLoading && <span className="text-[11px] text-muted-foreground">{uiText('CommandPalette.Indexing')}</span>}
          <span className="kbd">Esc</span>
        </div>
        {indexError && <div className="px-4 py-2 text-xs text-destructive" role="alert">{indexError}</div>}
        <div ref={listRef} className="max-h-[56vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-muted-foreground">{tablesLoading ? uiText('CommandPalette.LoadingTables') : uiText('CommandPalette.NoMatches')}</div>
          ) : (
            orderedGroups.map((g) => (
              <div key={g.group} className="mb-1">
                <div className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{g.group}</div>
                {g.rows.map(({ it, idx }) => (
                  <button
                    key={it.id}
                    data-command={it.id}
                    data-idx={idx}
                    className={cn('flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left', idx === index ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/70')}
                    onMouseMove={() => setIndex(idx)}
                    onClick={() => execute(it)}
                  >
                    <span className="shrink-0 text-muted-foreground">{it.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{it.title}</span>
                      {it.subtitle && <span className="block truncate text-[11px] text-muted-foreground">{it.subtitle}</span>}
                    </span>
                    {it.shortcut && <span className="kbd shrink-0">{shortcutLabel(it.shortcut)}</span>}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-border bg-panel/60 px-3 text-[11px] text-muted-foreground">
          <span><span className="kbd">↑</span> <span className="kbd">↓</span>  {uiText('Common.Select')}</span>
          <span><span className="kbd">Enter</span>  {uiText('Common.Run')}</span>
          <span><span className="kbd">Esc</span>  {uiText('Common.Close')}</span>
          <span className="ml-auto">{tables.length > 0 ? uiText('CommandPalette.Tables2', tables.reduce((n, group) => n + group.tables.length, 0)) : tablesLoading ? uiText('CommandPalette.LoadingIndex') : uiText('CommandPalette.Connections', connections.length)}</span>
        </div>
      </div>
    </div>
  )
}