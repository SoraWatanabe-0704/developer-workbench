import {relationsFrom} from '@shared/semantic/review'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { QueryResult, TableStructure } from '@shared/types'
import { editableSource, ident, literal, reference, sqlScope } from '@shared/sqlTools'
import { buildUpdates, compareRows, copyGrid, planNodes, type Edit } from '@shared/resultTools'
import { type Context, structure, tr } from '../lib/sqlInsight'
import { api, cellText, copyText, errMsg, cn } from '../lib/utils'
import { useApp } from '../store/appStore'
import type { SqlSelectionSnapshot } from '../store/contextStore'
import { DataGrid, type DataGridProps } from '../components/DataGrid'
import { Button, Checkbox, Input, Modal, Select } from '../components/ui'
import { useApiTree } from '../store/apiTreeStore'

function LinkTarget({ c, field, value, close }: { c: Context; field: string; value: string; close: () => void }) {
  const connections = useApp((s) => s.connections)
  const key = 'sql.link.' + JSON.stringify([c.connectionId, c.database, field])
  const [saved] = useState(() => JSON.parse(localStorage.getItem(key) || '{}'))
  const [id, setId] = useState<string>(saved.id || 'api')
  const [template, setTemplate] = useState<string>(saved.template || 'http://localhost/?id={value}')
  const [topic, setTopic] = useState<string>(saved.topic || '')
  const dest = connections.find((v) => v.id === id)
  const app = useApp.getState()
  const target = template.replaceAll('{value}', () => (id === 'api' ? encodeURIComponent(value) : value))
  const launch = async () => {
    try {
      localStorage.setItem(key, JSON.stringify({ id, template, topic }))
      const title = field + ' · ' + (dest?.name || 'API')
      if (id === 'api') {
        const folder = 'SQL · API'
        const collection = (await api.api.listCollections()).find((a) => a.name === folder) ?? (await api.api.createCollection({ name: folder }))
        const item = await api.api.createItem({
          collectionId: collection.id,
          type: 'request',
          name: title,
          data: { method: 'GET', url: target, auth: { type: 'none' } }
        })
        useApiTree.getState().bump()
        app.openTab({ type: 'api', title, params: { requestId: item.id, collectionId: collection.id } })
      } else if (dest) {
        const type = dest.kind === 'redis' ? 'redis-browser' : dest.kind === 'kafka' ? 'kafka' : 'es-dsl'
        app.openTab({
          type,
          title,
          params: {
            connectionId: id,
            dbLookup: target,
            index: topic,
            sql: type === 'es-dsl' ? JSON.stringify({ query: { query_string: { query: target } }, size: 20 }, null, 2) : undefined
          }
        })
      }
      close()
    } catch (e) {
      app.toast('error', errMsg(e))
    }
  }
  return (
    <Modal
      open
      onClose={close}
      title={field + ' · ' + tr('关联工具', 'Linked tools')}
      footer={
        <Button variant="primary" disabled={!target || (!dest && id !== 'api')} onClick={() => void launch()}>
          {tr('确认并打开', 'Confirm and open')}
        </Button>
      }
    >
      <div className="space-y-3 text-xs">
        <Select
          value={id}
          onChange={(e) => {
            setId(e.target.value)
            setTemplate(e.target.value === 'api' ? 'http://localhost/?id={value}' : '{value}')
            setTopic('')
          }}
        >
          <option value="api">API · GET</option>
          {connections
            .filter((v) => ['kafka', 'redis', 'elasticsearch'].includes(v.kind))
            .map((v) => (
              <option key={v.id} value={v.id}>
                {v.kind} · {v.name} · {app.envOf(v.environmentId)?.name}
              </option>
            ))}
        </Select>
        {['kafka', 'elasticsearch'].includes(dest?.kind || '') && (
          <Input placeholder={dest?.kind === 'kafka' ? 'Topic' : 'Index'} value={topic} onChange={(e) => setTopic(e.target.value)} />
        )}
        <Input value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="{value}" />
        <div className="break-all rounded bg-muted p-3 font-mono">{target}</div>
        <p>
          {tr(
            '本地保存此字段的关联模板。Redis 打开后扫描键，API 创建未发送的请求，Kafka 和 ES 只预填查询。',
            'Save this field mapping locally. Redis scans keys, API saves an unsent request, Kafka and ES prefill the query.'
          )}
        </p>
      </div>
    </Modal>
  )
}

const pending = new WeakMap<QueryResult, Edit[]>()
export function hasEdits(results: QueryResult[]) {
  return results.some((r) => pending.get(r)?.length)
}
function QueryPlan({ result }: { result: QueryResult }) {
  const rows = useMemo(() => {
    const xml = String(Object.values(result.rows[0] ?? {})[0] ?? '')
    if (!xml.includes('<ShowPlanXML')) return planNodes(result)
    const plan = new DOMParser().parseFromString(xml, 'application/xml')
    const ops = Array.from(plan.getElementsByTagNameNS('*', 'RelOp'))
    if (!ops.length) return planNodes(result)
    return ops.map((op) => {
      let level = 0
      for (let p = op.parentElement; p; p = p.parentElement) if (p.localName === 'RelOp') level++
      return { level, label: ['PhysicalOp', 'EstimateRows', 'EstimatedTotalSubtreeCost'].map((k) => k + ' ' + op.getAttribute(k)).join(' · ') }
    })
  }, [result])
  return (
    <div data-db-plan className="selectable space-y-1 p-2">
      {rows.map(({ level, label }, i) => (
        <div
          key={i}
          style={{ marginLeft: Math.min(14, level) * 18 }}
          className={cn(
            'rounded border-l-2 bg-muted p-2 font-mono',
            /seq scan|table scan|^scan |type all|table access full/i.test(label) ? 'border-amber-500 text-amber-600' : 'border-primary'
          )}
        >
          {label}
        </div>
      ))}
    </div>
  )
}
type Props = {
  c: Context
  result: QueryResult
  previous?: QueryResult
  selection: SqlSelectionSnapshot | null
  onClick: NonNullable<DataGridProps['onCellClick']>
  inTx: boolean
  clear: () => void
}
export function SqlResult({ c, result: r, selection, onClick, previous, inTx, clear }: Props) {
  const { columns: cols, rows } = r
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('')
  const [desc, setDesc] = useState(false)
  const [view, setView] = useState(r.kind === 'EXPLAIN' ? 'plan' : 'grid')
  const [key, setKey] = useState(cols[0])
  const [end, setEnd] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; i: number; col: string }>()
  const [popup, setPopup] = useState('')
  const [point, setPoint] = useState({ i: 0, col: cols[0] })
  const [edits, setEdits] = useState<Edit[]>(() => pending.get(r) || [])
  useEffect(() => {
    pending.set(r, edits)
  }, [edits, r])
  const [entry, setEntry] = useState<string | null>('')
  const [busy, setBusy] = useState(false)
  const [st, setSt] = useState<TableStructure>()
  const [links, setLinks] = useState<{ column: string; table: string; target: string }[]>([])
  const app = useApp.getState()
  const source = useMemo(() => editableSource(r.statement, c.dialect), [r, c.dialect])
  const table = source ? reference(source, c.dialect) : 'table_name'
  const visible = useMemo(() => {
    const list = rows.map((_, i) => i).filter((i) => !q || cols.some((k) => cellText(rows[i][k]).toLowerCase().includes(q.toLowerCase())))
    if (sort) list.sort((a, b) => cellText(rows[a][sort]).localeCompare(cellText(rows[b][sort]), undefined, { numeric: true }) * (desc ? -1 : 1))
    return list
  }, [q, sort, desc, rows, cols])
  const shown = useMemo(
    () =>
      visible.map((i) => {
        const changes = edits.filter((e) => e.index === i)
        return changes.length ? { ...rows[i], ...Object.fromEntries(changes.map((e) => [e.column, e.value])) } : rows[i]
      }),
    [visible, edits, rows]
  )
  const indices = selection?.rowIndices ?? []
  const pickedSet = useMemo(() => new Set(indices), [indices])
  const column = selection?.column || end || cols[0]
  const i = point.i,
    k = point.col
  const value = rows[i]?.[k]
  const range = useMemo(() => {
    const from = cols.indexOf(column),
      to = cols.indexOf(end)
    return from < 0 || to < 0 ? [column] : cols.slice(Math.min(from, to), Math.max(from, to) + 1)
  }, [column, end, cols])

  const picked = indices.includes(i) ? indices : [i]
  const stats = useMemo(() => {
    if (!indices.length) return ''
    const nums = indices.flatMap((i) => range.map((k) => rows[i]?.[k])).filter((v) => typeof v === 'number') as number[]
    const sum = nums.reduce((a, b) => a + b, 0)
    return (
      'COUNT ' +
      indices.length * range.length +
      (nums.length
        ? '   Σ ' +
          sum +
          '   AVG ' +
          Number((sum / nums.length).toPrecision(6)) +
          '   MIN ' +
          nums.reduce((a, b) => Math.min(a, b)) +
          '   MAX ' +
          nums.reduce((a, b) => Math.max(a, b))
        : '')
    )
  }, [indices, range, rows])
  const fail = (e: unknown) => app.toast('error', errMsg(e))
  const report = (s: string) =>
    void copyText(s).then((ok) => app.toast(ok ? 'success' : 'error', ok ? tr('已复制', 'Copied') : tr('复制失败', 'Copy failed')))
  const copy = (mode: string, ids = picked, fields = cols) =>
    report(
      copyGrid(
        mode,
        ids.map((j) => rows[j]),
        fields,
        c.dialect,
        table
      )
    )
  useEffect(() => {
    if (!source || r.kind !== 'SELECT') return
    let live = true
    void Promise.all([structure(c, source), api.db.semanticGet(c.connectionId, source.database || c.database)])
      .then(([st, semantic]) => {
        if (!live) return
        setSt(st)
        const fks = st.foreignKeys
          .filter((f) => f.columns.length === 1)
          .map((f) => ({ column: f.columns[0], table: f.refTable, target: f.refColumns[0] }))
        const logical = (source.schema?[]:relationsFrom(semantic,source.table))
          .filter(l=>l.leftColumns.length===1)
          .map((l) => ({ column: l.leftColumns[0], table: l.rightTable, target: l.rightColumns[0] }))
        setLinks([...fks, ...logical])
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [source])
  useEffect(() => {
    if (!menu) return
    const stop = () => setMenu(undefined)
    window.addEventListener('click', stop)
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', stop)
    return () => {
      window.removeEventListener('click', stop)
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', stop)
    }
  }, [menu])
  const canEdit = (col: string) =>
    !inTx &&
    r.kind === 'SELECT' &&
    source &&
    st &&
    st.columns.some((x) => x.primaryKey) &&
    st.columns.filter((x) => x.primaryKey).every((x) => cols.includes(x.name)) &&
    st.columns.some((x) => x.name === col && !x.primaryKey)
  const detail = (index: number, col: string) => {
    setPoint({ i: index, col })
    const change = edits.find((e) => e.index === index && e.column === col)
    setEntry(change ? change.value : rows[index][col] == null ? null : cellText(rows[index][col]))
    setPopup('detail')
  }
  const updates = useMemo(() => {
    try {
      return source && st && edits.length ? buildUpdates(source, st, r, edits, c.dialect) : undefined
    } catch (e) {
      return errMsg(e)
    }
  }, [source, st, edits, r])
  const submit = async () => {
    if (!updates || typeof updates === 'string') return
    setBusy(true)
    try {
      const res = await api.db.execute({ ...updates, connectionId: c.connectionId, database: c.database, expectOne: true, confirmed: true })
      const error = res.error || res.results?.find((row) => row.error)?.error?.message
      if (res.status !== 'ok' || error) throw Error(error || res.status)
      for (const e of edits) rows[e.index][e.column] = e.value
      setEdits([])
      setPopup('')
      clear()
      app.toast('success', tr('已提交。请重新查询以获取数据库转换后的值。', 'Committed. Rerun to load server-side values.'))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const options: [string, () => void][] = [
    [tr('查看完整值 / 编辑', 'Inspect / edit'), () => detail(i, k)],
    [tr('复制单元格', 'Copy cell'), () => report(cellText(value))],
    [tr('复制行', 'Copy rows'), () => copy('TSV')],
    [tr('复制整列', 'Copy column'), () => copy('TSV', visible, [k])],
    [tr('复制选区', 'Copy range'), () => copy('TSV', picked, indices.includes(i) ? range : [k])],
    ['IN (…) ', () => copy('IN', picked, [k])],
    ...['JSON', 'CSV', 'TSV', 'Markdown', ...(source ? ['INSERT'] : [])].map((mode) => [mode, () => copy(mode)] as [string, () => void]),
    [tr('发送到关联工具…', 'Linked tools…'), () => setPopup('links')]
  ]
  for (const rel of links.filter((l) => l.column === k && value != null)) {
    const dest = reference({ ...source, table: rel.table }, c.dialect)
    options.push([
      '↗ ' + dest + '.' + rel.target,
      () =>
        app.openTab({
          type: 'sql',
          title: rel.table,
          params: {
            connectionId: c.connectionId,
            database: c.database,
            sql: 'SELECT * FROM ' + dest + ' WHERE ' + ident(rel.target, c.dialect) + ' = ' + literal(value, c.dialect) + ';'
          }
        })
    ])
  }
  const diff = useMemo(() => {
    if (!previous || view !== 'diff' || r.kind === 'EXPLAIN') return []
    try {
      return compareRows(previous.rows, rows, key)
    } catch (e) {
      return errMsg(e)
    }
  }, [previous, rows, key, view])
  const currentRow = rows[selection?.rowIndex ?? visible[0]] ?? {}
  const labels: Record<string, string> = {
    grid: tr('表格', 'Grid'),
    row: tr('单行详情', 'Record'),
    json: 'JSON',
    text: tr('文本', 'Text'),
    chart: tr('图表', 'Chart'),
    diff: tr('对比上次', 'Compare last'),
    plan: tr('执行计划', 'Plan')
  }
  const chart = visible.slice(0, 100).map((i) => Number(rows[i][key]) || 0)
  return (
    <div
      className="flex h-full min-h-0 flex-col text-xs"
      onKeyDown={(ev) => {
        if (
          (ev.metaKey || ev.ctrlKey) &&
          ev.key === 'c' &&
          indices.length &&
          (ev.target as HTMLElement).closest('[data-font-scope=grid]') &&
          !window.getSelection()?.toString()
        ) {
          ev.preventDefault()
          copy('TSV', indices, range)
        }
      }}
    >
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-border bg-panel px-2 py-1">
        <select data-db-view className="field-sm" value={view} onChange={(e) => setView(e.target.value)}>
          {Object.entries(labels)
            .filter(([v]) =>
              v === 'plan' ? r.kind === 'EXPLAIN' : v !== 'diff' || (!!previous && (previous.kind === 'EXPLAIN') === (r.kind === 'EXPLAIN'))
            )
            .map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
        </select>
        {view === 'grid' && (
          <>
            <input
              className="field-sm w-36"
              value={q}
              placeholder={tr('筛选结果', 'Filter rows')}
              onChange={(e) => {
                setQ(e.target.value)
                clear()
              }}
            />
            <select
              className="field-sm max-w-36"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value)
                clear()
              }}
            >
              <option value="">{tr('排序', 'Sort')}</option>
              {cols.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {sort && (
              <Button
                size="xs"
                onClick={() => {
                  setDesc(!desc)
                  clear()
                }}
              >
                {desc ? '↓' : '↑'}
              </Button>
            )}
            {edits.length > 0 && (
              <Button data-db-review variant="primary" size="xs" onClick={() => setPopup('submit')}>
                {tr('待提交', 'Review')} · {edits.length}
              </Button>
            )}
            <span className="text-muted-foreground">
              {visible.length} / {rows.length}　{stats}
            </span>
          </>
        )}
        {(view === 'chart' || (view === 'diff' && r.kind !== 'EXPLAIN')) && (
          <select className="field-sm" value={key} onChange={(e) => setKey(e.target.value)}>
            {cols.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {view === 'grid' ? (
          <DataGrid
            columns={cols}
            rows={shown}
            dense
            selectedRowIndices={visible.flatMap((v, j) => (pickedSet.has(v) ? [j] : []))}
            highlight={(j, col) =>
              edits.some((e) => e.index === visible[j] && e.column === col)
                ? 'bg-amber-400/30'
                : pickedSet.has(visible[j]) && range.includes(col)
                  ? 'bg-primary/20'
                  : ''
            }
            onCellClick={(v, row, j, k, event) => {
              if (event.shiftKey && selection) {
                const anchor = visible.indexOf(selection.rowIndex)
                if (anchor >= 0) {
                  setEnd(k)
                  onClick(v, row, visible[j], k, event, visible.slice(Math.min(j, anchor), Math.max(j, anchor) + 1))
                  return
                }
              }
              setEnd(k)
              onClick(v, row, visible[j], k, event)
            }}
            onContext={(e, j, col) => {
              e.preventDefault()
              setPoint({ i: visible[j], col })
              setMenu({ x: e.clientX, y: e.clientY, i: visible[j], col })
            }}
            onCellDoubleClick={(_, row, col) => detail(visible[shown.indexOf(row)], col)}
          />
        ) : view === 'json' || view === 'text' ? (
          <pre className="selectable p-3">
            {view === 'json' ? JSON.stringify(shown, null, 2) : copyGrid('TSV', shown, cols, c.dialect, table)}
          </pre>
        ) : view === 'row' ? (
          <DataGrid columns={['Field', 'Value']} rows={cols.map((k) => ({ Field: k, Value: currentRow[k] }))} />
        ) : view === 'diff' && previous?.kind === 'EXPLAIN' && r.kind === 'EXPLAIN' ? (
          <div className="grid grid-cols-2 divide-x divide-border">
            <div>
              {tr('上次', 'Previous')}
              <QueryPlan result={previous} />
            </div>
            <div>
              {tr('当前', 'Current')}
              <QueryPlan result={r} />
            </div>
          </div>
        ) : view === 'diff' ? (
          typeof diff === 'string' ? (
            <p className="p-3">{diff}</p>
          ) : (
            <DataGrid columns={['key', 'change', 'before', 'after']} rows={diff} />
          )
        ) : view === 'plan' ? (
          <QueryPlan result={r} />
        ) : (
          <div className="space-y-2 p-3">
            {chart.map((n, j) => (
              <div className="flex items-center gap-2" key={j}>
                <span className="w-28 truncate">{cellText(rows[visible[j]][cols[0]])}</span>
                <span className="h-3 rounded bg-primary/70" style={{ width: (70 * Math.abs(n)) / Math.max(1, ...chart.map(Math.abs)) + '%' }} />
                {n}
              </div>
            ))}
          </div>
        )}
      </div>
      {menu &&
        createPortal(
          <div
            className="menu-pop fixed z-[200] max-h-[80vh] w-52 overflow-auto rounded-lg border border-border bg-card p-1 shadow-xl"
            style={{ left: Math.max(0, Math.min(menu.x, innerWidth - 220)), top: Math.max(0, Math.min(menu.y, innerHeight - 405)) }}
          >
            {options.map(([label, fn], n) => (
              <button key={n} className="block w-full truncate rounded px-3 py-1.5 text-left text-xs hover:bg-accent" onClick={fn}>
                {label}
              </button>
            ))}
          </div>,
          document.body
        )}
      {popup === 'links' && <LinkTarget field={table + '.' + k} value={cellText(value)} c={c} close={() => setPopup('')} />}
      {popup === 'detail' && (
        <Modal
          open
          title={k}
          onClose={() => setPopup('')}
          footer={
            <>
              <Button onClick={() => report(cellText(value))}>{tr('复制', 'Copy')}</Button>
              {canEdit(k) && (
                <Button
                  data-db-stage
                  variant="primary"
                  onClick={() => {
                    setEdits([...edits.filter((e) => e.index !== i || e.column !== k), { index: i, column: k, value: entry }])
                    setPopup('')
                  }}
                >
                  {tr('暂存修改', 'Stage')}
                </Button>
              )}
            </>
          }
        >
          <textarea
            data-db-cell-edit
            className="field h-48 w-full font-mono"
            readOnly={!canEdit(k)}
            value={entry ?? ''}
            disabled={entry === null}
            onChange={(e) => setEntry(e.target.value)}
          />
          {canEdit(k) && <Checkbox checked={entry === null} label="NULL" onChange={(v) => setEntry(v ? null : '')} />}
        </Modal>
      )}
      {popup === 'submit' && (
        <Modal
          open
          title={[app.envOf(app.connOf(c.connectionId)?.environmentId ?? null)?.name, app.connOf(c.connectionId)?.name, c.database, table]
            .filter(Boolean)
            .join(' / ')}
          onClose={() => {
            if (!busy) setPopup('')
          }}
          footer={
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  setEdits([])
                  setPopup('')
                }}
              >
                {tr('撤销全部', 'Discard all')}
              </Button>
              <Button
                data-db-commit
                disabled={typeof updates === 'string' || !updates}
                loading={busy}
                variant="danger"
                onClick={() => void submit()}
              >
                {tr('确认并提交', 'Confirm and commit')}
              </Button>
            </>
          }
        >
          {edits.map((e, n) => (
            <div key={n} className="flex items-center justify-between gap-2 py-1 text-xs">
              <span>
                #{e.index + 1} · {e.column}　{cellText(rows[e.index][e.column])} → {cellText(e.value)}
              </span>
              <Button
                disabled={busy}
                onClick={() => {
                  setEdits(edits.filter((a) => a !== e))
                  if (edits.length === 1) setPopup('')
                }}
              >
                {tr('撤销', 'Undo')}
              </Button>
            </div>
          ))}
          <pre className="selectable whitespace-pre-wrap rounded bg-muted p-3 text-xs">
            {typeof updates === 'string' ? updates : updates && updates.sql + '\n\n' + JSON.stringify(updates.bindings, null, 2)}
          </pre>
        </Modal>
      )}
    </div>
  )
}
