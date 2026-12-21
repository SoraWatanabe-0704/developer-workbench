import { useEffect, useState } from 'react'
import { AppWindow, Bot, Command, Minus, Search, Settings, Square, X } from 'lucide-react'
import { useApp } from '../store/appStore'
import appIcon from '../assets/icon.png'
import { api, shortcutLabel } from '../lib/utils'
import { IconButton } from './ui'
import { useT } from '../lib/i18n'

export function TitleBar(): React.JSX.Element {
  const setPalette = useApp((s) => s.setPalette)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const layout = useApp((s) => s.settings.layout)
  const shortcuts = useApp((s) => s.settings.shortcuts)
  const updateLayout = useApp((s) => s.updateLayout)
  const newWindow = useApp((s) => s.newWindow)
  const [maximized, setMaximized] = useState(false)
  const t = useT()

  useEffect(() => {
    let alive = true
    void api.win.isMaximized().then((v) => alive && setMaximized(v))
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="drag-region flex h-10 shrink-0 items-center justify-between border-b border-border bg-sidebar pl-3 pr-0 select-none">
      <div className="flex items-center gap-2.5">
        <img src={appIcon} alt="Developer Workbench" className="h-6 w-6 shrink-0 rounded-md" draggable={false} />
        <div className="text-[13px] font-semibold tracking-tight text-foreground">Developer Workbench</div>
        <span className="rounded bg-muted px-1.5 py-[1px] text-[10px] font-medium text-muted-foreground">v1.0</span>
      </div>

      <button
        className="no-drag flex h-7 w-[min(440px,36vw)] cursor-pointer items-center gap-2 rounded-lg border border-border bg-card/70 px-3 text-[12px] text-muted-foreground shadow-sm transition-colors hover:border-input hover:bg-card"
        onClick={() => setPalette(true, 'search')}
        title={`全局搜索 ${shortcutLabel(shortcuts.globalSearch)} · 命令面板 ${shortcutLabel(shortcuts.commandPalette)}`}
      >
        <Search size={13} />
        <span className="flex-1 truncate text-left">{t('titlebar.searchPlaceholder')}</span>
        <Command size={12} className="opacity-60" />
        <span className="kbd">{shortcutLabel(shortcuts.commandPalette)}</span>
      </button>

      <div className="no-drag flex items-center gap-1">
        <IconButton title={`${t('titlebar.newWindow')} (${shortcutLabel(shortcuts.newWindow || 'Mod+Shift+N')})`} onClick={() => void newWindow()}>
          <AppWindow size={15} />
        </IconButton>
        <IconButton title={`${t('titlebar.aiAssistant')} (${shortcutLabel(shortcuts.toggleAi)})`} active={layout.aiPanelOpen} onClick={() => updateLayout({ aiPanelOpen: !layout.aiPanelOpen })}>
          <Bot size={16} />
        </IconButton>
        <IconButton title={t('titlebar.settings')} onClick={() => setActiveModule('settings')}>
          <Settings size={16} />
        </IconButton>
        <div className="mx-1.5 h-5 w-px bg-border" />
        <button className="flex h-10 w-11 items-center justify-center text-foreground/70 hover:bg-muted hover:text-foreground" title={t('titlebar.minimize')} onClick={() => void api.win.minimize()}>
          <Minus size={15} />
        </button>
        <button
          className="flex h-10 w-11 items-center justify-center text-foreground/70 hover:bg-muted hover:text-foreground"
          title={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
          onClick={() => void api.win.toggleMaximize().then(setMaximized)}
        >
          <Square size={12} />
        </button>
        <button className="flex h-10 w-11 items-center justify-center text-foreground/70 hover:bg-red-500 hover:text-white" title={t('titlebar.close')} onClick={() => void api.win.close()}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}