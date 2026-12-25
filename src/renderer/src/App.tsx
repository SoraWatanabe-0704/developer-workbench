import { FontControls } from './components/FontControls'
import { uiText } from './lib/i18n'
import React, { useEffect } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { useApp, isWorkspaceModule } from './store/appStore'
import { useAiStore } from './store/aiStore'
import { api, matchShortcut, shortcutLabel } from './lib/utils'
import { TitleBar } from './components/TitleBar'
import { ActivityBar } from './components/ActivityBar'
import { Sidebar } from './components/Sidebar'
import { TabBar } from './components/TabBar'
import { BottomPanel } from './components/BottomPanel'
import { StatusBar } from './components/StatusBar'
import { AiPanel } from './components/AiPanel'
import { CommandPalette } from './components/CommandPalette'
import { ConfirmHost, ToastHost } from './components/ui'
import { OnboardingWizard } from './components/Onboarding'
import { Dashboard } from './modules/Dashboard'
import type { WorkspaceTab } from '@shared/types'

import {useStudio,studio,error,load,reopen,inspect} from './studio/state'
import {openDiagram} from './diagram/open'
import {ScopeBar,StudioRail} from './studio/Rail'
const Diagram = React.lazy(() => import('./diagram/Diagram'))
const Studio = React.lazy(() => import('./studio/Studio'))
const Kafka = React.lazy(() => import('./modules/Kafka'))
const SqlEditor = React.lazy(() => import('./modules/SqlEditor').then(m => ({ default: m.SqlEditor })))
const TableData = React.lazy(() => import('./modules/TableData').then(m => ({ default: m.TableData })))
const TableStructure = React.lazy(() => import('./modules/TableStructure').then(m => ({ default: m.TableStructure })))
const Text2Sql = React.lazy(() => import('./modules/Text2Sql').then(m => ({ default: m.Text2Sql })))
const TerminalView = React.lazy(() => import('./modules/Terminal').then(m => ({ default: m.TerminalView })))
const SshForwards = React.lazy(() => import('./modules/SshForwards'))
const SftpBrowser = React.lazy(() => import('./modules/SftpBrowser').then(m => ({ default: m.SftpBrowser })))
const FileEditor = React.lazy(() => import('./modules/FileEditor').then(m => ({ default: m.FileEditor })))
const RedisBrowser = React.lazy(() => import('./modules/RedisBrowser').then(m => ({ default: m.RedisBrowser })))
const RedisCommand = React.lazy(() => import('./modules/RedisCommand').then(m => ({ default: m.RedisCommand })))
const EsIndex = React.lazy(() => import('./modules/EsIndex').then(m => ({ default: m.EsIndex })))
const EsDsl = React.lazy(() => import('./modules/EsDsl').then(m => ({ default: m.EsDsl })))
const ApiClient = React.lazy(() => import('./modules/ApiClient').then(m => ({ default: m.ApiClient })))
const Connections = React.lazy(() => import('./modules/Connections').then(m => ({ default: m.Connections })))
const Environments = React.lazy(() => import('./modules/Environments').then(m => ({ default: m.Environments })))
const Logs = React.lazy(() => import('./modules/Logs').then(m => ({ default: m.Logs })))
const Settings = React.lazy(() => import('./modules/Settings').then(m => ({ default: m.Settings })))

// ------------------------------ 错误边界 ------------------------------

interface BoundaryState {
  error: Error | null
}
class ModuleErrorBoundary extends React.Component<{ tabKey: string; children: React.ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error }
  }

  componentDidUpdate(prevProps: { tabKey: string }): void {
    if (prevProps.tabKey !== this.props.tabKey && this.state.error) this.setState({ error: null })
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangle size={28} className="text-amber-500" />
          <div className="text-[14px] font-semibold">{uiText('App.ModuleFailedToRender')}</div>
          <div className="max-w-[560px] break-all rounded-lg border border-destructive/30 bg-destructive/8 p-3 font-mono text-[11.5px] text-destructive">{this.state.error.message || String(this.state.error)}</div>
          <button className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-[12.5px] hover:border-primary/50" onClick={() => this.setState({ error: null })}>
            <RotateCcw size={13} />  {uiText('App.Retry')}</button>
          <div className="text-[11.5px] text-muted-foreground">{uiText('App.ReopenTheTabIfTheProblem')}</div>
        </div>
      )
    }
    return this.props.children
  }
}

// ------------------------------ 标签页内容路由 ------------------------------

function renderTab(tab: WorkspaceTab): React.JSX.Element {
  switch (tab.type) {
    case 'diagram': return <Diagram tab={tab} />
    case 'studio': return <Studio tab={tab} />
    case 'dashboard':
      return <Dashboard />
    case 'sql':
      return <SqlEditor tab={tab} />
    case 'table-data':
      return <TableData tab={tab} />
    case 'table-structure':
      return <TableStructure tab={tab} />
    case 'text2sql':
      return <Text2Sql tab={tab} />
    case 'terminal':
      // 终端由下方常驻终端层渲染（切换标签/模块时不卸载，保留 PTY 会话）
      return <div className="h-full" />
    case 'ssh-forwards':
      return <SshForwards tab={tab} />
    case 'sftp':
      return <SftpBrowser tab={tab} />
    case 'file-editor':
      return <FileEditor tab={tab} />
    case 'redis-browser':
      return <RedisBrowser tab={tab} />
    case 'redis-command':
      return <RedisCommand tab={tab} />
    case 'kafka':
      return <Kafka tab={tab} />
    case 'es-index':
      return <EsIndex tab={tab} />
    case 'es-dsl':
      return <EsDsl tab={tab} />
    case 'api':
      return <ApiClient tab={tab} />
    case 'connections':
      return <Connections />
    case 'environments':
      return <Environments />
    case 'logs':
      return <Logs />
    case 'settings':
      return <Settings />
    default:
      return (
        <div className="flex h-full items-center justify-center text-[12.5px] text-muted-foreground">
          {uiText('App.UnsupportedTabType')}{String((tab as WorkspaceTab).type)}
        </div>
      )
  }
}

// ------------------------------ App ------------------------------

let rendererReadySignaled = false

/**
 * 真实界面（初始化完成 + 会话恢复 + 当前标签页/懒加载模块渲染完成）首帧绘制后，
 * 通知主进程显示窗口；避免 macOS 关闭窗口再打开时先闪一下加载页或空白页。
 */
function RevealWindowOnFirstPaint(): null {
  useEffect(() => {
    if (rendererReadySignaled) return
    let raf1 = 0
    let raf2 = 0
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (rendererReadySignaled) return
        rendererReadySignaled = true
        void api.win.signalReady().catch(() => undefined)
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
    }
  }, [])
  return null
}

export function App(): React.JSX.Element {
  const ready = useApp((s) => s.ready)
  const tabs = useApp((s) => s.tabs)
  const activeTabId = useApp((s) => s.activeTabId)
  const activeModule = useApp((s) => s.activeModule)
  const themeResolved = useApp((s) => s.themeResolved)
  const settings = useApp((s) => s.settings)
  const paletteOpen = useApp((s) => s.paletteOpen)
  const pushLog = useApp((s) => s.pushLog)

  // 启动初始化
  useEffect(() => {
    void useApp.getState().init()
    void useAiStore.getState().refreshProviders()
    void load().catch(error)
    return api.studio.changed(rev=>{if(rev>useStudio.getState().revision)void load().catch(error)})
  }, [])

  useEffect(()=>api.studio.onOpen(()=>studio()),[])

  // 主题
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', themeResolved === 'dark')
    root.style.colorScheme = themeResolved
  }, [themeResolved])

  useEffect(() => {
    document.documentElement.lang = settings.locale || 'zh-CN'
  }, [settings.locale])

  // 界面缩放 / 动画开关 / 编辑器字体
  useEffect(() => {
    const root = document.documentElement
    const scale = Math.max(0.8, Math.min(1.3, Number(settings.uiScale) || 1))
    root.style.zoom = scale === 1 ? '' : String(scale)
    root.classList.toggle('no-animations', !settings.animations)
    root.style.setProperty('--editor-font-family', settings.editorFontFamily)
    root.style.setProperty('--editor-font-size', `${settings.editorFontSize}px`)
  }, [settings.uiScale, settings.animations, settings.editorFontFamily, settings.editorFontSize])

  // 操作日志实时进入 store（最近操作列表）
  useEffect(() => {
    const off = api.events.onOperationLog((entry) => pushLog(entry))
    const transfers=api.events.onSftpProgress(p=>useStudio.setState(s=>({transfers:[p,...s.transfers.filter(x=>x.id!==p.id)].filter((x,i)=>i<40||x.status==='running')})))
    return ()=>{off();transfers()}
  }, [pushLog])

  // 会话恢复：主窗口在标签页 / 模块变化后防抖保存到本地数据库
  const activeByModule = useApp((s) => s.activeByModule)
  const canPersistSession = useApp((s) => s.canPersistSession)
  useEffect(() => {
    if (!ready || !canPersistSession) return
    const timer = setTimeout(() => {
      const st = useApp.getState()
      void api.session
        .save({
          tabs: st.tabs.map((t) => ({ id: t.id, type: t.type, title: t.title, params: t.params, pinned: t.pinned })),
          activeTabId: st.activeTabId,
          activeModule: st.activeModule,
          activeByModule: st.activeByModule as Record<string, string | null>
        })
        .catch(() => undefined)
    }, 400)
    return () => clearTimeout(timer)
  }, [ready, canPersistSession, tabs, activeTabId, activeModule, activeByModule])

  // 多窗口数据同步：其它窗口修改设置 / 连接 / 环境后，当前窗口立即刷新
  useEffect(() => {
    const offSettings = api.events.onSettingsChanged((s) => useApp.getState().applyExternalSettings(s))
    const offConns = api.events.onConnectionsChanged(() => void useApp.getState().refreshConnections())
    const offForward = api.ssh.onForwardNotice(p => useApp.getState().toast('warning',
      uiText(p.retrying ? 'Forward.retryNotice' : 'Forward.notice', p.name)))
    const offEnvs = api.events.onEnvironmentsChanged(() => void useApp.getState().refreshEnvironments())
    return () => {
      offSettings()
      offConns()
      offEnvs()
      offForward()
    }
  }, [])

  // 全局快捷键
  useEffect(() => {
    let shift=0
    const handler = (e: KeyboardEvent): void => {
      const st = useApp.getState()
      if (!st.ready || e.isComposing || document.querySelector('.dialog-surface')) return
      const sc = st.settings.shortcuts
      if(e.key==='Shift'&&!e.repeat){
        if(Date.now()-shift<350){st.setPalette(true,'search');shift=0}else shift=Date.now()
      }else shift=0
      if(matchShortcut(e,sc.studio||'Mod+Shift+U')){e.preventDefault();studio();return}
      if(matchShortcut(e,sc.inspect||'Mod+Shift+J')){e.preventDefault();inspect();return}
      if(matchShortcut(e,sc.reopen||'Mod+Shift+T')){e.preventDefault();reopen();return}
      // Esc 关闭命令面板
      if (e.key === 'Escape' && st.paletteOpen) {
        st.setPalette(false)
        return
      }
      if (matchShortcut(e, sc.globalSearch || 'Mod+P')) {
        e.preventDefault()
        st.setPalette(!st.paletteOpen || st.paletteMode !== 'search' ? true : false, 'search')
        return
      }
      if (matchShortcut(e, sc.commandPalette || 'Mod+Shift+P')) {
        e.preventDefault()
        st.setPalette(!st.paletteOpen || st.paletteMode !== 'commands' ? true : false, 'commands')
        return
      }
      if (st.paletteOpen) return
      if (matchShortcut(e, sc.openSettings || 'Mod+,')) {
        e.preventDefault()
        st.setActiveModule('settings')
        return
      }
      if (matchShortcut(e, sc.toggleAi || 'Mod+Shift+A')) {
        e.preventDefault()
        st.updateLayout({ aiPanelOpen: !st.settings.layout.aiPanelOpen })
        return
      }
      if (matchShortcut(e, sc.newWindow || 'Mod+Shift+N')) {
        e.preventDefault()
        void st.newWindow()
        return
      }
      if (matchShortcut(e, sc.newTab || 'Mod+T')) {
        e.preventDefault()
        if (st.activeModule === 'diagram') { openDiagram(); return }
        if (st.activeModule === 'kafka') {
          const connectionId = st.tabs.find(tab => tab.id === st.activeTabId)?.params.connectionId
          st.openTab({ type: 'kafka', title: 'Kafka', params: { connectionId } })
          return
        }
        // 新建 SQL 编辑器标签页（未选择连接时可在编辑器内选择）
        st.openTab({ type: 'sql', title: uiText('Common.SqlEditor'), params: {} })
        return
      }
      if (matchShortcut(e, sc.closeTab || 'Mod+W')) {
        // 关闭当前标签页（固定标签不随快捷键关闭）；首页模式下不关闭后台标签
        if (!isWorkspaceModule(st.activeModule)) return
        const cur = st.tabs.find((t) => t.id === st.activeTabId)
        if (cur) {
          e.preventDefault()
          if (cur.pinned) st.toast('info', uiText('App.PinnedTabsCannotBeClosedBy'))
          else st.closeTab(cur.id)
        }
        return
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const split=useStudio(s=>s.split)
  const vertical=useStudio(s=>s.vertical)
  const max=useStudio(s=>s.max)
  useEffect(()=>{
    const active=new Set(tabs.map(t=>t.id))
    const s=useStudio.getState()
    if(s.split&&!active.has(s.split))useStudio.setState({split:''})
    if(Object.keys(s.drafts).some(k=>!active.has(k)))useStudio.setState({drafts:Object.fromEntries(Object.entries(s.drafts).filter(([id])=>active.has(id)))})
  },[tabs])
  const isWorkspace = isWorkspaceModule(activeModule)
  // 首页 / 连接管理 / 环境管理不显示左侧栏；操作日志 / 设置 保留各自的分区导航侧栏
  const showSidebar = activeModule !== 'dashboard' && activeModule !== 'connections' && activeModule !== 'environments' && activeModule !== 'terminal' && activeModule !== 'diagram'
  const activeTab = isWorkspace ? (tabs.find((t) => t.id === activeTabId) ?? null) : null

  const secondary = isWorkspace && !max ? tabs.find(t=>t.id===split&&t.id!==activeTabId) : undefined
  if (!ready) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-background text-foreground">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-[18px] font-bold text-primary-foreground shadow-sm">DW</div>
        <div className="text-[13px] font-medium">Developer Workbench</div>
        <div className="text-[11.5px] text-muted-foreground">{uiText('App.LoadingWorkbench')}</div>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background text-[13px] text-foreground">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <ActivityBar />
        {activeModule==='studio'? <StudioRail/>:showSidebar && (
          <ModuleErrorBoundary key="sidebar" tabKey="sidebar">
            <Sidebar />
          </ModuleErrorBoundary>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {isWorkspace && <TabBar />}
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <div data-split-pane={secondary ? activeTab?.id : undefined} className={secondary?(vertical?'h-1/2 border-b':'h-full w-1/2 border-r'):'h-full'}>
                <React.Suspense fallback={<div role="status" className="grid h-full place-items-center text-muted-foreground">{uiText('Common.Loading')}</div>}>
                <RevealWindowOnFirstPaint />
                {activeModule === 'dashboard' ? (
                  <ModuleErrorBoundary key="home" tabKey="home">
                    <Dashboard />
                  </ModuleErrorBoundary>
                ) : activeModule === 'connections' ? (
                  <ModuleErrorBoundary key="connections" tabKey="connections">
                    <Connections />
                  </ModuleErrorBoundary>
                ) : activeModule === 'environments' ? (
                  <ModuleErrorBoundary key="environments" tabKey="environments">
                    <Environments />
                  </ModuleErrorBoundary>
                ) : activeModule === 'logs' ? (
                  <ModuleErrorBoundary key="logs" tabKey="logs">
                    <Logs />
                  </ModuleErrorBoundary>
                ) : activeModule === 'settings' ? (
                  <ModuleErrorBoundary key="settings" tabKey="settings">
                    <Settings />
                  </ModuleErrorBoundary>
                ) : activeTab ? (
                  <ModuleErrorBoundary key={activeTab.id} tabKey={activeTab.id + ':' + activeTab.type}>
                    {renderTab(activeTab)}
                  </ModuleErrorBoundary>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
                    <div className="text-[13.5px] font-medium text-foreground">{uiText('App.NoOpenTabs')}</div>
                    <button className="mt-2 flex items-center gap-3 rounded-lg border bg-card px-4 py-2 text-xs shadow-sm hover:border-primary hover:text-primary" onClick={() => useApp.getState().setPalette(true, 'search')}>
                      {uiText('App.SearchConnectionsTablesOrApiRequests')} <span className="kbd">{shortcutLabel(settings.shortcuts.globalSearch)}</span>
                    </button>
                  </div>
                )}
                </React.Suspense>
                </div>
                {secondary&&<div data-split-pane={secondary.id} className={'absolute overflow-hidden '+(vertical?'inset-x-0 bottom-0 h-1/2':'inset-y-0 right-0 w-1/2')}>
                  <ModuleErrorBoundary key={secondary.id} tabKey={secondary.id}><React.Suspense fallback={null}>{renderTab(secondary)}</React.Suspense></ModuleErrorBoundary>
                </div>}
                {/* 所有终端标签常驻挂载：切换标签或切换模块只隐藏，不清空会话；关闭标签卸载时才销毁 PTY */}
                {tabs
                  .filter((t) => t.type === 'terminal')
                  .map((t) => {
                    const second=secondary?.id===t.id
                    const visible = second||activeTab?.id===t.id
                    return (
                      <div key={t.id} className={visible ? 'absolute z-10 '+(!secondary?'inset-0':vertical?'inset-x-0 h-1/2 '+(second?'bottom-0':'top-0'):'inset-y-0 w-1/2 '+(second?'right-0':'left-0')) : 'hidden'}>
                        <ModuleErrorBoundary tabKey={t.id + ':' + t.type}>
                          <React.Suspense fallback={null}><TerminalView tab={t} active={visible} /></React.Suspense>
                        </ModuleErrorBoundary>
                      </div>
                    )
                  })}
              </div>
              <BottomPanel />
            </div>
            <AiPanel />
          </div>
        </div>
      </div>
      <FontControls />
      <StatusBar />
      <ConfirmHost />
      <ToastHost />
      {paletteOpen && <CommandPalette />}
      <OnboardingWizard />
    </div>
  )
}