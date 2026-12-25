import { openDiagram } from '../diagram/open'
import { studio } from '../studio/state'
import { useAiStore } from '../store/aiStore'
import { shortcutLabel } from '../lib/utils'
import {
  Sparkles,
  Shapes,
  Wrench,
  Workflow,
  Database,
  LayoutDashboard,
  Layers,
  ScrollText,
  Send,
  Server,
  SlidersHorizontal,
  Boxes,
  Search,
  SquareTerminal
} from 'lucide-react'
import { useApp, type ModuleKey } from '../store/appStore'
import { cn } from './ui'
import { openLocalTerminal } from '../lib/terminal'
import { useT } from '../lib/i18n'

const ITEMS: { key: ModuleKey; i18n: string; fallback: string; icon: React.ReactNode }[] = [
  { key: 'dashboard', i18n: 'nav.dashboard', fallback: '首页', icon: <LayoutDashboard size={18} /> },
  { key: 'studio', i18n: 'nav.studio', fallback: '开发工具箱', icon: <Wrench size={18} /> },
  { key: 'diagram', i18n: 'nav.diagram', fallback: '绘图设计', icon: <Shapes size={18} /> },
  { key: 'database', i18n: 'nav.database', fallback: '数据库', icon: <Database size={18} /> },
  { key: 'servers', i18n: 'nav.servers', fallback: '服务器', icon: <Server size={18} /> },
  { key: 'redis', i18n: 'nav.redis', fallback: 'Redis', icon: <Boxes size={18} /> },
  { key: 'elasticsearch', i18n: 'nav.elasticsearch', fallback: 'Elasticsearch', icon: <Search size={18} /> },
  { key: 'kafka', i18n: 'nav.kafka', fallback: 'Kafka', icon: <Workflow size={18} /> },
  { key: 'api', i18n: 'nav.api', fallback: 'API Client', icon: <Send size={18} /> },
  { key: 'terminal', i18n: 'nav.terminal', fallback: '本地终端', icon: <SquareTerminal size={18} /> },
  { key: 'connections', i18n: 'nav.connections', fallback: '连接管理', icon: <SlidersHorizontal size={18} /> },
  { key: 'environments', i18n: 'nav.environments', fallback: '环境管理', icon: <Layers size={18} /> },
  { key: 'logs', i18n: 'nav.logs', fallback: '操作日志', icon: <ScrollText size={18} /> }
]

export function ActivityBar(): React.JSX.Element {
  const active = useApp((s) => s.activeModule)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const t = useT()
  const open = useApp((s) => s.settings.layout.aiPanelOpen)
  const shortcut = useApp((s) => s.settings.shortcuts.toggleAi)
  const toggle = useApp((s) => s.updateLayout)
  const configured = useAiStore((s) => s.providers.length > 0)
  const label = t(open ? 'dashboard.closeAi' : 'dashboard.openAi')
  return (
    <nav className="app-rail flex w-[62px] shrink-0 flex-col items-center overflow-hidden py-3">
      <div className="rail-modules flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto">
        {ITEMS.map((it) => (
          <button
            key={it.key}
            aria-label={t(it.i18n)}
            aria-current={active === it.key ? 'page' : undefined}
            data-module={it.key}
            title={t(it.i18n) === it.i18n ? it.fallback : t(it.i18n)}
            onClick={() => {
              if (it.key === 'diagram' && !useApp.getState().tabs.some((t) => t.type === 'diagram')) {
                openDiagram()
                return
              }
              if (it.key === 'studio' && !useApp.getState().tabs.some((t) => t.type === 'studio')) {
                studio()
                return
              }
              if (it.key === 'terminal') {
                const st = useApp.getState()
                const hasLocal = st.tabs.some((t) => t.type === 'terminal' && (t.params.termKind ?? 'local') !== 'ssh')
                if (hasLocal) st.setActiveModule('terminal')
                else openLocalTerminal()
                return
              }
              setActiveModule(it.key)
            }}
            className={cn(
              'relative flex shrink-0 h-10 w-10 items-center justify-center rounded-lg transition-colors',
              active === it.key ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            {active === it.key && <span className="absolute -left-[11px] top-2.5 h-5 w-[3px] rounded-r bg-indigo-300" />}
            {it.icon}
          </button>
        ))}
      </div>
      <button
        type="button"
        data-ai-toggle
        data-configured={configured}
        aria-label={label}
        aria-pressed={open}
        title={`${label} (${shortcutLabel(shortcut || 'Mod+Shift+A')})`}
        onClick={() => toggle({ aiPanelOpen: !open })}
        className="mt-1.5 flex h-10 w-10 shrink-0 items-center justify-center transition-colors"
      >
        <Sparkles size={18} />
      </button>
    </nav>
  )
}
