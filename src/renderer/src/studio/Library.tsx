import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useState, useEffect } from 'react'
import { type Project, type Clip, expand, mask } from '@shared/studio'
import type { ApiCollection, ApiVarEnvironment, PortForwardStatus, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api } from '../lib/utils'
import { useField, aiDraft, download, error, pretty, save, studio, switchScope, useStudio, useScope } from './state'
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
  const notes = tab.params.path === 'notes'
  const { library, drafts, current } = useStudio(),
    { p, connections } = useScope()
  const blank = (): Clip => ({ id: uuid(), name: '', project: current, kind: notes ? 'Markdown' : 'SQL', tags: '', body: '', versions: [] })
  const [clip, set] = useField<Clip>(
    tab.id,
    'clip',
    () =>
      library.clips.find((c) => c.id === tab.params.title) || {
        ...blank(),
        ...(tab.params.title === 'Kafka' ? { kind: 'Kafka', star: true } : {}),
        body: drafts[tab.id] || ''
      }
  )
  const [cols, setCols] = useState<ApiCollection[]>([])
  useEffect(() => {
    void api.api.listCollections().then(setCols).catch(error)
  }, [])
  const [q, query] = useState(''),
    [params, vars] = useState('{}'),
    [cid, target] = useState('')
  const list = library.clips
    .filter(
      (c) =>
        (c.kind === 'Markdown') === notes &&
        (!current || !c.project || c.project === current) &&
        (c.name + c.tags + c.body).toLowerCase().includes(q.toLowerCase())
    )
    .sort((a, b) => Number(!!b.star) - Number(!!a.star))
  const patch = (v: Partial<Clip>) => set({ ...clip, ...v })
  async function commit() {
    if (!clip.name.trim()) throw Error('请填写名称')
    const prev = library.clips.find((c) => c.id === clip.id)
    const v = prev && prev.body !== clip.body ? { ...clip, versions: [prev.body, ...prev.versions].slice(0, 8) } : clip
    await save((l) => ({ clips: [v, ...l.clips.filter((c) => c.id !== v.id)] }))
    set(v)
  }
  async function insert() {
    const text = expand(clip.body, { ...p?.variables, ...JSON.parse(params) })
    const type = ({ SQL: 'sql', Redis: 'redis-command', ES: 'es-dsl', Kafka: 'kafka' } as const)[clip.kind as 'SQL' | 'Redis' | 'ES' | 'Kafka']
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
        <button onClick={() => set(blank())}>＋</button>
        <button
          onClick={async () => {
            if (await useApp.getState().confirm({ title: '将当前列表以明文导出？', message: String(list.length) }))
              download('library.json', pretty(list))
          }}
        >
          {tr('导出', 'Export')}
        </button>
        <label>
          {tr('导入', 'Import')}{' '}
          <input
            type="file"
            accept=".json"
            className="max-w-48"
            onChange={async (e) => {
              try {
                const f = e.target.files?.[0]
                if (!f) return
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
        </label>
      </div>
      <div className="library-grid">
        <section>
          {list.map((c) => (
            <button key={c.id} className="block w-full truncate text-left" aria-pressed={c.id === clip.id} onClick={() => set(c)}>
              {c.star ? '★ ' : ''}
              {c.name}
              <small> · {c.tags || c.kind}</small>
            </button>
          ))}
        </section>
        <section>
          <div className="row">
            <input value={clip.name} placeholder="Title" onChange={(e) => patch({ name: e.target.value })} />
            {!notes && (
              <select
                value={clip.kind}
                onChange={(e) => {
                  target('')
                  patch({ kind: e.target.value })
                }}
              >
                {['SQL', 'Shell', 'Redis', 'ES', 'Kafka', 'HTTP', 'Code'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            )}
            <input placeholder="Tags" value={clip.tags} onChange={(e) => patch({ tags: e.target.value })} />
            <button onClick={() => patch({ star: !clip.star })}>{clip.star ? '★' : '☆'}</button>
          </div>
          <textarea
            spellCheck={false}
            placeholder="{{name}} · {{uuid}} · {{now}}"
            value={clip.body}
            onChange={(e) => patch({ body: e.target.value })}
          />
          <div className="row">
            <button className="action" onClick={() => void commit().catch(error)}>
              {tr('保存', 'Save')}
            </button>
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
            <AiAction size="xs" onClick={() => aiDraft(clip.body)}>{aiText('AI.ask')}</AiAction>
            <button onClick={() => studio('compare', clip.body)}>Diff</button>
            <button
              onClick={async () => {
                if (await useApp.getState().confirm({ title: '删除？', message: clip.name })) {
                  await save((l) => ({ clips: l.clips.filter((c) => c.id !== clip.id) }))
                  set(blank())
                }
              }}
            >
              {tr('删除', 'Delete')}
            </button>
          </div>
          <div className="row">
            <input title="Variables" value={params} onChange={(e) => vars(e.target.value)} />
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
            <button onClick={() => void insert().catch(error)}>
              {['Shell', 'Markdown', 'Code'].includes(clip.kind) ? tr('展开并复制', 'Expand & copy') : tr('插入新标签', 'Insert into tab')}
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
