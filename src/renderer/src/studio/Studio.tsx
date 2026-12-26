import { lazy, Suspense } from 'react'
import type { WorkspaceTab } from '@shared/types'
import { tr } from '../lib/dbText'
import { changeView, groupTitle, studio, title, useStudio, ViewContext } from './state'
import { destinations, modesFor, rootOf } from './navigation'
import { Tools } from './Tools'
import { Clips, Projects } from './Library'
import { Management, Local } from './Manage'
import { Http, Middleware } from './Http'
import { Operations } from './Operations'
const Nacos = lazy(() => import('./services/Nacos'))
const Resources = lazy(() => import('./services/Resources'))
const Nginx = lazy(() => import('./services/Nginx'))

function Content({ tab, page }: { tab: WorkspaceTab; page: string }) {
  const scope = useStudio((s) => JSON.stringify([s.current, s.env]))
  // Older saved tabs may point to tools that now live in Settings.
  if (destinations[page])
    return (
      <button className="action" onClick={() => studio(page)}>
        {tr('前往设置', 'Open settings')} · {title(page)} ↗
      </button>
    )
  switch (rootOf(page)) {
    case 'projects':
      return <Projects />
    case 'clips':
      return <Clips tab={tab} />
    case 'git':
      return <Local git />
    case 'docker':
      return page === 'service' ? <Management page={page} /> : <Local git={false} />
    case 'tasks':
      return <Management page={page} />
    case 'mock':
      return <Http page={page} />
    case 'nacos':
      return <Nacos key={scope} focus={tab.params.title} />
    case 'resources':
      return <Resources key={scope} focus={tab.params.title} />
    case 'nginx':
      return <Nginx key={scope} focus={tab.params.title} />
    case 'rabbit':
      return <Middleware page={page} />
    case 'redis':
    case 'logs':
      return <Operations tab={tab} />
    default:
      return <Tools tab={tab} />
  }
}

export default function Studio({ tab }: { tab: WorkspaceTab }) {
  const page = tab.params.path || 'tools'
  const root = rootOf(page)
  const modes = modesFor(page)
  const ready = useStudio((s) => s.ready)
  const project = useStudio((s) => s.library.projects.find((p) => p.id === s.current)?.name)
  return (
    <main className="studio" data-page={page}>
      <header>
        <div>
          <small>{project || tr('个人工作区', 'Personal workspace')}</small>
          <h1>{groupTitle(page)}</h1>
        </div>
        {modes.length > 1 && root !== 'clips' && (
          <nav className="studio-modes" aria-label={groupTitle(page)}>
            {modes.map((mode) => (
              <button key={mode} data-studio-mode={mode} aria-pressed={mode === page} onClick={() => changeView(tab, mode)}>
                {title(mode)}
              </button>
            ))}
          </nav>
        )}
      </header>
      {!ready ? (
        <p>…</p>
      ) : (
        <ViewContext.Provider key={page} value={{ tabId: tab.id, page }}>
          <Suspense fallback={<p>…</p>}>
            <Content tab={tab} page={page} />
          </Suspense>
        </ViewContext.Provider>
      )}
    </main>
  )
}
