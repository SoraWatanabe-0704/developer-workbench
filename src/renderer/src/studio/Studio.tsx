import { lazy, Suspense } from 'react'
import type { WorkspaceTab } from '@shared/types'
import { tr } from '../lib/dbText'
import { useStudio, title, studio, save } from './state'
import { Tools } from './Tools'
import { Clips, Projects } from './Library'
import { AI, Management, Local } from './Manage'
import { Http, Middleware } from './Http'
import { Operations } from './Operations'
const Nacos = lazy(() => import('./services/Nacos'))
const Resources = lazy(() => import('./services/Resources'))
const Nginx = lazy(() => import('./services/Nginx'))

export default function Studio({ tab }: { tab: WorkspaceTab }) {
  const page = tab.params.path || 'tools'
  const { library, current, env, ready } = useStudio()
  const name = library.projects.find((p) => p.id === current)?.name
  return (
    <main className="studio" data-page={page}>
      <header>
        <div>
          <small>{name || tr('个人工作区', 'Personal workspace')}</small>
          <h1>{title(page)}</h1>
        </div>
        <button onClick={() => studio('projects')}>{tr('项目', 'Projects')}</button>
        <button onClick={() => void save((l) => ({ mask: !l.mask }))} title="Toolbox">
          {library.mask ? '✓ ' : ''}
          {tr('工具默认脱敏', 'Mask results')}
        </button>
      </header>
      {!ready ? (
        <p>…</p>
      ) : page === 'projects' ? (
        <Projects />
      ) : page === 'clips' || page === 'notes' ? (
        <Clips tab={tab} />
      ) : page === 'ai' ? (
        <AI />
      ) : page === 'git' || page === 'docker' ? (
        <Local git={page === 'git'} />
      ) : ['schedule', 'tasks', 'backup', 'service'].includes(page) ? (
        <Management page={page} />
      ) : ['mock', 'proxy', 'scenarios', 'openapi'].includes(page) ? (
        <Http tabId={tab.id} page={page} />
      ) : ['nacos', 'resources', 'nginx'].includes(page) ? (
        <Suspense fallback={<p>…</p>}>
          {page === 'nacos' ? (
            <Nacos key={JSON.stringify([current, env])} focus={tab.params.title} />
          ) : page === 'resources' ? (
            <Resources key={JSON.stringify([current, env])} focus={tab.params.title} />
          ) : (
            <Nginx key={JSON.stringify([current, env])} focus={tab.params.title} />
          )}
        </Suspense>
      ) : ['rabbit', 'rocket'].includes(page) ? (
        <Middleware page={page} />
      ) : ['redis', 'es', 'logs', 'batch', 'monitor'].includes(page) ? (
        <Operations tab={tab} />
      ) : (
        <Tools tab={tab} />
      )}
    </main>
  )
}
