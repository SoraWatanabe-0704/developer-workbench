import { Database, LayoutDashboard, Layers, ScrollText, Send, Server, SlidersHorizontal, Boxes, Search, SquareTerminal } from 'lucide-react'
import { useApp, type ModuleKey } from '../store/appStore'
import { cn } from './ui'
import { openLocalTerminal } from '../lib/terminal'

const ITEMS: { key: ModuleKey; label: string; icon: React.ReactNode }[] = [
  { key: 'dashboard', label: '首页', icon: <LayoutDashboard size={18} /> },
  { key: 'database', label: '数据库', icon: <Database size={18} /> },
  { key: 'servers', label: '服务器', icon: <Server size={18} /> },
  { key: 'redis', label: 'Redis', icon: <Boxes size={18} /> },
  { key: 'elasticsearch', label: 'Elasticsearch', icon: <Search size={18} /> },
  { key: 'api', label: 'API Client', icon: <Send size={18} /> },
  { key: 'terminal', label: '本地终端', icon: <SquareTerminal size={18} /> },
  { key: 'connections', label: '连接管理', icon: <SlidersHorizontal size={18} /> },
  { key: 'environments', label: '环境管理', icon: <Layers size={18} /> },
  { key: 'logs', label: '操作日志', icon: <ScrollText size={18} /> }
]

export function ActivityBar(): React.JSX.Element {
  const active = useApp((s) => s.activeModule)
  const setActiveModule = useApp((s) => s.setActiveModule)
  return (
    <div className="flex w-[54px] shrink-0 flex-col items-center gap-1 border-r border-border bg-sidebar py-2">
      {ITEMS.map((it) => (
        <button
          key={it.key}
          title={it.label}
          onClick={() => {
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
            'relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors',
            active === it.key ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {active === it.key && <span className="absolute -left-[7px] top-2 h-5 w-[3px] rounded-r bg-primary" />}
          {it.icon}
        </button>
      ))}
    </div>
  )
}