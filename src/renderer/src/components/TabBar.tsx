import { openDiagram } from '../diagram/open'
import { environmentBadge } from '@shared/terminal'
import {Split} from '../studio/Rail'
import {studio,splitTab,reopen} from '../studio/state'
import {tr} from '../lib/dbText'
import { uiText } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AppWindow,
  ArrowRightLeft,
  Braces,
  CopyPlus,
  Database,
  FileCode2,
  FileJson,
  FolderTree,
  Globe,
  LayoutDashboard,
  Layers,
  ScrollText,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Plus,
  SquareTerminal,
  Boxes,
  Table2,
  Terminal,
  X
} from 'lucide-react'
import type { WorkspaceTab, WorkspaceTabType } from '@shared/types'
import { useApp, moduleOfTab } from '../store/appStore'
import { cn } from '../lib/utils'
import { openLocalTerminal } from '../lib/terminal'
import { IconButton } from './ui'

export function tabIcon(type: WorkspaceTabType): React.ReactNode {
  const icons: Record<WorkspaceTabType, React.ReactNode> = {
    diagram:<Boxes size={13}/>,
    studio:<Braces size={13}/>,
    dashboard: <LayoutDashboard size={13} />,
    sql: <FileCode2 size={13} />,
    'table-data': <Table2 size={13} />,
    'table-structure': <Braces size={13} />,
    text2sql: <Database size={13} />,
    terminal: <SquareTerminal size={13} />,
    'ssh-forwards': <ArrowRightLeft size={13} />,
    sftp: <FolderTree size={13} />,
    'file-editor': <FileJson size={13} />,
    'redis-browser': <Layers size={13} />,
    'redis-command': <Terminal size={13} />,
    kafka: <Layers size={13} />,
    'es-index': <Search size={13} />,
    'es-dsl': <Braces size={13} />,
    api: <Send size={13} />,
    connections: <SlidersHorizontal size={13} />,
    environments: <Layers size={13} />,
    settings: <Settings size={13} />,
    logs: <ScrollText size={13} />
  }
  return icons[type] ?? <Globe size={13} />
}

interface TabMenuState {
  x: number
  y: number
  tab: WorkspaceTab
}

function MenuItem(props: { icon: React.ReactNode; label: string; hint?: string; danger?: boolean; disabled?: boolean; onClick: () => void }): React.JSX.Element {
  return (
    <button
      disabled={props.disabled}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors',
        props.disabled ? 'cursor-default text-muted-foreground/50' : props.danger ? 'text-destructive hover:bg-destructive/10' : 'text-foreground hover:bg-muted'
      )}
      onClick={props.onClick}
    >
      <span className="shrink-0 opacity-80">{props.icon}</span>
      <span className="flex-1 truncate">{props.label}</span>
      {props.hint && <span className="shrink-0 text-[10.5px] text-muted-foreground">{props.hint}</span>}
    </button>
  )
}

export function TabBar(): React.JSX.Element {
  const tabs = useApp((s) => s.tabs)
  const activeTabId = useApp((s) => s.activeTabId)
  const activeModule = useApp((s) => s.activeModule)
  const setActiveTab = useApp((s) => s.setActiveTab)
  const closeTab = useApp((s) => s.closeTab)
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    strip.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId, activeModule])
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [menu, setMenu] = useState<TabMenuState | null>(null)

  // 右键菜单：窗口失焦 / 尺寸变化 / 滚动 / Esc 时关闭
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('wheel', close, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('wheel', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  // Tab 只展示当前大分类（数据库 / 服务器 / Redis / ES / API）自己的标签页
  const connections=useApp(s=>s.connections)
  const environments=useApp(s=>s.environments)
  const moduleTabs = tabs.filter((t) => moduleOfTab(t) === activeModule).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned))
  const menuIdx = menu ? moduleTabs.findIndex((t) => t.id === menu.tab.id) : -1
  const rightCount = menuIdx >= 0 ? moduleTabs.length - menuIdx - 1 : 0
  const otherCount = moduleTabs.length - 1

  const runAndClose = (fn: () => void): void => {
    setMenu(null)
    fn()
  }

  return (
    <div className="tab-strip flex h-10 shrink-0 items-stretch border-b border-border bg-sidebar">
      <div ref={strip} className="tab-scroll flex min-w-0 flex-1 items-stretch overflow-x-auto overflow-y-hidden">
        {moduleTabs.map((t: WorkspaceTab) => {
          const active = t.id === activeTabId
          const cid=t.type==='terminal'?t.params.connectionId:undefined
          const env=environmentBadge(cid?environments.find(e=>e.id===connections.find(c=>c.id===cid)?.environmentId):undefined)
          const color=env.prod?env.color:t.params.groupColor||env.code&&env.color
          return (
            <div
              key={t.id}
              draggable
              onDragStart={e=>e.dataTransfer.setData('application/wb-tab',t.id)}
              onDragOver={e=>e.preventDefault()}
              onDrop={e=>{
                const from=tabs.find(x=>x.id===e.dataTransfer.getData('application/wb-tab'))
                if(!from||from.id===t.id)return
                const next=tabs.filter(x=>x!==from)
                next.splice(tabs.indexOf(t),0,from)
                useApp.setState({tabs:next})
              }}
              style={{boxShadow:color?'inset 0 -3px '+color:undefined}}
              data-active={active}
              tabIndex={0}
              role="button"
              aria-current={active ? 'page' : undefined}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && ['Enter', ' '].includes(e.key)) {
                  e.preventDefault()
                  setActiveTab(t.id)
                }
              }}
              onMouseEnter={() => setHoverId(t.id)}
              onMouseLeave={() => setHoverId(null)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  closeTab(t.id)
                }
              }}
              onClick={() => setActiveTab(t.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                setActiveTab(t.id)
                const w = 210
                const h = 360
                setMenu({ x: Math.min(e.clientX, Math.max(4, window.innerWidth - w - 4)), y: Math.min(e.clientY, Math.max(4, window.innerHeight - h)), tab: t })
              }}
              title={uiText('TabBar.RightClickToOpenOrMove', t.title)}
              className={cn(
                'tab-item group relative flex max-w-[210px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-3 text-[12.5px] transition-colors',
                active ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
              )}
            >
              <span className={cn('shrink-0', active ? 'text-primary' : 'opacity-70')}>{tabIcon(t.type)}</span>
              {env.code&&<b className="text-[10px]" style={{color:env.color}}>{env.code}</b>}
              <span className="truncate tab-title">{t.params.termIcon}{t.pinned?'● ':''}{t.title}</span>
              <button
                className={cn('ml-1 flex h-4 w-4 shrink-0 items-center justify-center rounded focus-visible:opacity-100 hover:bg-muted', active || hoverId === t.id ? 'opacity-100' : 'opacity-0')}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(t.id)
                }}
                title={uiText('Common.Close')}
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          title={activeModule==="diagram"?"New diagram":activeModule==="studio"?"Toolbox":activeModule === "kafka" ? "Kafka" : activeModule === "database" ? uiText('Common.NewSqlEditor') : uiText('TabBar.NewTerminalTab')}
          onClick={() => activeModule==='diagram'?openDiagram():activeModule==='studio'?studio('tools',undefined,undefined,{fresh:true}):activeModule === 'kafka'
            ? useApp.getState().openTab({ type: 'kafka', title: 'Kafka', params: { connectionId: moduleTabs.find(t => t.id === activeTabId)?.params.connectionId } })
            : activeModule === 'database'
            ? useApp.getState().openTab({ type: 'sql', title: uiText('Common.SqlEditor'), params: {} })
            : openLocalTerminal()}
          className="mx-1.5 flex h-6 w-6 shrink-0 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Plus size={15} />
        </button>
      </div>
      <div className="flex items-center gap-0.5 border-l border-border px-1.5">
        <Split />
        <IconButton size="sm" title={uiText('TabBar.CloseOtherTabsInThisModule')} disabled={!activeTabId || otherCount <= 0} onClick={() => useApp.getState().closeTabs((x) => moduleOfTab(x) === activeModule && x.id !== activeTabId)}>
          <X size={14} />
        </IconButton>
      </div>

      {menu &&
        createPortal(
          <>
            {/* 透明遮罩：点击任意位置关闭菜单 */}
            <div className="fixed inset-0 z-[90]" onMouseDown={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()} />
            <div
              className="fixed z-[91] w-[206px] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl"
              style={{ left: menu.x, top: menu.y }}
              onMouseDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="truncate px-2 pb-1 pt-1 text-[10.5px] text-muted-foreground" title={menu.tab.title}>
                {menu.tab.title}
              </div>
              <div className="flex gap-2 p-2">{['','#06b6d4','#eab308','#8b5cf6','#e11d48'].map(c=><button key={c} title="Group" className="h-4 w-4 rounded-full border" style={{background:c}} onClick={()=>runAndClose(()=>useApp.getState().updateTabParams(menu.tab.id,{groupColor:c}))}/>)}</div>
              <MenuItem icon={<Plus size={13}/>} label={tr('切换置顶','Toggle pin')} onClick={()=>runAndClose(()=>useApp.getState().updateTab(menu.tab.id,{pinned:!menu.tab.pinned}))}/>
              <MenuItem icon={<ArrowRightLeft size={13}/>} label={tr('固定为副屏，再选择主标签','Keep as split pane')} onClick={()=>runAndClose(()=>splitTab(menu.tab,false))}/>
              <MenuItem icon={<CopyPlus size={13}/>} label={tr('恢复关闭的标签','Reopen closed')} onClick={()=>runAndClose(reopen)}/>
              <MenuItem icon={<CopyPlus size={13} />} label={uiText('TabBar.OpenInNewWindow')} hint={uiText('TabBar.Copy')} onClick={() => runAndClose(() => void useApp.getState().openTabInNewWindow(menu.tab.id))} />
              <MenuItem icon={<AppWindow size={13} />} label={uiText('TabBar.MoveToNewWindow')} onClick={() => runAndClose(() => void useApp.getState().moveTabToWindow(menu.tab.id))} />
              <div className="my-1 h-px bg-border" />
              <MenuItem icon={<X size={13} />} label={uiText('TabBar.CloseTab')} danger onClick={() => runAndClose(() => closeTab(menu.tab.id))} />
              <MenuItem icon={<X size={13} />} label={uiText('TabBar.CloseOthers')} disabled={otherCount <= 0} onClick={() => runAndClose(() => useApp.getState().closeTabs((x) => moduleOfTab(x) === activeModule && x.id !== menu.tab.id))} />
              <MenuItem
                icon={<X size={13} />}
                label={uiText('TabBar.CloseTabsToTheRight')}
                disabled={rightCount <= 0}
                onClick={() =>
                  runAndClose(() => {
                    const idx = moduleTabs.findIndex((x) => x.id === menu.tab.id)
                    const rightIds = new Set(moduleTabs.slice(idx + 1).map((x) => x.id))
                    useApp.getState().closeTabs((x) => rightIds.has(x.id))
                  })
                }
              />
            </div>
          </>,
          document.body
        )}
    </div>
  )
}
