import { useState } from 'react'
import {
  Activity,
  Columns2,
  Rows2,
  Search,
  Maximize2,
  X,
  Braces,
  Folders,
  NotebookText,
  GitBranch,
  Cable,
  Database,
  MessagesSquare,
  Server,
  Boxes,
  Network,
  Route,
  Workflow,
  ListChecks,
  Settings,
  Shapes,
  ArrowUpRight,
  type LucideIcon
} from 'lucide-react'
import { useApp } from '../store/appStore'
import { error, groupTitle, studio, switchScope, title, useStudio } from './state'
import { rootOf, searchStudio, sections, destinations } from './navigation'
import { tr } from '../lib/dbText'
import './studio.css'

const icons: Record<string, LucideIcon> = {
  tools: Braces,
  projects: Folders,
  clips: NotebookText,
  git: GitBranch,
  mock: Cable,
  redis: Database,
  rabbit: MessagesSquare,
  logs: Server,
  docker: Boxes,
  nginx: Route,
  nacos: Network,
  resources: Workflow,
  tasks: ListChecks,
  diagram: Shapes
}
export function StudioRail() {
  const current = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId)?.params.path)
  const [q, set] = useState('')
  const results = q.trim() ? searchStudio(q, tr) : null
  function go(key: string) {
    studio(key, undefined, undefined, { resume: !results })
    set('')
  }
  const item = (key: string) => {
    const root = rootOf(key)
    const Icon = icons[root] || Settings
    const label =
      results && (key !== root || !groupTitle(key).toLowerCase().includes(q.trim().toLowerCase())) ? title(key) : groupTitle(key)
    return (
      <button
        data-studio-page={key}
        title={label}
        key={key}
        aria-current={results ? current === key : !!current && rootOf(current) === root}
        onClick={() => go(key)}
      >
        <Icon size={15} />
        <span>{label}</span>
        {(destinations[key] || key === 'diagram') && <ArrowUpRight size={13} />}
      </button>
    )
  }
  return (
    <aside className="studio-rail">
      <h2>{tr('开发中心', 'Developer center')}</h2>
      <div className="studio-search">
        <Search size={14} />
        <input
          value={q}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.stopPropagation()
              set('')
            }
            if (e.key === 'Enter' && results?.length === 1) go(results[0])
          }}
          placeholder={tr('查找工具', 'Find tools')}
        />
        {q && (
          <button aria-label={tr('清空搜索', 'Clear search')} onClick={() => set('')}>
            <X size={13} />
          </button>
        )}
      </div>
      <nav>
        {results ? (
          <section>{results.length ? results.map(item) : <p>{tr('没有匹配的工具', 'No matching tools')}</p>}</section>
        ) : (
          sections.map(({ label, ids }) => (
            <section key={label[1]}>
              <small>{tr(...label)}</small>
              {ids.map(item)}
            </section>
          ))
        )}
      </nav>
    </aside>
  )
}
export function ScopeBar() {
  const { library, current, env } = useStudio()
  const envs = useApp((s) => s.environments)
  return (
    <div className="flex items-center gap-1">
      <select
        className="max-w-28 bg-transparent"
        title={tr('项目', 'Project')}
        value={current}
        onChange={(e) => {
          const id = e.target.value
          if (id === '+') {
            studio('projects')
            return
          }
          void switchScope(id, library.projects.find((p) => p.id === id)?.env || '').catch(error)
        }}
      >
        <option value="">{tr('全部项目', 'All projects')}</option>
        {library.projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value="+">＋ {title('projects')}</option>
      </select>
      <select
        className="max-w-28 bg-transparent"
        title={tr('只影响新操作', 'New actions only')}
        value={env}
        onChange={(e) => void switchScope(current, e.target.value).catch(error)}
      >
        <option value="">{tr('全部环境', 'All environments')}</option>
        {envs.map((p) => (
          <option key={p.id} value={p.id}>
            {p.isProduction ? '⚠ ' : ''}
            {p.name}
          </option>
        ))}
      </select>
      <button title={title('tasks')} className="p-1 hover:text-primary" onClick={() => studio('tasks')}>
        <Activity size={14} />
      </button>
    </div>
  )
}
export function Split() {
  const tabs = useApp((s) => s.tabs),
    id = useApp((s) => s.activeTabId)
  const { split, vertical, max } = useStudio()
  return (
    <div className="flex items-center gap-1">
      <button title={tr('切换分屏方向', 'Change orientation')} onClick={() => useStudio.setState({ vertical: !vertical })}>
        {vertical ? <Rows2 size={14} /> : <Columns2 size={14} />}
      </button>
      <select
        aria-label="Split"
        className="max-w-28 bg-transparent text-xs"
        value={split}
        onChange={(e) => useStudio.setState({ split: e.target.value, max: false })}
      >
        <option value="">{tr('分屏', 'Split')}</option>
        {tabs.map((t) => (
          <option key={t.id} value={t.id} disabled={id === t.id}>
            {t.title}
          </option>
        ))}
      </select>
      {split && (
        <button title="Maximize" aria-pressed={max} onClick={() => useStudio.setState({ max: !max })}>
          <Maximize2 size={13} />
        </button>
      )}
    </div>
  )
}
