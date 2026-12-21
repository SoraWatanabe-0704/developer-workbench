import { useEffect, useState } from 'react'
import { Bot, CircleDot, Database, Layers, PanelBottom, ShieldAlert } from 'lucide-react'
import { useApp } from '../store/appStore'
import { api } from '../lib/utils'
import { Badge } from './ui'

export function StatusBar(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateLayout = useApp((s) => s.updateLayout)
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const tabs = useApp((s) => s.tabs)
  const activeTabId = useApp((s) => s.activeTabId)
  const info = useApp((s) => s.info)
  const [providerName, setProviderName] = useState<string>('未配置 AI')
  const [providerOk, setProviderOk] = useState<boolean>(true)

  useEffect(() => {
    let alive = true
    void api.ai
      .listProviders()
      .then((list) => {
        if (!alive) return
        const def = list[0]
        setProviderName(def ? `${def.name} · ${def.model}` : '未配置 AI')
        setProviderOk(!!def)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [tabs.length, settings.layout.aiPanelOpen])

  const activeTab = tabs.find((t) => t.id === activeTabId)
  const conn = connections.find((c) => c.id === activeTab?.params.connectionId)
  const env = environments.find((e) => e.id === (conn?.environmentId ?? settings.activeEnvironmentId))
  const layout = settings.layout

  return (
    <div className="flex h-[26px] shrink-0 items-center justify-between border-t border-border bg-sidebar px-2.5 text-[11.5px] text-muted-foreground">
      <div className="flex items-center gap-3">
        {conn ? (
          <span className="flex items-center gap-1.5 text-foreground/80">
            <Database size={12} />
            {conn.name}
            <Badge color="gray" className="!py-0 !text-[10px]">
              {conn.kind}
            </Badge>
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <CircleDot size={11} /> 就绪
          </span>
        )}
        {env && (
          <span className="flex items-center gap-1" style={{ color: env.color }}>
            <Layers size={12} />
            {env.name}
            {env.isProduction && <ShieldAlert size={12} className="text-red-500" />}
          </span>
        )}
      </div>
      <div className="flex items-center gap-4">
        <button className="flex items-center gap-1 hover:text-foreground" title="SQL 执行模式（在设置中修改）">
          <Database size={11} /> SQL 模式：
          <span className="text-foreground/80">{settings.sqlExecutionMode === 'manual' ? '手动执行' : settings.sqlExecutionMode === 'auto' ? '自动执行' : '混合执行'}</span>
        </button>
        <button
          className="flex items-center gap-1 hover:text-foreground"
          title="切换底部面板"
          onClick={() => updateLayout({ bottomPanelOpen: !layout.bottomPanelOpen })}
        >
          <PanelBottom size={12} /> 面板
        </button>
        <button className="flex items-center gap-1 hover:text-foreground" title="AI 模型（在设置中配置）" onClick={() => useApp.getState().setActiveModule('settings')}>
          <Bot size={12} className={providerOk ? 'text-primary' : ''} />
          {providerName}
        </button>
        <span className="text-muted-foreground/70">v{info?.version ?? '1.0.0'}</span>
      </div>
    </div>
  )
}