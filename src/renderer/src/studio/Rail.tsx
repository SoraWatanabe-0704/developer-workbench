import { openDiagram } from '../diagram/open'
import { useMemo, useState } from 'react'
import { Activity, Columns2, Rows2, Search, Maximize2 } from 'lucide-react'
import { useApp } from '../store/appStore'
import { error, groups, studio, switchScope, title, useStudio } from './state'
import { tr } from '../lib/dbText'
import './studio.css'
export function StudioRail() {
  const current = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId)?.params.path)
  const [q, set] = useState('')
  return (
    <aside className="studio-rail">
      <h2>{tr('开发中心', 'Developer center')}</h2>
      <label className="flex items-center gap-1 rounded-md border bg-background px-2">
        <Search size={14} />
        <input
          value={q}
          onChange={(e) => set(e.target.value)}
          placeholder={tr('查找工具', 'Find tools')}
          className="h-8 w-full bg-transparent outline-none"
        />
      </label>
      {('绘图设计 diagrams visio draw.io'.includes(q.toLowerCase()))&&<section><button data-diagram-launch onClick={()=>openDiagram()}>{tr('绘图设计','Diagrams')}</button></section>}
      {groups.map(([cn, en, ...ids]) => (
        <section key={en}>
          <small>{tr(cn, en)}</small>
          {ids
            .filter((k) => (title(k) + k).toLowerCase().includes(q.toLowerCase()))
            .map((k) => (
              <button data-studio-page={k} key={k} aria-current={current === k} onClick={() => studio(k)}>
                {title(k)}
              </button>
            ))}
        </section>
      ))}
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
