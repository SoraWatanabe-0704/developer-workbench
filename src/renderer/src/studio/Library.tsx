import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useState, useEffect, useRef } from 'react'
import { type Project, type Clip, expand, mask } from '@shared/studio'
import type { ApiCollection, ApiVarEnvironment, PortForwardStatus, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api } from '../lib/utils'
import { useField, useDraft, aiDraft, download, error, pretty, save, studio, switchScope, useStudio, useScope } from './state'
import { tr } from '../lib/dbText'
const uuid = () => crypto.randomUUID()
export function Projects() {
  const { current, library } = useStudio()
  const { connections, environments, settings } = useApp()
  const empty = (): Project => ({ id: uuid(), name: '', context: '', variables: {}, connections: [], collections: [] })
  const initial = library.projects.find((p) => p.id === current) || empty()
  const [p, set] = useState(initial),
    [vars, variables] = useState(pretty(initial.variables))
  const [collections, cols] = useState<ApiCollection[]>([]),
    [envs, env] = useState<ApiVarEnvironment[]>([]),
    [forwards, rules] = useState<PortForwardStatus[]>([])
  useEffect(() => {
    void api.api.listCollections().then(cols).catch(error)
    void api.api.listEnvironments().then(env).catch(error)
    void api.ssh.forwardList().then(rules).catch(error)
  }, [])
  function choose(v: Project) {
    set(v)
    variables(pretty(v.variables))
  }
  function pick(k: 'connections' | 'collections', list: { id: string; name: string }[]) {
    return (
      <div className="row">
        {list.map((i) => (
          <button
            key={i.id}
            aria-pressed={p[k].includes(i.id)}
            onClick={() => set({ ...p, [k]: p[k].includes(i.id) ? p[k].filter((id) => id !== i.id) : [...p[k], i.id] })}
          >
            {i.name}
          </button>
        ))}
      </div>
    )
  }
  const commit = async () => {
    if (!p.name.trim()) throw Error('请输入名称')
    const obj = JSON.parse(vars)
    if (!obj || Array.isArray(obj) || typeof obj !== 'object' || Object.values(obj).some((v) => typeof v !== 'string'))
      throw Error('变量应为字符串键值对')
    await save((l) => ({ projects: [{ ...p, variables: obj }, ...l.projects.filter((i) => i.id !== p.id)] }))
    await switchScope(p.id, p.env || '')
    useApp.getState().toast('success', '已保存')
  }
  return (
    <>
      <div className="row">
        <button onClick={() => choose(empty())}>＋ {tr('新建项目', 'New project')}</button>
        {library.projects.map((i) => (
          <button key={i.id} aria-pressed={i.id === p.id} onClick={() => choose(i)}>
            {i.name}
          </button>
        ))}
      </div>
      <div className="row">
        <input value={p.name} placeholder="Project" onChange={(e) => set({ ...p, name: e.target.value })} />
        <select value={p.env || ''} onChange={(e) => set({ ...p, env: e.target.value })}>
          <option value="">{tr('默认全部环境', 'All environments')}</option>
          {environments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <button onClick={() => set({ ...p, layout: { ...settings.layout } })}>
          {p.layout ? '✓ ' : ''}
          {tr('记住当前布局', 'Save layout')}
        </button>
        <button className="action" onClick={() => void commit().catch(error)}>
          {tr('保存并切换', 'Save & switch')}
        </button>
        <button
          onClick={async () => {
            if (await useApp.getState().confirm({ title: '删除项目？片段将移至公共库', message: p.name })) {
              await save((l) => ({
                projects: l.projects.filter((x) => x.id !== p.id),
                clips: l.clips.map((c) => (c.project === p.id ? { ...c, project: '' } : c))
              }))
              if (current === p.id) await switchScope('', '')
              choose(empty())
            }
          }}
        >
          {tr('删除', 'Delete')}
        </button>
      </div>
      <section>
        <b>{tr('连接 · 仅筛选新操作，已打开的标签保留原连接', 'Connections · open tabs keep their targets')}</b>
        {pick(
          'connections',
          connections.map((c) => ({ ...c, name: c.name + ' · ' + (environments.find((e) => e.id === c.environmentId)?.name || c.kind) }))
        )}
        <small>
          SSH →{' '}
          {forwards
            .filter((f) => p.connections.includes(f.connectionId))
            .map((f) => f.name)
            .join(' · ') || '—'}
        </small>
      </section>
      <section>
        <b>API</b>
        {pick('collections', collections)}
        <div className="row">
          {environments.map((e) => (
            <label key={e.id}>
              {e.name} →{' '}
              <select value={p.apiEnvs?.[e.id] || ''} onChange={(ev) => set({ ...p, apiEnvs: { ...p.apiEnvs, [e.id]: ev.target.value } })}>
                <option value="">—</option>
                {envs.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </section>
      <div className="pair">
        <label>
          {tr('项目变量 · JSON', 'Variables · JSON')}
          <textarea value={vars} onChange={(e) => variables(e.target.value)} />
        </label>
        <label>
          {tr('AI 草稿上下文', 'AI draft context')}
          <textarea value={p.context} onChange={(e) => set({ ...p, context: e.target.value })} />
        </label>
      </div>
    </>
  )
}
export function Clips({ tab }: { tab: WorkspaceTab }) {
  const fileInput = useRef<HTMLInputElement>(null)
  const draft = useDraft(tab)
  const { library, current } = useStudio(),
    { p, connections } = useScope()
  const blank = (note = false): Clip => ({
    id: uuid(),
    name: '',
    project: current,
    kind: note ? 'Markdown' : 'SQL',
    tags: '',
    body: '',
    versions: []
  })
  const [filter, setFilter] = useField('filter', tab.params.path === 'notes' ? 'notes' : 'all')
  const [clip, set] = useField<Clip>(
    'clip',
    () =>
      library.clips.find((c) => c.id === tab.params.title) || {
        ...blank(tab.params.path === 'notes'),
        ...(tab.params.title === 'Kafka' ? { kind: 'Kafka', star: true } : {}),
        body: draft?.text || ''
      }
  )
  const notes = clip.kind === 'Markdown'
  const insertable = ['SQL', 'Redis', 'ES', 'Kafka', 'HTTP'].includes(clip.kind)
  const [cols, setCols] = useState<ApiCollection[]>([])
  useEffect(() => {
    void api.api.listCollections().then(setCols).catch(error)
  }, [])
  const [q, query] = useField('query', ''),
    [params, vars] = useField('params', '{}'),
    [cid, target] = useField('connection', '')
  const list = library.clips
    .filter(
      (c) =>
        (filter === 'all' || (c.kind === 'Markdown') === (filter === 'notes')) &&
        (!current || !c.project || c.project === current) &&
        (c.name + c.tags + c.body).toLowerCase().includes(q.toLowerCase())
    )
    .sort((a, b) => Number(!!b.star) - Number(!!a.star))
  const saved = library.clips.find((c) => c.id === clip.id)
  const dirty = saved
    ? (['name', 'kind', 'tags', 'body', 'star'] as const).some((k) => saved[k] !== clip[k])
    : !!(clip.body || clip.name || clip.tags || clip.star)
  const patch = (v: Partial<Clip>) => set({ ...clip, ...v })
  async function edit(next: Clip, create = false) {
    if (clip.id === next.id) return
    if (
      dirty &&
      !(await useApp.getState().confirm({ title: tr('放弃未保存的更改？', 'Discard unsaved changes?'), message: clip.name || clip.kind }))
    )
      return
    if (create && filter !== 'all') setFilter(next.kind === 'Markdown' ? 'notes' : 'clips')
    set(next)
    vars('{}')
    target('')
  }
  async function commit() {
    if (!clip.name.trim()) throw Error('请填写名称')
    const prev = library.clips.find((c) => c.id === clip.id)
    const v = prev && prev.body !== clip.body ? { ...clip, versions: [prev.body, ...prev.versions].slice(0, 8) } : clip
    await save((l) => ({ clips: [v, ...l.clips.filter((c) => c.id !== v.id)] }))
    set(v)
    if (filter !== 'all') setFilter(notes ? 'notes' : 'clips')
    useApp.getState().toast('success', tr('已保存', 'Saved'))
  }
  async function insert() {
    const text = expand(clip.body, { ...p?.variables, ...(clip.body.includes('{{') ? JSON.parse(params) : {}) })
    const type = ({ SQL: 'sql', Redis: 'redis-command', ES: 'es-dsl', Kafka: 'kafka' } as const)[
      clip.kind as 'SQL' | 'Redis' | 'ES' | 'Kafka'
    ]
    if (clip.kind === 'HTTP') {
      const request = JSON.parse(text)
      if (!request?.url || !request?.method) throw Error('需要包含 method 和 url 的请求配置')
      useApp
        .getState()
        .openTab({ type: 'api', title: clip.name, params: { draftRequest: request, collectionId: cols.find((c) => c.id === cid)?.id } })
    } else if (type) useApp.getState().openTab({ type, title: clip.name || clip.kind, params: { connectionId: cid, sql: text } })
    else await navigator.clipboard.writeText(text)
  }
  return (
    <>
      <div className="row">
        <input placeholder={tr('搜索标题、正文或标签', 'Search title, body, tags')} value={q} onChange={(e) => query(e.target.value)} />
        <button onClick={() => void edit(blank(), true)}>＋ {tr('片段', 'Snippet')}</button>
        <button onClick={() => void edit(blank(true), true)}>＋ {tr('笔记', 'Note')}</button>
        <button
          onClick={async () => {
            if (await useApp.getState().confirm({ title: '将当前列表以明文导出？', message: String(list.length) }))
              download('library.json', pretty(list))
          }}
        >
          {tr('导出', 'Export')}
        </button>
        <button onClick={() => fileInput.current?.click()}>{tr('导入', 'Import')}</button>
        <input
          type="file"
          accept=".json"
          hidden
          ref={fileInput}
          onChange={async (e) => {
            try {
              const f = e.target.files?.[0]
              if (!f) return
              e.target.value = ''
              const data = JSON.parse(await f.text()) as Clip[]
              if (!Array.isArray(data) || !data.every((c) => c && [c.name, c.kind, c.body, c.tags].every((x) => typeof x === 'string')))
                throw Error('格式错误')
              await save((l) => ({
                clips: [...data.map((c) => ({ ...blank(), name: c.name, kind: c.kind, body: c.body, tags: c.tags })), ...l.clips]
              }))
            } catch (e) {
              error(e)
            }
          }}
        />
      </div>
      <div className="library-grid">
        <section>
          <div className="studio-modes">
            {Object.entries({ all: tr('全部', 'All'), clips: tr('片段', 'Snippets'), notes: tr('笔记', 'Notes') }).map(([key, label]) => (
              <button key={key} data-clip-filter={key} onClick={() => setFilter(key)} aria-pressed={filter === key}>
                {label}
              </button>
            ))}
          </div>
          {!list.length && <p>{tr('暂无匹配内容', 'No matching items')}</p>}
          {list.map((c) => (
            <button key={c.id} className="block w-full truncate text-left" aria-pressed={c.id === clip.id} onClick={() => void edit(c)}>
              {c.star ? '★ ' : ''}
              {c.name}
              <small> · {c.tags || c.kind}</small>
            </button>
          ))}
        </section>
        <section>
          <div className="row">
            <input value={clip.name} placeholder={tr('标题', 'Title')} onChange={(e) => patch({ name: e.target.value })} />
            {notes ? (
              <small>Markdown</small>
            ) : (
              <select
                value={clip.kind}
                onChange={(e) => {
                  target('')
                  patch({ kind: e.target.value })
                }}
              >
                {[...new Set(['SQL', 'Shell', 'Redis', 'ES', 'Kafka', 'HTTP', 'Code', clip.kind])].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            )}
            <input placeholder={tr('标签', 'Tags')} value={clip.tags} onChange={(e) => patch({ tags: e.target.value })} />
            <button title={tr('收藏', 'Favorite')} aria-pressed={!!clip.star} onClick={() => patch({ star: !clip.star })}>
              {clip.star ? '★' : '☆'}
            </button>
          </div>
          <textarea
            spellCheck={false}
            placeholder="{{name}} · {{uuid}} · {{now}}"
            value={clip.body}
            onChange={(e) => patch({ body: e.target.value })}
          />
          <div className="row">
            <button className="action" disabled={!dirty} onClick={() => void commit().catch(error)}>
              {tr('保存', 'Save')}
            </button>
            {!!clip.versions.length && (
              <select value="" onChange={(e) => patch({ body: clip.versions[+e.target.value] })}>
                <option disabled value="">
                  {tr('历史版本', 'History')}
                </option>
                {clip.versions.map((v, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {mask(v).slice(0, 34)}
                  </option>
                ))}
              </select>
            )}
            <AiAction size="xs" onClick={() => aiDraft(clip.body)}>
              {aiText('AI.ask')}
            </AiAction>
            <button onClick={() => studio('compare', clip.body)}>Diff</button>
            {saved && (
              <button
                onClick={async () => {
                  if (await useApp.getState().confirm({ title: '删除？', message: clip.name })) {
                    await save((l) => ({ clips: l.clips.filter((c) => c.id !== clip.id) }))
                    set(blank(notes))
                  }
                }}
              >
                {tr('删除', 'Delete')}
              </button>
            )}
            {clip.body.includes('{{') && <input title="Variables" value={params} onChange={(e) => vars(e.target.value)} />}
            {insertable && (
              <select value={cid} onChange={(e) => target(e.target.value)}>
                <option value="">—</option>
                {(clip.kind === 'HTTP'
                  ? cols.filter((c) => !p || p.collections.includes(c.id))
                  : connections.filter((c) =>
                      clip.kind === 'SQL'
                        ? ['sqlite', 'mysql', 'postgres', 'oracle', 'sqlserver'].includes(c.kind)
                        : c.kind === (clip.kind === 'ES' ? 'elasticsearch' : clip.kind.toLowerCase())
                    )
                ).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <button disabled={!clip.body} onClick={() => void insert().catch(error)}>
              {!insertable
                ? clip.body.includes('{{')
                  ? tr('展开并复制', 'Expand & copy')
                  : tr('复制', 'Copy')
                : tr('插入新标签', 'Insert into tab')}
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
