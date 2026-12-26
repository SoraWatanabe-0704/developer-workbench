import { useApp } from '../store/appStore'
import { lazy, Suspense } from 'react'
const KafkaSidebar = lazy(() => import('./sidebar/KafkaSidebar').then(m => ({ default: m.KafkaSidebar })))
const ApiSidebar = lazy(() => import('./sidebar/ApiSidebar').then(m => ({ default: m.ApiSidebar })))
const DatabaseSidebar = lazy(() => import('./sidebar/DbSidebar').then(m => ({ default: m.DatabaseSidebar })))
const EsSidebar = lazy(() => import('./sidebar/DbSidebar').then(m => ({ default: m.EsSidebar })))
const RedisSidebar = lazy(() => import('./sidebar/DbSidebar').then(m => ({ default: m.RedisSidebar })))
const ServersSidebar = lazy(() => import('./sidebar/DbSidebar').then(m => ({ default: m.ServersSidebar })))
const LogsSidebar = lazy(() => import('./sidebar/MiscSidebar').then(m => ({ default: m.LogsSidebar })))
const SettingsSidebar = lazy(() => import('./sidebar/MiscSidebar').then(m => ({ default: m.SettingsSidebar })))

export function Sidebar(): React.JSX.Element | null {
  const module = useApp((s) => s.activeModule)
  const layout = useApp((s) => s.settings.layout)
  const updateLayout = useApp((s) => s.updateLayout)

  if (layout.sidebarCollapsed) return null

  let content: React.ReactNode = null
  switch (module) {
    case 'dashboard':
    case 'connections':
    case 'environments':
    case 'terminal':
      content = null
      break
    case 'database':
      content = <DatabaseSidebar />
      break
    case 'servers':
      content = <ServersSidebar />
      break
    case 'redis':
      content = <RedisSidebar />
      break
    case 'elasticsearch':
      content = <EsSidebar />
      break
    case 'kafka':
      content = <KafkaSidebar />
      break
    case 'api':
      content = <ApiSidebar />
      break
    case 'logs':
      content = <LogsSidebar />
      break
    case 'settings':
      content = <SettingsSidebar />
      break
  }

  return (
    <div className="relative flex shrink-0 flex-col border-r border-border bg-sidebar" style={{ width: layout.sidebarWidth, maxWidth: '32%' }}>
      <div className="min-h-0 flex-1 overflow-hidden"><Suspense fallback={null}>{content}</Suspense></div>
      <div
        className="absolute -right-[3px] top-0 z-20 h-full w-[6px] cursor-col-resize hover:bg-primary/30"
        onMouseDown={(e) => {
          e.preventDefault()
          const startX = e.clientX
          const startW = layout.sidebarWidth
          const move = (ev: MouseEvent): void => updateLayout({ sidebarWidth: Math.min(520, Math.max(200, startW + (ev.clientX - startX))) })
          const up = (): void => {
            window.removeEventListener('mousemove', move)
            window.removeEventListener('mouseup', up)
          }
          window.addEventListener('mousemove', move)
          window.addEventListener('mouseup', up)
        }}
      />
    </div>
  )
}
