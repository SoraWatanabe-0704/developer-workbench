import { AiAction } from '../components/AiAction'
import { useEffect, useRef, useState, useLayoutEffect } from 'react'
import { useStore } from 'zustand'
import {
  AlignStartVertical,
  AlignStartHorizontal,
  Group,
  Ungroup,
  Columns3,
  Rows3,
  Undo2,
  Redo2,
  PanelLeft,
  GitFork,
  Maximize2,
  Minus,
  Plus,
  Map as MapIcon,
  Grid2X2,
  Magnet,
  Save,
  Upload,
  Download,
  Workflow,
  Shapes,
  Layers,
  History,
  FolderOpen,
  LayoutTemplate,
  Database,
  Braces,
  Sparkles,
  ArrowRight,
  Check,
  Trash2,
  Copy
} from 'lucide-react'
import { page, type Entry, type Item, type Page, type Wire } from '@shared/diagram'
import type { WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { useStudio, error } from '../studio/state'
import { api, errMsg, uid } from '../lib/utils'
import { tr as t } from '../lib/dbText'
import { Board } from './board'
import { acquire, type DocumentState } from './document'
import { arrange, fromMermaid, mermaidSample, toMermaid } from './generate'
import { createPage, measure, readER, resolve, type Signal } from './resources'
import { importFile } from './exchange'
import { exportDrawing, renderSource } from './visual'
import { Library, Shapes as Palette, Presets, Resources, History as Versions, Properties } from './Panels'
import { Assistant } from './Assistant'
import './diagram.css'

export default function Diagram({ tab }: { tab: WorkspaceTab }) {
  const [file, set] = useState<DocumentState>(),
    [failure, fail] = useState('')
  useEffect(() => {
    let active = true
    void acquire(tab)
      .then((f) => {
        if (active) set(f)
      })
      .catch((e) => fail(errMsg(e)))
    return () => {
      active = false
    }
  }, [tab.id])
  return file ? <Editor file={file} tab={tab} /> : <div className="p-6">{failure || '…'}</div>
}
function Editor({ file, tab }: { file: DocumentState; tab: WorkspaceTab }) {
  const { doc: p, error: failure, dirty } = useStore(file.state)
  const dark = useApp((s) => s.themeResolved === 'dark')
  const env = useStudio((s) => s.env)
  const [entries, setEntries] = useState<Entry[]>([])
  const [b, setBoard] = useState<Board>()
  const [zoom, scale] = useState(1),
    [panel, pick] = useState('shapes'),
    [mapVisible, mapToggle] = useState(false),
    [grid, gridToggle] = useState(true),
    [snap, snapToggle] = useState(true)
  const [selection, update] = useState<(Item | Wire)[]>([]),
    [focus, edit] = useState(0)
  const [svg, preview] = useState(''),
    [warning, warn] = useState(''),
    [assistant, show] = useState(false)
  const [watch, monitor] = useState(false),
    [signals, paint] = useState<Record<string, Signal>>({})
  const host = useRef<HTMLDivElement>(null),
    map = useRef<HTMLDivElement>(null),
    upload = useRef<HTMLInputElement>(null)
  const mermaid = p.mode === 'mermaid'
  const updateTitle = (name: string) => {
    file.patch({ title: name })
    useApp.getState().updateTab(tab.id, { title: name || 'Diagram' })
  }
  useEffect(() => file.attach(), [file])
  useEffect(() => {
    let alive = true
    const load = () =>
      void api.diagram
        .list()
        .then((rows) => {
          if (alive) setEntries(rows)
        })
        .catch(error)
    load()
    const off = api.diagram.changed(load)
    return () => {
      alive = false
      off()
    }
  }, [])
  useLayoutEffect(() => {
    if (mermaid || !host.current || !map.current) return
    let alive = true
    const selected = () => {
      if (alive) update(board.selected())
    }
    const change = () => {
      if (alive) {
        file.patch(board.snapshot())
        selected()
      }
    }
    const board = new Board(host.current, map.current, file.doc, change, selected, scale, () => edit((x) => x + 1))
    if (!grid) board.g.hideGrid()
    if (!snap) {
      board.g.disableSnapline()
      board.g.setGridSize(1)
    }
    setBoard(board)
    const frame = requestAnimationFrame(() => board.fit())
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      board.dispose()
      setBoard(undefined)
      update([])
    }
  }, [mermaid, file])
  useEffect(() => {
    if (!mermaid) return
    preview('')
    warn('')
    const signal = new AbortController()
    const tm = setTimeout(
      () =>
        void renderSource(p.source, dark, signal.signal)
          .then((s) => {
            if (!signal.signal.aborted) preview(s)
          })
          .catch((e) => {
            if (!signal.signal.aborted) warn(errMsg(e))
          }),
      350
    )
    return () => {
      clearTimeout(tm)
      signal.abort()
    }
  }, [mermaid, p.source, dark])
  const bindings = p.nodes.flatMap((n) => {
    const ref = resolve(n, env)
    return ref ? [{ id: n.id, ref }] : []
  })
  const connections = useApp((s) => s.connections)
  const signature = JSON.stringify(bindings)
  useEffect(() => {
    monitor(false)
  }, [signature, env, connections, mermaid])
  useEffect(() => {
    if (!b || !watch) return
    let active = true,
      timer: ReturnType<typeof setTimeout>
    const deadline = Date.now() + 300000
    const poll = async () => {
      if (!active) return
      if (Date.now() >= deadline) {
        monitor(false)
        return
      }
      const next: Record<string, Signal> = {}
      const cache = new Map<string, Signal>()
      for (const { id, ref } of bindings) {
        if (!active) return
        const c = connections.find((x) => x.id === ref.connectionId)
        if (!c) continue
        const key = JSON.stringify([c.id, ref.database])
        let signal = cache.get(key)
        if (!signal) {
          try {
            signal = await measure(c, ref.database)
          } catch {
            signal = { text: t('检测失败', 'Unavailable'), level: 'bad' }
          }
          cache.set(key, signal)
        }
        if (active) {
          b.status(id, signal)
          next[id] = signal
        }
      }
      if (active) {
        paint(next)
        timer = setTimeout(() => void poll(), 30000)
      }
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
      paint({})
      if (b.g.container?.isConnected) for (const { id } of bindings) b.status(id)
    }
  }, [watch, b])
  async function toggle() {
    if (watch) return monitor(false)
    const names = [
      ...new Set(bindings.map((x) => connections.find((c) => c.id === x.ref.connectionId)?.name).filter((s): s is string => !!s))
    ]
    if (!names.length) return useApp.getState().toast('info', t('请先关联当前环境的资源', 'Link resources for this environment first'))
    if (
      await useApp.getState().confirm({
        title: t('监控已关联的资源？', 'Monitor linked resources?'),
        message: t(
          '每 30 秒读取一次状态，最长 5 分钟。SSH 只检查本地连接状态。',
          'Read every 30 s for five minutes. SSH checks session state only.'
        ),
        details: names
      })
    )
      monitor(true)
  }
  const save = () => void file.save(true)
  const recover = async () => {
    const draft = file.doc
    await createPage({ ...draft, title: draft.title + ' · Copy' })
    if (draft === file.doc) {
      file.releaseCopy()
      useApp.getState().closeTab(tab.id)
    }
  }
  const apply = (doc: Partial<Page>) => {
    if (p.nodes.length || mermaid || p.revision || p.source) {
      void createPage(doc).catch(error)
      return
    }
    const patch = { mode: 'canvas' as const, ...doc }
    file.patch(patch)
    if (doc.title) updateTitle(doc.title)
    if (doc.nodes && doc.edges) b?.replace({ nodes: doc.nodes, edges: doc.edges })
    pick(doc.mode === 'mermaid' ? '' : 'shapes')
  }
  const restore = async (old: Page) => {
    if (!(await useApp.getState().confirm({ title: t('恢复历史版本？', 'Restore historical version?'), message: old.title }))) return
    await file.save(true)
    if (file.state.getState().error) return
    const current = file.doc
    file.patch(page({ ...old, revision: current.revision }))
    updateTitle(old.title)
    b?.replace(old)
    await file.save(true)
  }
  const arrangeAll = (vertical = false) => {
    if (b && p.nodes.length) {
      try {
        b.replace(arrange(b.snapshot(), vertical))
      } catch (e) {
        error(e)
      }
    }
  }
  const group = (yes: boolean) => b?.patch({ group: yes ? uid('g_') : undefined })
  function keyboard(e: React.KeyboardEvent<HTMLDivElement>) {
    if (assistant) return
    const mod = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase()
    if (mod && k === 's') {
      e.preventDefault()
      save()
      return
    }
    if (!b || (e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return
    const actions: Record<string, () => void> = {
      z: () => (e.shiftKey ? b.g.redo() : b.g.undo()),
      y: () => b.g.redo(),
      a: () => b.g.resetSelection(b.g.getCells()),
      c: () => b.copy(),
      v: () => b.paste(),
      d: () => {
        b.copy()
        b.paste()
      },
      g: () => group(!e.shiftKey),
      '0': () => b.fit()
    }
    const action = mod
      ? actions[k]
      : k === 'delete' || k === 'backspace'
        ? () => b.remove()
        : k === 'escape'
          ? () => b.g.cleanSelection()
          : null
    if (action) {
      e.preventDefault()
      e.stopPropagation()
      action()
    }
  }
  const panels = [
    ['files', FolderOpen, t('我的图表', 'Diagrams')],
    ['shapes', Shapes, t('图形与组件', 'Shapes')],
    ['templates', LayoutTemplate, t('模板', 'Templates')],
    ['resources', Database, t('项目资源', 'Resources')],
    ['layers', Layers, t('图层', 'Layers')],
    ['versions', History, t('历史版本', 'Versions')]
  ] as const
  const controls = [
    [Undo2, t('撤销', 'Undo'), () => b?.g.undo(), !b?.g.canUndo()],
    [Redo2, t('重做', 'Redo'), () => b?.g.redo(), !b?.g.canRedo()],
    [
      Copy,
      t('复制副本', 'Duplicate'),
      () => {
        b?.copy()
        b?.paste()
      },
      !selection.length
    ],
    [Trash2, t('删除', 'Delete'), () => b?.remove(), !selection.length],
    [Group, t('组合', 'Group'), () => group(true), selection.length < 2],
    [Ungroup, t('取消组合', 'Ungroup'), () => group(false), !selection.length],
    [AlignStartVertical, t('左对齐', 'Align left'), () => b?.align('x', false), selection.length < 2],
    [AlignStartHorizontal, t('顶部对齐', 'Align top'), () => b?.align('y', false), selection.length < 2],
    [Columns3, t('水平分布', 'Distribute horizontally'), () => b?.align('x', true), selection.length < 3],
    [Rows3, t('垂直分布', 'Distribute vertically'), () => b?.align('y', true), selection.length < 3],
    [GitFork, t('横向自动布局', 'Horizontal layout'), () => arrangeAll(), !p.nodes.length],
    [Workflow, t('纵向自动布局', 'Vertical layout'), () => arrangeAll(true), !p.nodes.length]
  ] as const
  const dock = panels.find((x) => x[0] === panel)
  const showSide = !!dock && (!mermaid || ['files', 'versions', 'templates'].includes(panel))
  const point = (e: React.DragEvent) => b?.g.clientToLocal(e.clientX, e.clientY)
  const drop = async (e: React.DragEvent) => {
    e.preventDefault()
    if (!b) return
    const pt = point(e),
      x = e.dataTransfer.getData('application/wb-diagram'),
      table = e.dataTransfer.getData('application/wb-table')
    if (table) {
      const { table: name, ...origin } = JSON.parse(table)
      const scene = await readER(origin, [name])
      b.add({ ...scene.nodes[0], id: uid('t_') }, pt)
    } else if (x) {
      const n = page({ id: 'drop', nodes: [JSON.parse(x)] }).nodes[0]
      b.add({ ...n, id: uid('n_') }, pt)
    }
  }
  return (
    <div
      className="dg"
      tabIndex={-1}
      onKeyDown={keyboard}
      data-diagram={p.id}
      onPointerDown={(e) => {
        if (!(e.target as HTMLElement).closest('input,textarea,select,button')) e.currentTarget.focus({ preventScroll: true })
      }}
    >
      <header>
        <button title={t('侧栏', 'Sidebar')} onClick={() => pick(showSide ? '' : 'files')}>
          <PanelLeft size={15} />
        </button>
        <input
          className="dg-name"
          value={p.title}
          onChange={(e) => updateTitle(e.target.value)}
          onBlur={() => {
            if (!p.title.trim()) updateTitle('Diagram')
          }}
          maxLength={100}
        />
        <button title={t('保存快照', 'Save snapshot')} data-dg-save onClick={save}>
          <Save size={15} />
        </button>
        <i />
        {mermaid ? (
          <button
            onClick={() => {
              try {
                void createPage({ ...fromMermaid(p.source), title: p.title + ' · Canvas' }).catch(error)
              } catch (e) {
                error(e)
              }
            }}
          >
            {t('简单流程图转画布', 'Edit simple flowchart')}
          </button>
        ) : (
          controls.map(([Icon, name, action, disabled]) => (
            <button key={name} title={name} onClick={action} disabled={disabled}>
              <Icon size={15} />
            </button>
          ))
        )}
        <span className="grow" />
        <button
          data-on={mermaid}
          data-dg-mermaid
          onClick={() => {
            if (mermaid) {
              pick('shapes')
              file.patch({ mode: 'canvas' })
              return
            }
            file.patch({ mode: 'mermaid', source: p.source || (p.nodes.length ? toMermaid(p) : mermaidSample) })
            pick('')
          }}
        >
          <Braces size={15} />
          {mermaid ? t('返回画布', 'Canvas') : 'Mermaid'}
        </button>
        <AiAction data-dg-ai onClick={() => show(true)}>
          {t('生成图表', 'Generate diagram')}
        </AiAction>
        <button title={t('导入为新图表', 'Import as new diagram')} data-dg-import onClick={() => upload.current?.click()}>
          <Upload size={15} />
        </button>
        <input
          hidden
          type="file"
          ref={upload}
          accept=".json,.drawio,.xml,.vsdx,.mmd,.mermaid"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void importFile(f).then(createPage).catch(error)
            e.target.value = ''
          }}
        />
        <label className="dg-export" title={t('导出', 'Export')}>
          <Download size={15} />
          {t('导出', 'Export')}
          <select
            aria-label="Export format"
            value=""
            onChange={(e) => {
              if (e.target.value) void exportDrawing(p, b, svg, e.target.value).catch(error)
            }}
          >
            <option disabled value="">
              {t('导出格式', 'Export')}
            </option>
            {['json', 'png', 'svg', 'pdf', ...(mermaid ? ['mmd'] : ['drawio', 'vsdx'])].map((k) => (
              <option key={k} value={k}>
                {k.toUpperCase()}
                {k === 'vsdx' ? ' · Beta' : ''}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="dg-body">
        <nav>
          {panels.map(([id, Icon, name]) => (
            <button
              key={id}
              data-dg-panel={id}
              title={name}
              data-on={panel === id}
              disabled={mermaid && !['versions', 'files', 'templates'].includes(id)}
              onClick={() => pick(panel === id ? '' : id)}
            >
              <Icon size={17} />
            </button>
          ))}
        </nav>
        {showSide && (
          <aside className="dg-side">
            <h3>{dock[2]}</h3>
            {panel === 'files' ? (
              <Library file={file} entries={entries} />
            ) : panel === 'templates' ? (
              <Presets apply={apply} />
            ) : panel === 'versions' ? (
              <Versions file={file} restore={(old) => void restore(old).catch(error)} />
            ) : (
              b &&
              (panel === 'resources' ? (
                <Resources b={b} file={file} apply={apply} monitor={watch} toggle={() => void toggle().catch(error)} />
              ) : panel === 'shapes' ? (
                <Palette b={b} file={file} entries={entries} />
              ) : (
                p.nodes
                  .slice()
                  .sort((a, b) => b.z - a.z)
                  .map((n) => (
                    <button
                      className="wide"
                      key={n.id}
                      data-layer={n.id}
                      data-on={selection.some((x) => x.id === n.id)}
                      onClick={() => {
                        b.g.resetSelection(n.id)
                        b.g.centerCell(b.g.getCellById(n.id))
                      }}
                    >
                      <Layers size={12} />
                      <span>{n.title}</span>
                    </button>
                  ))
              ))
            )}
          </aside>
        )}
        {mermaid ? (
          <div className="dg-code">
            <textarea spellCheck={false} aria-label="Mermaid" value={p.source} onChange={(e) => file.patch({ source: e.target.value })} />
            <div>
              {warning ? (
                <pre>{warning}</pre>
              ) : svg ? (
                <img alt="Mermaid" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)} />
              ) : (
                <span>…</span>
              )}
            </div>
          </div>
        ) : (
          <main onDragOver={(e) => e.preventDefault()} onDrop={(e) => void drop(e).catch(error)}>
            <div className="dg-host" ref={host} />
            <div className="dg-map" ref={map} style={{ visibility: mapVisible ? 'visible' : 'hidden' }} />
            {!p.nodes.length && (
              <div className="dg-intro">
                <div>
                  <Workflow size={27} />
                </div>
                <strong>{t('从一张空白画布开始', 'Start with a blank canvas')}</strong>
                <p>{t('从左侧拖入图形，拖动锚点连接节点', 'Drag in shapes and connect their ports')}</p>
                <div className="dg-row">
                  <button onClick={() => pick('templates')}>
                    {t('浏览模板', 'Templates')}
                    <ArrowRight size={13} />
                  </button>
                  <button onClick={() => show(true)}>
                    <Sparkles size={14} />
                    {t('从文本生成', 'Generate from text')}
                  </button>
                </div>
              </div>
            )}
            <div className="dg-float">
              <button title={t('缩小', 'Zoom out')} onClick={() => b?.g.zoom(-0.1, { minScale: 0.1 })}>
                <Minus size={14} />
              </button>
              <button onClick={() => b?.g.zoomTo(1)}>{Math.round(zoom * 100)}%</button>
              <button title={t('放大', 'Zoom in')} onClick={() => b?.g.zoom(0.1, { maxScale: 3 })}>
                <Plus size={14} />
              </button>
              <i />
              <button title={t('适应画布', 'Fit')} onClick={() => b?.fit()}>
                <Maximize2 size={14} />
              </button>
              <button
                data-on={grid}
                title={t('网格', 'Grid')}
                onClick={() => {
                  grid ? b?.g.hideGrid() : b?.g.showGrid()
                  gridToggle(!grid)
                }}
              >
                <Grid2X2 size={14} />
              </button>
              <button
                data-on={snap}
                title={t('吸附', 'Snap')}
                onClick={() => {
                  b?.g.toggleSnapline(!snap)
                  b?.g.setGridSize(snap ? 1 : 10)
                  snapToggle(!snap)
                }}
              >
                <Magnet size={14} />
              </button>
              <button data-on={mapVisible} title={t('小地图', 'Minimap')} onClick={() => mapToggle(!mapVisible)}>
                <MapIcon size={14} />
              </button>
            </div>
          </main>
        )}
        {b && !mermaid && <Properties b={b} selection={selection} signals={signals} focus={focus} />}
      </div>
      <footer data-dirty={dirty}>
        {failure ? (
          <button data-recover className="text-destructive" onClick={() => void recover().catch(error)}>
            {failure} · {t('另存副本', 'Save copy')}
          </button>
        ) : dirty ? (
          t('保存中…', 'Saving…')
        ) : p.revision ? (
          <>
            <Check size={12} />
            {t('已保存', 'Saved')} · v{p.revision}
          </>
        ) : (
          t('本地图表', 'Local diagram')
        )}
        <span className="grow">
          {mermaid
            ? t('源码独立保存，返回画布不覆盖原图', 'Source saved separately. Canvas preserved.')
            : t('拖动空白框选 · 空格/中键拖动平移 · 滚轮平移 · Ctrl/⌘ + 滚轮缩放', 'Drag blank to select · Space/middle-drag to pan · Scroll to pan · Ctrl/⌘ scroll to zoom')}
        </span>
        {watch && <button onClick={() => monitor(false)}>● {t('监控中', 'Monitoring')}</button>}
        {!mermaid && (
          <span>
            {p.nodes.length} {t('节点', 'nodes')} · {p.edges.length} {t('连线', 'links')}
          </span>
        )}
      </footer>
      {assistant && <Assistant p={p} apply={apply} close={() => show(false)} />}
    </div>
  )
}
