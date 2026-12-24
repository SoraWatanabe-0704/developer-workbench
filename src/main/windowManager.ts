import { app, BrowserWindow, nativeTheme, screen, shell, type Rectangle } from 'electron'
import { join } from 'path'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import type { AppContext } from './appContext'
import type { WindowInitPayload } from '../shared/types'
import { encodeWindowInit } from '../shared/windowInit'

/**
 * 多窗口管理：
 * - 主窗口（primary）：恢复/保存窗口位置尺寸（window-state.json）
 * - 次窗口：基于当前聚焦窗口层叠偏移（+32px），自动收拢到所在显示器工作区
 * - 所有窗口共享同一个 AppContext（数据库连接、SQLite、AI 配置、日志等），关闭任意窗口不影响其它窗口；
 *   关闭最后一个窗口时按平台策略退出（macOS 保留应用，其它平台退出）
 */

interface SavedWindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

const DEFAULT_WIDTH = 1500
const DEFAULT_HEIGHT = 940
const MIN_WIDTH = 1080
const MIN_HEIGHT = 700
const CASCADE_OFFSET = 32

let primaryWindow: BrowserWindow | null = null
let lastCreated: BrowserWindow | null = null
/** 窗口创建后、渲染进程首屏就绪前的「待显示」回调（按 window.id） */
const revealHooks = new Map<number, () => void>()
/** 尚未完成首屏显示的窗口：禁止外部提前 show()，避免闪烁 */
const pendingReveal = new Set<number>()

function stateFilePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function loadPrimaryState(): SavedWindowState | null {
  try {
    const raw = JSON.parse(readFileSync(stateFilePath(), 'utf8')) as SavedWindowState
    if (!raw || typeof raw.width !== 'number' || typeof raw.height !== 'number') return null
    const w = Math.max(MIN_WIDTH, Math.round(raw.width))
    const h = Math.max(MIN_HEIGHT, Math.round(raw.height))
    if (typeof raw.x === 'number' && typeof raw.y === 'number') {
      // 校验保存的位置是否仍落在某块屏幕内（外接显示器拔出后避免窗口“消失”）
      const rect: Rectangle = { x: Math.round(raw.x), y: Math.round(raw.y), width: w, height: h }
      const visible = screen.getAllDisplays().some((d) => intersectionArea(rect, d.workArea) >= 120 * 80)
      if (!visible) return { width: w, height: h, maximized: !!raw.maximized }
    }
    return { x: raw.x, y: raw.y, width: w, height: h, maximized: !!raw.maximized }
  } catch {
    return null
  }
}

function savePrimaryState(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  try {
    const bounds = win.getNormalBounds()
    const state: SavedWindowState = { ...bounds, maximized: win.isMaximized() }
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(stateFilePath(), JSON.stringify(state, null, 2))
  } catch {
    /* 忽略持久化失败 */
  }
}

function intersectionArea(a: Rectangle, b: Rectangle): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

interface Placement {
  x?: number
  y?: number
  width: number
  height: number
}

/** 次窗口位置：以当前聚焦（或最近创建）窗口为基准向右下层叠，并限制在显示器工作区内 */
function cascadePlacement(): Placement {
  const source = BrowserWindow.getFocusedWindow() ?? (lastCreated && !lastCreated.isDestroyed() ? lastCreated : null)
  const display = source ? screen.getDisplayMatching(source.getBounds()) : screen.getPrimaryDisplay()
  const wa = display.workArea
  const base = source
    ? source.getBounds()
    : { x: wa.x + Math.round((wa.width - Math.min(DEFAULT_WIDTH, wa.width - 48)) / 2), y: wa.y + 24, width: Math.min(DEFAULT_WIDTH, wa.width - 48), height: Math.min(DEFAULT_HEIGHT, wa.height - 48) }
  const width = Math.max(Math.min(MIN_WIDTH, wa.width), Math.min(base.width, wa.width - 24))
  const height = Math.max(Math.min(MIN_HEIGHT, wa.height), Math.min(base.height, wa.height - 24))
  let x = base.x + CASCADE_OFFSET
  let y = base.y + CASCADE_OFFSET
  // 超出右/下边界时回卷到工作区左上附近
  if (x + width > wa.x + wa.width) x = wa.x + CASCADE_OFFSET
  if (y + height > wa.y + wa.height) y = wa.y + CASCADE_OFFSET
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - width))
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - height))
  return { x, y, width, height }
}

export interface CreateWindowOptions {
  /** 主窗口：恢复上次位置尺寸并持久化 */
  primary?: boolean
  /** 新窗口启动时要恢复的标签页（“移到新窗口 / 在新窗口打开”） */
  init?: WindowInitPayload
}

export function createAppWindow(ctx: AppContext, opts: CreateWindowOptions = {}): BrowserWindow {
  const isPrimary = !!opts.primary
  const dark = ctx.settings.get().theme === 'dark' || (ctx.settings.get().theme === 'system' && nativeTheme.shouldUseDarkColors)

  let placement: Placement
  let startMaximized = false
  if (isPrimary) {
    const saved = loadPrimaryState()
    if (saved) {
      placement = { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
      startMaximized = !!saved.maximized
    } else {
      const wa = screen.getPrimaryDisplay().workArea
      const width = Math.min(DEFAULT_WIDTH, Math.max(MIN_WIDTH, wa.width - 48))
      const height = Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, wa.height - 48))
      placement = { width, height }
    }
  } else {
    placement = cascadePlacement()
  }

  const win = new BrowserWindow({
    ...placement,
    minWidth: Math.min(MIN_WIDTH, screen.getDisplayNearestPoint({ x: placement.x ?? 0, y: placement.y ?? 0 }).workArea.width),
    minHeight: MIN_HEIGHT,
    show: false,
    frame: false,
    // 与 index.css 的 --background 保持一致，避免显示前/缩放时露出异色底
    backgroundColor: dark ? '#0f131f' : '#f5f7fc',
    title: 'Developer Workbench',
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  ctx.setWindow(win)
  lastCreated = win
  if (isPrimary) primaryWindow = win

  // 首帧阈值：ready-to-show 只代表首帧（可能是加载占位页）已绘制；
  // 真正显示窗口需要等渲染进程完成初始化（含会话恢复、当前标签页渲染）后发来 signalReady，
  // 否则 macOS 关闭窗口再重新打开时会先闪一下空白/加载页。
  let revealed = false
  let readyToShow = false
  let rendererReady = false
  let softFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let hardFallbackTimer: ReturnType<typeof setTimeout> | null = null

  const reveal = (): void => {
    if (win.isDestroyed() || revealed || !readyToShow || !rendererReady) return
    revealed = true
    pendingReveal.delete(win.id)
    if (softFallbackTimer) {
      clearTimeout(softFallbackTimer)
      softFallbackTimer = null
    }
    if (hardFallbackTimer) {
      clearTimeout(hardFallbackTimer)
      hardFallbackTimer = null
    }
    if (isPrimary && startMaximized) win.maximize()
    win.show()
    win.focus()
  }

  win.once('ready-to-show', () => {
    readyToShow = true
    reveal()
  })
  pendingReveal.add(win.id)
  revealHooks.set(win.id, () => {
    rendererReady = true
    reveal()
  })
  // 兜底：渲染进程异常或初始化过慢时，仍保证窗口最终可见
  win.webContents.once('did-finish-load', () => {
    if (revealed) return
    softFallbackTimer = setTimeout(() => {
      rendererReady = true
      reveal()
    }, 3500)
  })
  win.webContents.once('did-fail-load', () => {
    rendererReady = true
    reveal()
  })
  hardFallbackTimer = setTimeout(() => {
    rendererReady = true
    reveal()
  }, 8000)

  // 窗口尺寸/最大化变化防抖保存（仅主窗口；退出前也会在 close 时再存一次）
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleSave = (): void => {
    if (!isPrimary) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      if (!win.isDestroyed() && !win.isMinimized()) savePrimaryState(win)
    }, 400)
  }
  win.on('resize', scheduleSave)
  win.on('move', scheduleSave)
  win.on('maximize', scheduleSave)
  win.on('unmaximize', scheduleSave)

  win.on('close', () => {
    if (isPrimary) savePrimaryState(win)
  })

  win.on('closed', () => {
    if (saveTimer) clearTimeout(saveTimer)
    if (softFallbackTimer) clearTimeout(softFallbackTimer)
    if (hardFallbackTimer) clearTimeout(hardFallbackTimer)
    revealHooks.delete(win.id)
    pendingReveal.delete(win.id)
    ctx.removeWindow(win)
    if (primaryWindow === win) primaryWindow = null
    if (lastCreated === win) lastCreated = null
  })

  // 渲染进程不允许直接打开新窗口；外部链接交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 启动载荷（要恢复的标签页）通过 query 传递，避免首屏渲染前再走一次异步 IPC
  const encoded = encodeWindowInit(opts.init)
  const query = encoded ? { init: encoded } : undefined
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    if (encoded) url.searchParams.set('init', encoded)
    void win.loadURL(url.toString())
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), query ? { query } : undefined)
  }

  return win
}

export function getPrimaryWindow(): BrowserWindow | null {
  return primaryWindow && !primaryWindow.isDestroyed() ? primaryWindow : null
}

/** 渲染进程完成首屏（初始化 + 当前标签页渲染）后调用：安全地显示窗口，避免先闪空白/加载页 */
export function markWindowRendererReady(sender: Electron.WebContents): void {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win) return
  revealHooks.get(win.id)?.()
}

/** 第二个实例启动时：聚焦已有的主窗口（若主窗口不存在则聚焦任一存活窗口） */
export function focusExistingWindow(): void {
  const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  const win = getPrimaryWindow() ?? all[0]
  if (!win) return
  // 窗口尚未完成首屏显示（仍在后台初始化）：不要提前 show()，等 reveal() 时再显示并聚焦
  if (pendingReveal.has(win.id)) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}