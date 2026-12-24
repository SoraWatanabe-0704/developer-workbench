import { ScopeBar } from '../studio/Rail'
import { uiText } from '../lib/i18n'
import { useAiStore } from '../store/aiStore'
import { Bot, CircleDot, Database, Layers, PanelBottom, Presentation, ShieldAlert } from 'lucide-react'
import { isWorkspaceModule, useApp } from '../store/appStore'

import { Badge } from './ui'

export function StatusBar(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateLayout = useApp((s) => s.updateLayout)
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const tabs = useApp((s) => s.tabs)
  const activeTabId = useApp((s) => s.activeTabId)
  const info = useApp((s) => s.info)
  const module = useApp(s => s.activeModule)
  const provider = useAiStore(s => s.providers.find(p => p.id === s.providerId) ?? s.providers[0])
  const providerName = provider ? provider.name + ' · ' + provider.model : uiText('StatusBar.AiNotConfigured')
  const openSettings = (section: string): void => {
    useApp.getState().setActiveModule('settings')
    useApp.getState().setSettingsPath(section)
  }

  const activeTab = isWorkspaceModule(module) ? tabs.find((t) => t.id === activeTabId) : undefined
  const conn = connections.find((c) => c.id === activeTab?.params.connectionId)
  const env = environments.find((e) => e.id === (conn?.environmentId ?? settings.activeEnvironmentId))
  const layout = settings.layout

  return (
    <div className="status-strip flex h-[30px] shrink-0 items-center justify-between border-t border-border bg-card px-2.5 text-[11.5px] text-muted-foreground">
      <div className="flex min-w-0 items-center gap-3">
        <ScopeBar />
        {conn ? (
          <span className="flex min-w-0 items-center gap-1.5 text-foreground/80">
            <Database size={12} />
            <span className="truncate">{conn.name}</span>
            <Badge color="gray" className="!py-0 !text-[10px]">
              {conn.kind}
            </Badge>
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <CircleDot className="text-emerald-500" size={11} />  {uiText('StatusBar.Ready')}</span>
        )}
        {env && (
          <span className="flex items-center gap-1" style={{ color: env.color }}>
            <Layers size={12} />
            {env.name}
            {env.isProduction && <ShieldAlert size={12} className="text-red-500" />}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          data-presentation-mode
          aria-label={uiText('Fonts.presentation')}
          aria-pressed={settings.presentationMode}
          title={settings.presentationMode ? uiText('Fonts.exitPresentation') : uiText('Fonts.startPresentation')}
          className="flex h-6 items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary"
          onClick={() => void useApp.getState().updateSettings({ presentationMode: !settings.presentationMode })}
        >
          <Presentation size={13} />
          {settings.presentationMode && uiText('Fonts.presentation')}
        </button>
        <button className="flex items-center gap-1 hover:text-foreground" onClick={() => openSettings("sql")} title={uiText('StatusBar.SqlExecutionPreferences')}>
          <Database size={11} />  {uiText('StatusBar.SqlMode')} <span className="text-foreground/80">{settings.sqlExecutionMode === 'manual' ? uiText('StatusBar.Manual') : settings.sqlExecutionMode === 'auto' ? uiText('StatusBar.Automatic') : uiText('StatusBar.Mixed')}</span>
        </button>
        <button
          className="flex items-center gap-1 hover:text-foreground"
          title={uiText('StatusBar.ToggleBottomPanel')}
          onClick={() => updateLayout({ bottomPanelOpen: !layout.bottomPanelOpen })}
        >
          <PanelBottom size={12} />  {uiText('StatusBar.Panel')}</button>
        <button className="flex items-center gap-1 hover:text-foreground" title={uiText('StatusBar.ConfigureAiModels')} onClick={() => openSettings('ai')}>
          <Bot size={12} className={provider ? 'text-primary' : ''} />
          <span className="max-w-[18vw] truncate">{providerName}</span>
        </button>
        <span className="text-muted-foreground/70">v{info?.version ?? '1.0.0'}</span>
      </div>
    </div>
  )
}