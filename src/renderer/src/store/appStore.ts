import { prepareLocale, uiText } from '../lib/i18n'
import { create } from 'zustand'
import type {
  AppSettings,
  Connection,
  Environment,
  LayoutState,
  OperationLogEntry,
  WorkspaceTab,
  WorkspaceTabParams,
  WorkspaceTabType
} from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'
import { decodeWindowInit } from '@shared/windowInit'
import { api, errMsg, matchShortcut, uid } from '../lib/utils'

export type ModuleKey = 'diagram' | 'studio' | 'dashboard' | 'database' | 'servers' | 'redis' | 'elasticsearch' | 'kafka' | 'api' | 'terminal' | 'connections' | 'environments' | 'logs' | 'settings'

export interface ToastItem {
  id: string
  kind: 'success' | 'error' | 'info' | 'warning'
  message: string
}

export interface ConfirmOptions {
  title: string
  message?: string
  details?: string[]
  tone?: 'primary' | 'danger'
  confirmLabel?: string
  cancelLabel?: string
  /** 必须勾选的复选框文案（如“我已知晓风险”） */
  requireCheck?: string
  /** 必须原样输入的确认文本（如 DROP TABLE） */
  requireText?: string
}

let initializing = false
let localeRequest = 0
let settingsRevision = 0

export interface AppInfo {
  isPrimary: boolean
  version: string
  platform: string
  userData: string
  logFile: string
  usingSystemKeychain: boolean
}

interface OpenTabInput {
  type: WorkspaceTabType
  title: string
  params?: WorkspaceTabParams
  dedupeKey?: string
  pinned?: boolean
}

interface AppState {
  ready: boolean
  info: AppInfo | null
  settings: AppSettings
  environments: Environment[]
  connections: Connection[]
  tabs: WorkspaceTab[]
  tabKeys: Record<string, string>
  activeTabId: string | null
  activeModule: ModuleKey
  /** 各大分类（模块）各自记住的激活标签页，Tab 只属于当前大分类 */
  activeByModule: Partial<Record<ModuleKey, string | null>>
  /** 操作日志页当前筛选的模块路径（非 Tab 页面，状态放在 store 里供侧栏与页面共享） */
  logsPath: string
  /** 设置页当前分区（非 Tab 页面） */
  settingsPath: string
  toasts: ToastItem[]
  confirmState: (ConfirmOptions & { resolve: (v: boolean) => void }) | null
  recentLogs: OperationLogEntry[]
  themeResolved: 'light' | 'dark'
  paletteOpen: boolean
  paletteMode: 'commands' | 'search'
  sidebarVisible: boolean
  /** 主窗口才持久化会话标签页（次窗口不覆盖主窗口会话） */
  canPersistSession: boolean

  init: () => Promise<void>
  refreshEnvironments: () => Promise<void>
  refreshConnections: () => Promise<void>
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  updateLayout: (patch: Partial<LayoutState>) => void
  setActiveModule: (m: ModuleKey) => void
  setLogsPath: (p: string) => void
  setSettingsPath: (p: string) => void
  openTab: (t: OpenTabInput) => string
  scope:{current:string;env:string;api?:string}
  closed: WorkspaceTab[]
  closeTab: (id: string) => void
  closeTabs: (predicate: (t: WorkspaceTab) => boolean) => void
  setActiveTab: (id: string) => void
  updateTab: (id: string, patch: Partial<WorkspaceTab>) => void
  updateTabParams: (id: string, patch: Partial<WorkspaceTabParams>) => void
  toast: (kind: ToastItem['kind'], message: string) => void
  dismissToast: (id: string) => void
  confirm: (opts: ConfirmOptions) => Promise<boolean>
  resolveConfirm: (v: boolean) => void
  setPalette: (open: boolean, mode?: 'commands' | 'search') => void
  pushLog: (entry: OperationLogEntry) => void
  setRecentLogs: (logs: OperationLogEntry[]) => void
  envOf: (id: string | null | undefined) => Environment | undefined
  connOf: (id: string | null | undefined) => Connection | undefined
  resolvedTheme: () => 'light' | 'dark'
  /** 其它窗口修改设置后同步到当前窗口（不再回写） */
  applyExternalSettings: (settings: AppSettings) => void
  /** 打开一个空白新窗口 */
  newWindow: () => Promise<void>
  /** 将标签页移到新窗口（当前窗口关闭该标签） */
  moveTabToWindow: (id: string) => Promise<void>
  /** 在新窗口中打开标签页副本（当前窗口保留） */
  openTabInNewWindow: (id: string) => Promise<void>
}

function resolveTheme(theme: AppSettings['theme']): 'light' | 'dark' {
  if (theme === 'dark') return 'dark'
  if (theme === 'light') return 'light'
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

let layoutTimer: ReturnType<typeof setTimeout> | null = null

/** 标签页 → 所属左侧大分类（终端的本地/SSH 分属不同大分类） */
export function moduleOfTab(tab: (Pick<WorkspaceTab, 'type'> & { params?: WorkspaceTabParams }) | WorkspaceTabType, params?: WorkspaceTabParams): ModuleKey {
  const type = typeof tab === 'string' ? tab : tab.type
  const p = typeof tab === 'string' ? params : tab.params
  switch (type) {
    case 'connections':
      return 'connections'
    case 'environments':
      return 'environments'
    case 'logs':
      return 'logs'
    case 'settings':
      return 'settings'
    case 'api':
      return 'api'
    case 'redis-browser':
    case 'redis-command':
      return 'redis'
    case 'kafka':
      return 'kafka'
    case 'es-index':
    case 'es-dsl':
      return 'elasticsearch'
    case 'terminal':
      return p?.termKind === 'ssh' ? 'servers' : 'terminal'
    case 'ssh-forwards':
    case 'sftp':
    case 'file-editor':
      return 'servers'
    case 'diagram':
      return 'diagram'
    case 'studio':
      return 'studio'
    case 'dashboard':
      return 'dashboard'
    default:
      return 'database'
  }
}

/** 仅这些大分类使用多标签工作区；首页 / 连接管理 / 环境管理 / 操作日志 / 设置 为整页，不参与 Tab */
export function isWorkspaceModule(m: ModuleKey): boolean {
  return m === 'diagram' || m === 'studio' || m === 'database' || m === 'servers' || m === 'redis' || m === 'elasticsearch' || m === 'kafka' || m === 'api' || m === 'terminal'
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  info: null,
  settings: DEFAULT_SETTINGS,
  environments: [],
  connections: [],
  tabs: [],
  tabKeys: {},
  activeTabId: null,
  activeModule: 'dashboard',
  activeByModule: {},
  logsPath: '',
  settingsPath: 'general',
  toasts: [],
  confirmState: null,
  recentLogs: [],
  themeResolved: 'light',
  paletteOpen: false,
  paletteMode: 'commands',
  sidebarVisible: true,
  canPersistSession: false,

  async init() {
    if (initializing || get().ready) return
    initializing = true
    try {
      const [info, settings, environments, connections, logs] = await Promise.all([
        api.app.info(),
        api.settings.get().then(async settings => {
          await prepareLocale(settings.locale)
          return settings
        }),
        api.environments.list(),
        api.connections.list(),
        api.logs.list({ limit: 200 })
      ])
      const merged: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...settings,
        layout: { ...DEFAULT_SETTINGS.layout, ...(settings.layout ?? {}) },
        shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(settings.shortcuts ?? {}) }
      }
      set({
        info,
        settings: merged,
        environments,
        connections,
        recentLogs: logs,
        themeResolved: resolveTheme(merged.theme)
      })
      // 多窗口启动载荷：新窗口可能携带“移到新窗口 / 在新窗口打开”的标签页
      const boot = decodeWindowInit(new URLSearchParams(window.location.search).get('init'))
      if (boot && boot.tabs.length > 0) {
        let activeId: string | null = null
        boot.tabs.forEach((t, i) => {
          const id = get().openTab({ type: t.type, title: t.title, params: t.params, pinned: t.pinned })
          if (i === (boot.activeIndex ?? 0)) activeId = id
        })
        if (activeId) get().setActiveTab(activeId)
      } else if (info.isPrimary) {
        // 主窗口：恢复上次会话的标签页 / 当前模块；没有会话记录时进入首页
        const saved = await api.session.load()
        if (saved && Array.isArray(saved.tabs) && saved.tabs.length > 0) {
          const idMap = new Map<string, string>()
          saved.tabs.forEach((t) => {
            if (!t || !t.type) return
            const newId = get().openTab({ type: t.type, title: t.title, params: t.params ?? {}, pinned: t.pinned })
            if (t.id) idMap.set(t.id, newId)
          })
          const restoredActive = saved.activeTabId ? (idMap.get(saved.activeTabId) ?? null) : null
          const mod = saved.activeModule as ModuleKey
          if (mod && isWorkspaceModule(mod) && restoredActive && get().tabs.some((t) => t.id === restoredActive)) {
            const tab = get().tabs.find((t) => t.id === restoredActive)
            set({ activeModule: moduleOfTab(tab!), activeTabId: restoredActive })
          } else if (mod === 'logs' || mod === 'settings' || mod === 'connections' || mod === 'environments') {
            set({ activeModule: mod })
          } else {
            get().setActiveModule('dashboard')
          }
        } else {
          get().setActiveModule('dashboard')
        }
      }
      set({ ready: true, canPersistSession: info.isPrimary && !boot })
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        const s = get().settings
        if (s.theme === 'system') set({ themeResolved: resolveTheme('system') })
      })
    } catch (e) {
      get().toast('error', uiText('Feedback.Initialize') + errMsg(e))
      set({ ready: true })
    } finally {
      initializing = false
    }
  },

  async refreshEnvironments() {
    const environments = await api.environments.list()
    set({ environments })
  },

  async refreshConnections() {
    const connections = await api.connections.list()
    set({ connections })
  },

  async updateSettings(patch) {
    if (patch.locale) {
      const request = ++localeRequest
      await prepareLocale(patch.locale)
      if (request !== localeRequest) return
    }
    const prev = get().settings
    const next: AppSettings = { ...prev, ...patch, layout: patch.layout ? { ...prev.layout, ...patch.layout } : prev.layout }
    set({ settings: next, themeResolved: resolveTheme(next.theme) })
    try {
      const saved = await api.settings.update(patch)
      get().applyExternalSettings(saved)
    } catch (e) {
      if (patch.shortcuts||patch.studioGlobal!==undefined) {
        set({settings:{...get().settings,shortcuts:prev.shortcuts,studioGlobal:prev.studioGlobal}})
      }
      get().toast('error', uiText('Feedback.SaveSettings') + errMsg(e))
    }
  },

  updateLayout(patch) {
    const prev = get().settings
    const layout = { ...prev.layout, ...patch }
    set({ settings: { ...prev, layout } })
    if (layoutTimer) clearTimeout(layoutTimer)
    layoutTimer = setTimeout(() => {
      void api.settings.update({ layout }).catch(() => undefined)
    }, 300)
  },

  setActiveModule(m) {
    // 首页 / 连接管理 / 环境管理 / 操作日志 / 设置：整页模块，不参与标签页
    if (!isWorkspaceModule(m)) {
      if (m === 'logs') set({ activeModule: m, logsPath: '' })
      else set({ activeModule: m })
      return
    }
    // 大分类工作区：恢复该分类上次激活的标签页
    const tabs = get().tabs.filter((t) => moduleOfTab(t) === m)
    const saved = get().activeByModule[m]
    const active = saved && tabs.some((t) => t.id === saved) ? saved : (tabs[0]?.id ?? null)
    set({ activeModule: m, activeTabId: active })
  },

  setLogsPath(p) {
    set({ logsPath: p })
  },

  setSettingsPath(p) {
    set({ settingsPath: p })
  },

  openTab(t) {
    const s = get()
    const mod = moduleOfTab(t)
    if (s.ready && t.type!=='studio') {
      const {current,env,api}=s.scope
      const params={projectId:current,scopeEnv:env,...(t.type==='api'&&api?{apiEnvironment:api}:{}),...t.params}
      t={...t,params,dedupeKey:t.dedupeKey&&(current||env)?JSON.stringify([current,env,t.dedupeKey]):t.dedupeKey}
    }
    if (t.dedupeKey) {
      const existing = s.tabs.find((x) => s.tabKeys[x.id] === t.dedupeKey)
      if (existing) {
        // 单例标签页已存在：不新开，只激活并按需更新参数
        const params = t.params ? { ...existing.params, ...t.params } : existing.params
        set({
          activeTabId: existing.id,
          activeModule: mod,
          activeByModule: { ...s.activeByModule, [mod]: existing.id },
          tabs: params === existing.params ? s.tabs : s.tabs.map((x) => (x.id === existing.id ? { ...x, params } : x))
        })
        return existing.id
      }
    }
    const id = uid('tab_')
    const tab: WorkspaceTab = { id, type: t.type, title: t.title, params: t.params ?? {}, pinned: t.pinned }
    set({
      tabs: [...s.tabs, tab],
      tabKeys: t.dedupeKey ? { ...s.tabKeys, [id]: t.dedupeKey } : s.tabKeys,
      activeTabId: id,
      activeModule: mod,
      activeByModule: { ...s.activeByModule, [mod]: id }
    })
    return id
  },

  scope:{current:'',env:''},
  closed: [],
  closeTab(id) {
    const s = get()
    const target = s.tabs.find((t) => t.id === id)
    if (!target) return
    set({ closed: [target, ...s.closed].slice(0, 10) })
    const mod = moduleOfTab(target)
    const before = s.tabs.filter((t) => moduleOfTab(t) === mod)
    const idx = before.findIndex((t) => t.id === id)
    const remaining = before.filter((t) => t.id !== id)
    const next = remaining[idx] ?? remaining[idx - 1] ?? null
    const tabs = s.tabs.filter((t) => t.id !== id)
    const tabKeys = { ...s.tabKeys }
    delete tabKeys[id]
    const activeByModule = { ...s.activeByModule, [mod]: next ? next.id : null }
    const activeTabId = s.activeModule === mod ? (next ? next.id : null) : s.activeTabId
    set({ tabs, tabKeys, activeTabId, activeByModule })
  },

  closeTabs(predicate) {
    const s = get()
    const removed = s.tabs.filter(predicate)
    if (!removed.length) return
    const tabs = s.tabs.filter((t) => !predicate(t))
    const tabKeys = { ...s.tabKeys }
    removed.forEach((t) => delete tabKeys[t.id])
    const activeByModule = { ...s.activeByModule }
    for (const mod of ['diagram', 'studio', 'database', 'servers', 'redis', 'elasticsearch', 'kafka', 'api', 'terminal'] as ModuleKey[]) {
      const modTabs = tabs.filter((t) => moduleOfTab(t) === mod)
      const cur = activeByModule[mod]
      if (cur && !modTabs.some((t) => t.id === cur)) activeByModule[mod] = modTabs[modTabs.length - 1]?.id ?? null
    }
    const activeTabId = s.activeModule && isWorkspaceModule(s.activeModule)
      ? (activeByModule[s.activeModule] ?? null)
      : s.activeTabId
    set({ tabs, tabKeys, activeTabId, activeByModule,closed:[...removed.reverse(),...s.closed].slice(0,10) })
  },

  setActiveTab(id) {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    const mod = moduleOfTab(tab)
    set({ activeTabId: id, activeModule: mod, activeByModule: { ...get().activeByModule, [mod]: id } })
  },

  updateTab(id, patch) {
    set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })
  },

  updateTabParams(id, patch) {
    set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, params: { ...t.params, ...patch } } : t)) })
  },

  toast(kind, message) {
    const id = uid('toast_')
    set({ toasts: [...get().toasts, { id, kind, message }] })
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 3200)
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },

  confirm(opts) {
    return new Promise<boolean>((resolve) => {
      set({ confirmState: { ...opts, resolve } })
    })
  },

  resolveConfirm(v) {
    const st = get().confirmState
    if (st) {
      st.resolve(v)
      set({ confirmState: null })
    }
  },

  setPalette(open, mode = 'commands') {
    set({ paletteOpen: open, paletteMode: mode })
  },

  pushLog(entry) {
    const logs = [entry, ...get().recentLogs]
    if (logs.length > 500) logs.length = 500
    set({ recentLogs: logs })
  },

  setRecentLogs(logs) {
    set({ recentLogs: logs })
  },

  envOf(id) {
    if (!id) return undefined
    return get().environments.find((e) => e.id === id)
  },

  connOf(id) {
    if (!id) return undefined
    return get().connections.find((c) => c.id === id)
  },

  resolvedTheme() {
    return get().themeResolved
  },

  async applyExternalSettings(settings) {
    const revision = ++settingsRevision
    const loading = prepareLocale(settings.locale)
    if (loading) {
      await loading
      if (revision !== settingsRevision) return
    }
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...settings,
      layout: { ...DEFAULT_SETTINGS.layout, ...(settings.layout ?? {}) },
      shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(settings.shortcuts ?? {}) }
    }
    set({ settings: merged, themeResolved: resolveTheme(merged.theme) })
  },

  async newWindow() {
    try {
      await api.win.newWindow()
    } catch (e) {
      get().toast('error', uiText('Feedback.OpenWindow') + errMsg(e))
    }
  },

  async moveTabToWindow(id) {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    try {
      await api.win.newWindow({ tabs: [{ type: tab.type, title: tab.title, params: tab.type==='terminal'?{...tab.params,path:uid('term_')}:tab.params, pinned: tab.pinned }], activeIndex: 0 })
      get().closeTab(id)
      get().toast('success', uiText('Feedback.MovedTab', tab.title))
    } catch (e) {
      get().toast('error', uiText('Feedback.MoveTab') + errMsg(e))
    }
  },

  async openTabInNewWindow(id) {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    try {
      await api.win.newWindow({ tabs: [{ type: tab.type, title: tab.title, params: tab.type==='terminal'?{...tab.params,path:uid('term_')}:tab.params, pinned: tab.pinned }], activeIndex: 0 })
    } catch (e) {
      get().toast('error', uiText('Feedback.OpenWindow') + errMsg(e))
    }
  }
}))

/** 模块切换 + 全局快捷键匹配（组合键来自设置） */
export function comboPressed(e: KeyboardEvent, combo: string): boolean {
  return matchShortcut(e, combo)
}