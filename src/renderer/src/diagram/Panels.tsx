import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import {
  Box,
  Circle,
  Database,
  Diamond,
  Cloud,
  Square,
  Server,
  Braces,
  StickyNote,
  Table,
  Text,
  User,
  Columns3,
  Globe,
  Layers,
  Container,
  Hexagon,
  File,
  Network,
  Workflow,
  Boxes,
  Trash2,
  Plus,
  ChevronRight,
  MemoryStick,
  UnfoldHorizontal,
  RectangleHorizontal
} from 'lucide-react'
import {
  describeChanges,
  page,
  symbols,
  type Entry,
  type Item,
  type Kind,
  type LineStyle,
  type Page,
  type Wire,
  type Version,
  type Binding
} from '@shared/diagram'
import { DB_KINDS, type ApiItem } from '@shared/types'
import { tr } from '../lib/dbText'
import { api, uid } from '../lib/utils'
import { useStudio, error, useScope } from '../studio/state'
import { useApp } from '../store/appStore'
import { launch, measure, readER, resolve, resource, createPage, type Signal } from './resources'
import { shape, refreshER, mermaidSample } from './generate'
import { templates } from './templates'
import { openDiagram } from './open'
import type { Board } from './board'
import type { DocumentState } from './document'
export const icons = {
  box: Square,
  start: RectangleHorizontal,
  decision: Diamond,
  circle: Circle,
  text: Text,
  note: StickyNote,
  database: Database,
  cloud: Cloud,
  service: Box,
  server: Server,
  person: User,
  table: Table,
  class: Braces,
  api: Globe,
  container: Container,
  lane: Columns3,
  queue: Layers,
  cache: MemoryStick,
  gateway: Hexagon,
  document: File
}
const names = [
  '矩形',
  '起止',
  '判断',
  '数据库',
  '文字',
  '便签',
  '角色',
  '云',
  '泳道',
  '服务',
  '实体表',
  '类',
  '服务器',
  '队列',
  '缓存',
  '接口',
  '容器',
  '网关',
  '圆形',
  '文档'
]
const stack: [string, Kind][] = [
  ['MySQL', 'database'],
  ['Redis', 'cache'],
  ['Kafka', 'queue'],
  ['Nginx', 'gateway'],
  ['Docker', 'container'],
  ['PostgreSQL', 'database'],
  ['Elastic', 'service'],
  ['RabbitMQ', 'queue'],
  ['RocketMQ', 'queue'],
  ['Kubernetes', 'cloud'],
  ['Spring Boot', 'service'],
  ['HTTP', 'api']
]
const t = tr
type Props = { b: Board; file: DocumentState; entries: Entry[] }
function Tile({ b, n }: { b: Board; n: Item }) {
  const Icon = icons[n.kind]
  return (
    <button
      data-shape={n.kind}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('application/wb-diagram', JSON.stringify(n))}
      onClick={() => b.add({ ...n, id: uid('n_') })}
      title={n.title}
    >
      <Icon size={17} />
      <span>{n.title}</span>
    </button>
  )
}
export function Shapes({ b, entries }: Props) {
  const [search, query] = useState('')
  const match = (s: string) => s.toLowerCase().includes(search.trim().toLowerCase())
  const [saved, set] = useState<Page[]>([])
  const shelf = entries.filter((e) => e.shelf)
  const key = shelf.map((e) => e.id).join(',')
  useEffect(() => {
    void Promise.all(shelf.map((e) => api.diagram.read(e.id)))
      .then((rows) => set(rows.filter((x) => !!x)))
      .catch(error)
  }, [key])
  return (
    <>
      <input className="wide" placeholder={t('查找图形和组件', 'Find shapes')} value={search} onChange={(e) => query(e.target.value)} />
      <h4>{t('基础图形', 'Shapes')}</h4>
      <div className="dg-tiles">
        {symbols.map((kind, i) => {
          const name = t(names[i], kind)
          return match(name + ' ' + kind) ? <Tile key={kind} b={b} n={shape(kind, 'new', name)} /> : null
        })}
        {match(t('连接线', 'Connector') + ' connector line') && (
          <button
            data-shape="connector"
            title={t(
              '点击后，在画布空白处按住拖动即可画一条不连接图形的线（Esc 取消）',
              'Click, then drag on blank canvas to draw a free connector (Esc to cancel)'
            )}
            onClick={() => b.startFreeLine()}
          >
            <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
              <line x1="2" y1="12" x2="16" y2="2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M11.5 1.5H16.5V6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t('连接线', 'Connector')}</span>
          </button>
        )}
      </div>
      <h4>{t('技术组件', 'Technology')}</h4>
      <div className="dg-tiles tech">
        {stack
          .filter(([name]) => match(name))
          .map(([name, k]) => (
            <Tile key={name} b={b} n={shape(k, 'new', name)} />
          ))}
      </div>
      {saved.length > 0 && <h4>{t('我的组件', 'My shapes')}</h4>}
      {saved.map(
        (s) =>
          s.nodes[0] && (
            <div className="dg-row" key={s.id}>
              <Tile b={b} n={s.nodes[0]} />
              <Delete entry={s} />
            </div>
          )
      )}
    </>
  )
}
function Delete({ entry }: { entry: Entry }) {
  return (
    <button
      title={t('删除', 'Delete')}
      onClick={async () => {
        const app = useApp.getState()
        if (
          !(await app.confirm({ title: t('删除并清除历史版本？', 'Delete including all versions?'), message: entry.title, tone: 'danger' }))
        )
          return
        try {
          await api.diagram.remove(entry.id, entry.revision)
          for (const x of app.tabs) if (x.type === 'diagram' && x.params.path === entry.id) app.closeTab(x.id)
        } catch (e) {
          error(e)
        }
      }}
    >
      <Trash2 size={13} />
    </button>
  )
}
export function Library({ entries, file }: Omit<Props, 'b'>) {
  const projects = useStudio((s) => s.library.projects)
  const p = useStore(file.state, (x) => x.doc)
  const [filter, set] = useState(p.project)
  const [q, query] = useState('')
  return (
    <>
      <button className="primary wide" onClick={() => openDiagram()}>
        <Plus size={14} />
        {t('新建图表', 'New diagram')}
      </button>
      <input className="wide" placeholder={t('搜索图表', 'Find a diagram')} value={q} onChange={(e) => query(e.target.value)} />
      <select className="wide" value={filter} onChange={(e) => set(e.target.value)}>
        <option value="">{t('全部项目', 'All projects')}</option>
        {projects.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      {entries
        .filter((x) => !x.shelf && (!filter || x.project === filter) && x.title.toLowerCase().includes(q.toLowerCase()))
        .map((e) => (
          <div className="dg-row" key={e.id}>
            <button
              className="grow"
              data-open-diagram={e.id}
              data-on={e.id === p.id}
              title={e.title}
              onClick={() => openDiagram(e.id, e.title, e.project)}
            >
              {e.mode === 'canvas' ? <Workflow size={14} /> : <Braces size={14} />}
              <span>{e.title}</span>
            </button>
            {e.id !== p.id && <Delete entry={e} />}
          </div>
        ))}
      <h4>{t('当前图表归属', 'Current project')}</h4>
      <select className="wide" value={p.project} onChange={(e) => file.patch({ project: e.target.value })}>
        <option value="">{t('未分类', 'Unassigned')}</option>
        {projects.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      <button className="wide" onClick={() => void createPage({ ...p, title: p.title + ' · Copy' }).catch(error)}>
        {t('另存副本', 'Save a copy')}
      </button>
    </>
  )
}
export function Presets({ apply }: { apply: (d: Partial<Page>) => void }) {
  return (
    <>
      <button
        className="dg-template"
        data-template="sequence"
        onClick={() => apply({ title: t('时序图', 'Sequence diagram'), mode: 'mermaid', source: mermaidSample })}
      >
        <Workflow size={19} />
        {t('时序图', 'Sequence')}
        <ChevronRight size={13} />
      </button>
      {templates().map((x, i) => {
        const Icon = [Boxes, Workflow, Network, UnfoldHorizontal, Braces, Columns3, Circle][i]
        return (
          <button
            key={x.name}
            className="dg-template"
            data-template={x.icon}
            onClick={() => apply({ ...x.make(), title: x.name, mode: 'canvas' })}
          >
            <Icon size={19} />
            {x.name}
            <ChevronRight size={13} />
          </button>
        )
      })}
    </>
  )
}
export function History({ file, restore }: { file: DocumentState; restore: (p: Page) => void }) {
  const p = useStore(file.state, (s) => s.doc)
  const [list, set] = useState<Version[]>([])
  const [old, choose] = useState<Page>()
  useEffect(() => {
    void api.diagram.history(p.id).then(set).catch(error)
  }, [p.revision])
  return (
    <>
      <p>{t('手动保存会创建快照，最多保留 30 个版本。', 'Save to checkpoint. Up to 30 versions.')}</p>
      <button className="primary" onClick={() => void file.save(true)}>
        {t('创建快照', 'Save snapshot')}
      </button>
      {old && (
        <>
          <h4>
            v{old.revision} → v{p.revision}
          </h4>
          <pre>{describeChanges(old, p).join('\n') || t('内容相同', 'Identical')}</pre>
          <button data-version-restore className="wide" onClick={() => restore(old)}>
            {t('恢复此版本', 'Restore version')}
          </button>
        </>
      )}
      {list.map((v) => (
        <button
          className="wide"
          data-on={v.revision === old?.revision}
          data-version={v.revision}
          key={v.revision}
          onClick={() =>
            void api.diagram
              .read(p.id, v.revision)
              .then((x) => choose(x || undefined))
              .catch(error)
          }
        >
          v{v.revision} · {new Date(v.updated).toLocaleString()}
        </button>
      ))}
    </>
  )
}
export function Resources({
  file,
  b,
  monitor,
  toggle,
  apply
}: {
  file: DocumentState
  b: Board
  monitor: boolean
  toggle: () => void
  apply: (p: Partial<Page>) => void
}) {
  const { connections, p: project } = useScope()
  const [requests, apiItems] = useState<Pick<ApiItem, 'name' | 'id'>[]>([])
  useEffect(() => {
    void api.api
      .listItems()
      .then((items) =>
        apiItems(
          items
            .filter((a) => a.type === 'request' && (!project || project.collections.includes(a.collectionId)))
            .map(({ name, id }) => ({ name, id }))
        )
      )
      .catch(error)
  }, [project])
  const p = useStore(file.state, (x) => x.doc)
  const [conn, set] = useState(p.origin?.connectionId || '')
  const [db, choose] = useState(p.origin?.database || '')
  const [schema, namespace] = useState(p.origin?.schema || '')
  const [tables, list] = useState<string[]>([])
  const [busy, wait] = useState(false)
  const origin: Binding = { connectionId: conn, database: db || undefined, schema: schema || undefined }
  const load = async (f: () => Promise<void>) => {
    wait(true)
    try {
      await f()
    } catch (e) {
      error(e)
    } finally {
      wait(false)
    }
  }
  async function refresh() {
    const updated = refreshER(p, await readER(p.origin!))
    const diff = describeChanges(p, { ...p, ...updated })
    if (!diff.length) return useApp.getState().toast('info', t('结构未变化', 'No changes'))
    if (await useApp.getState().confirm({ title: t('更新 ER 图', 'Update ER diagram'), details: diff.slice(0, 80) })) b.replace(updated)
  }
  return (
    <>
      <button className="wide" data-on={monitor} onClick={toggle}>
        {monitor ? t('停止监控', 'Stop monitoring') : t('开启资源监控', 'Monitor resources')}
      </button>
      {p.origin && (
        <button className="wide" disabled={busy} onClick={() => void load(refresh)}>
          {t('对比并刷新 ER 图', 'Review ER updates')}
        </button>
      )}
      <h4>{t('生成 ER 图', 'ER diagram')}</h4>
      <select
        className="wide"
        value={conn}
        onChange={(e) => {
          set(e.target.value)
          list([])
          choose('')
          namespace('')
        }}
      >
        <option value="">{t('选择数据库', 'Choose database')}</option>
        {connections
          .filter((c) => DB_KINDS.some((k) => k === c.kind))
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
      </select>
      <input
        className="wide"
        value={db}
        onChange={(e) => {
          choose(e.target.value)
          list([])
        }}
        placeholder="Database"
      />
      <input
        className="wide"
        value={schema}
        onChange={(e) => {
          namespace(e.target.value)
          list([])
        }}
        placeholder="Schema"
      />
      <div className="dg-row">
        <button
          disabled={!conn || busy}
          onClick={() => void load(async () => list((await api.db.listObjects(conn, db || undefined, schema || undefined)).tables))}
        >
          {t('加载表', 'Tables')}
        </button>
        <button
          disabled={!conn || busy}
          onClick={() =>
            void load(async () =>
              apply({ ...(await readER(origin)), origin, title: 'ER · ' + (schema || db || useApp.getState().connOf(conn)?.name) })
            )
          }
        >
          {busy ? '…' : t('生成全部', 'All tables')}
        </button>
      </div>
      {tables.length > 0 && (
        <div className="dg-tables">
          {tables.map((x) => (
            <button
              key={x}
              className="wide"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/wb-table', JSON.stringify({ ...origin, table: x }))}
              onClick={() => void load(async () => b.add({ ...(await readER(origin, [x])).nodes[0], id: uid('t_') }))}
            >
              <Table size={12} />
              <span>{x}</span>
            </button>
          ))}
        </div>
      )}
      <h4>{t('资源 · 点击或拖入', 'Resources · Click or drag')}</h4>
      {requests.map((req) => (
        <div key={req.id} className="dg-resource">
          <Tile b={b} n={{ ...shape('api', 'api', req.name), requestId: req.id }} />
        </div>
      ))}
      {connections.map((c) => (
        <div key={c.id} className="dg-resource">
          <Tile b={b} n={resource(c)} />
        </div>
      ))}
    </>
  )
}
function StyleButtons({
  attribute,
  value,
  onPick
}: {
  attribute: 'data-line-style' | 'data-border-style'
  value: LineStyle
  onPick: (style: LineStyle) => void
}): React.JSX.Element {
  return (
    <div className="dg-row">
      {(
        [
          ['solid', t('实线', 'Solid')],
          ['dashed', t('虚线', 'Dashed')],
          ['dotted', t('点线', 'Dotted')]
        ] as const
      ).map(([style, label]) => (
        <button key={style} {...{ [attribute]: style }} data-on={value === style} onClick={() => onPick(style)} className="grow">
          <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden="true">
            <line
              x1="1"
              y1="4"
              x2="21"
              y2="4"
              stroke="currentColor"
              strokeWidth={style === 'solid' ? 2 : 1.6}
              strokeDasharray={style === 'dashed' ? '5 3' : style === 'dotted' ? '0.5 3' : undefined}
              strokeLinecap={style === 'dotted' ? 'round' : 'butt'}
            />
          </svg>
          {label}
        </button>
      ))}
    </div>
  )
}

export function Properties({
  b,
  selection,
  signals,
  focus
}: {
  b: Board
  selection: (Item | Wire)[]
  signals: Record<string, Signal>
  focus: number
}) {
  const n = selection[0],
    { env, connections } = useScope()
  const envName = useApp((s) => s.envOf(env)?.name)
  const patch = (change: Partial<Item & Wire>) => b.patch(change)
  useEffect(() => {
    if (focus) document.querySelector<HTMLInputElement>('.dg-inspector [data-dg-title]')?.focus()
  }, [focus])
  if (!n) return null
  const link = 'kind' in n ? resolve(n, env) : undefined
  const conn = useApp.getState().connOf(link?.connectionId)
  return (
    <aside
      className="dg-inspector"
      onKeyDown={(e) => {
        if (e.key === 'Escape') b.g.cleanSelection()
      }}
    >
      <div className="dg-row">
        <strong className="grow">
          {t('属性', 'Properties')} · {selection.length}
        </strong>
        <button onClick={() => b.g.cleanSelection()}>×</button>
      </div>
      <input
        className="wide"
        data-dg-title
        placeholder={t('名称', 'Label')}
        value={n.title}
        onChange={(e) => patch({ title: e.target.value })}
      />
      {'kind' in n ? (
        <>
          <textarea
            rows={3}
            value={n.detail}
            placeholder={t('说明或字段', 'Description or fields')}
            onChange={(e) => patch({ detail: e.target.value })}
          />
          <div className="dg-row">
            {(['fill', 'stroke', 'ink'] as const).map((k, i) => (
              <label key={k} className={k === 'fill' && n.fillEnabled === false ? 'dg-muted' : undefined}>
                {t(['填充', '边框', '文字'][i], k)}
                <input type="color" value={n[k]} disabled={k === 'fill' && n.fillEnabled === false} onChange={(e) => patch({ [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <label className="dg-check">
            <input type="checkbox" checked={n.fillEnabled === false} onChange={(e) => patch({ fillEnabled: !e.target.checked })} />
            {t('无填充', 'No fill')}
          </label>
          <div>
            <div className="dg-line-label">{t('边框样式', 'Border style')}</div>
            <StyleButtons attribute="data-border-style" value={n.borderStyle ?? 'solid'} onPick={(style) => patch({ borderStyle: style })} />
          </div>
          <div className="dg-fields">
            {(['x', 'y', 'w', 'h', 'angle', 'radius', 'font', 'border', 'z'] as const).map((k, i) => (
              <label key={k}>
                {t(['X', 'Y', '宽度', '高度', '旋转', '圆角', '字号', '描边', '图层'][i], k)}
                <input
                  type="number"
                  key={n.id + '-' + k + Math.round(n[k] * 10)}
                  defaultValue={+n[k].toFixed(1)}
                  onBlur={(e) => {
                    if (e.target.value !== '' && +e.target.value !== +n[k].toFixed(1)) patch({ [k]: +e.target.value })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
              </label>
            ))}
          </div>
          <div className="dg-row">
            <button data-on={n.weight === 600} onClick={() => patch({ weight: n.weight === 600 ? 400 : 600 })}>
              <b>B</b>
            </button>
            <button onClick={() => patch({ z: Math.max(...b.snapshot().nodes.map((x) => x.z)) + 1 })}>{t('置顶', 'Front')}</button>
            <button onClick={() => patch({ z: Math.min(...b.snapshot().nodes.map((x) => x.z)) - 1 })}>{t('置底', 'Back')}</button>
          </div>
          <button
            className="wide"
            onClick={() =>
              void api.diagram
                .save(
                  page({
                    id: uid('symbol_'),
                    title: n.title,
                    shelf: true,
                    nodes: [{ ...n, group: undefined, requestId: undefined, link: undefined, bindings: undefined }]
                  })
                )
                .then(() => useApp.getState().toast('success', t('已添加到我的组件', 'Added to My shapes')))
                .catch(error)
            }
          >
            {t('保存为组件', 'Save as shape')}
          </button>
          {n.requestId && (
            <button
              className="wide"
              onClick={() =>
                useApp
                  .getState()
                  .openTab({ type: 'api', title: n.title, params: { requestId: n.requestId }, dedupeKey: 'api:' + n.requestId })
              }
            >
              {t('打开 API 请求', 'Open API request')}
            </button>
          )}
          <h4>
            {t('资源关联', 'Resource')} · {envName || t('默认', 'Default')}
          </h4>
          <select
            className="wide"
            value={link?.connectionId || ''}
            onChange={(e) => {
              const value = e.target.value ? { connectionId: e.target.value } : undefined
              if (!env) return patch({ link: value })
              const bindings = { ...n.bindings }
              if (value) bindings[env] = value
              else delete bindings[env]
              patch({ bindings })
            }}
          >
            <option value="">{t('未关联', 'No resource')}</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {link && conn && (
            <>
              <button className="wide primary" onClick={() => launch(link)}>
                {t('打开', 'Open')} · {conn.name}
              </button>
              {link.table && <button onClick={() => launch(link, 'table-data')}>{t('表数据', 'Rows')}</button>}
              {conn.kind === 'ssh' && (
                <div className="dg-row">
                  <button onClick={() => launch(link, 'sftp')}>SFTP</button>
                  <button onClick={() => launch(link, 'ssh-forwards')}>{t('端口转发', 'Forward')}</button>
                </div>
              )}
              {conn.kind === 'ssh' && (
                <button
                  className="wide"
                  onClick={() =>
                    void measure(conn, undefined, true)
                      .then((s) => useApp.getState().toast('info', s.text))
                      .catch(error)
                  }
                >
                  {t('读取 Linux 指标', 'Sample Linux metrics')}
                </button>
              )}
              {signals[n.id] && <p>{signals[n.id].text}</p>}
            </>
          )}
        </>
      ) : (
        <>
          <div>
            <div className="dg-line-label">{t('线条样式', 'Line style')}</div>
            <StyleButtons
              attribute="data-line-style"
              value={n.lineStyle ?? (n.dash ? 'dashed' : 'solid')}
              onPick={(style) => patch({ lineStyle: style, dash: style !== 'solid' })}
            />
          </div>
          <div className="dg-row">
            <label>
              {t('线条颜色', 'Line color')} <input type="color" value={n.color} onChange={(e) => patch({ color: e.target.value })} />
            </label>
            <label>
              {t('线宽', 'Width')} · {n.width.toFixed(1)}px
              <input type="range" min={0.5} max={6} step={0.5} value={n.width} onChange={(e) => patch({ width: Number(e.target.value) })} />
            </label>
          </div>
          <select className="wide" value={n.route} onChange={(e) => patch({ route: e.target.value as Wire['route'] })}>
            <option value="elbow">{t('折线', 'Elbow')}</option>
            <option value="curve">{t('曲线', 'Curve')}</option>
            <option value="straight">{t('直线', 'Straight')}</option>
          </select>
          <div className="dg-row">
            <button data-on={n.arrowStart} onClick={() => patch({ arrowStart: !n.arrowStart })}>
              {t('起点箭头', 'Start arrow')}
            </button>
            <button data-on={n.arrow} onClick={() => patch({ arrow: !n.arrow })}>
              {t('终点箭头', 'End arrow')}
            </button>
          </div>
        </>
      )}
      <button className="wide" onClick={() => b.remove()}>
        <Trash2 size={13} />
        {t('删除所选', 'Delete selected')}
      </button>
    </aside>
  )
}
