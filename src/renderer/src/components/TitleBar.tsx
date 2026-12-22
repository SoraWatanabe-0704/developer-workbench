import { uiText } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { AppWindow, Sparkles, Minus, Search, Settings, Square, X } from 'lucide-react'
import { useApp } from '../store/appStore'
import appIcon from '../assets/icon.png'
import { api, shortcutLabel } from '../lib/utils'
import { IconButton } from './ui'
import { useT } from '../lib/i18n'

export function TitleBar(): React.JSX.Element {
  const version = useApp(s => s.info?.version)
  const module = useApp(s => s.activeModule)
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
    <div className="drag-region top-bar flex h-12 shrink-0 items-center justify-between border-b border-border bg-card pl-4 pr-0 select-none">
      <div className="flex items-center gap-2.5">
        <img src={appIcon} alt="Developer Workbench" className="h-6 w-6 shrink-0 rounded-md" draggable={false} />
        <div className="text-[13px] font-semibold tracking-tight text-foreground">Developer Workbench</div>
        <span className="rounded bg-muted px-1.5 py-[1px] text-[10px] font-medium text-muted-foreground">{version && 'v' + version}</span>
      </div>

      <button
        className="no-drag search-launcher flex h-8 w-[min(440px,36vw)] cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 text-[12px] text-muted-foreground shadow-sm transition-colors hover:border-input hover:bg-card"
        onClick={() => setPalette(true, 'search')}
        title={uiText('TitleBar.SearchCommands', shortcutLabel(shortcuts.globalSearch), shortcutLabel(shortcuts.commandPalette))}
      >
        <Search size={13} />
        <span className="flex-1 truncate text-left">{t('titlebar.searchPlaceholder')}</span>
        <span className="kbd">{shortcutLabel(shortcuts.globalSearch)}</span>
      </button>

      <div className="no-drag flex items-center gap-1">
        <IconButton title={`${t('titlebar.newWindow')} (${shortcutLabel(shortcuts.newWindow || 'Mod+Shift+N')})`} onClick={() => void newWindow()}>
          <AppWindow size={15} />
        </IconButton>
        <IconButton title={`${t('titlebar.aiAssistant')} (${shortcutLabel(shortcuts.toggleAi)})`} className="ai-switch" aria-pressed={layout.aiPanelOpen} active={layout.aiPanelOpen} onClick={() => updateLayout({ aiPanelOpen: !layout.aiPanelOpen })}>
          <Sparkles size={15} /> {t("titlebar.aiAssistant")}
        </IconButton>
        <IconButton active={module === "settings"} title={t('titlebar.settings')} onClick={() => setActiveModule('settings')}>
          <Settings size={16} />
        </IconButton>
        <div className="mx-1.5 h-5 w-px bg-border" />
        <button className="flex h-12 w-10 items-center justify-center text-foreground/70 hover:bg-muted hover:text-foreground" title={t('titlebar.minimize')} onClick={() => void api.win.minimize()}>
          <Minus size={15} />
        </button>
        <button
          className="flex h-12 w-10 items-center justify-center text-foreground/70 hover:bg-muted hover:text-foreground"
          title={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
          onClick={() => void api.win.toggleMaximize().then(setMaximized)}
        >
          <Square size={12} />
        </button>
        <button className="flex h-12 w-10 items-center justify-center text-foreground/70 hover:bg-red-500 hover:text-white" title={t('titlebar.close')} onClick={() => void api.win.close()}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}