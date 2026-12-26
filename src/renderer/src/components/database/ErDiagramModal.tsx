import { tr as diagramText } from '../../lib/dbText'
import { uiText } from '../../lib/i18n'
import { loadObjects } from '../../lib/tableIndex'
import { useEffect, useMemo, useState } from 'react'
import { Columns3, RefreshCw, Table2 } from 'lucide-react'
import type { TableStructure } from '@shared/types'
import { api, cn, errMsg } from '../../lib/utils'
import { Button, Empty, Modal, Spinner } from '../ui'

// ------------------------------ ER 图 ------------------------------

interface ErNode {
  table: string
  x: number
  y: number
  w: number
  h: number
  columns: { name: string; type: string; pk: boolean; fk: boolean }[]
}

function layoutEr(structs: TableStructure[]): { nodes: ErNode[]; edges: { from: string; fromCol: string; to: string; toCol: string }[]; width: number; height: number } {
  const sorted = [...structs].sort((a, b) => b.foreignKeys.length - a.foreignKeys.length || a.table.localeCompare(b.table))
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(sorted.length))))
  const nodeW = 240
  const headerH = 28
  const rowH = 19
  const gapX = 70
  const gapY = 44
  const nodes: ErNode[] = []
  const pos = new Map<string, ErNode>()
  let maxY = 0
  sorted.forEach((st, i) => {
    const cx = i % cols
    const cy = Math.floor(i / cols)
    const shown = st.columns.slice(0, 14)
    const h = headerH + shown.length * rowH + (st.columns.length > 14 ? rowH : 0)
    const node: ErNode = {
      table: st.table,
      x: 20 + cx * (nodeW + gapX),
      y: 20 + cy * (headerH + 14 * rowH + gapY),
      w: nodeW,
      h,
      columns: shown.map((c) => ({
        name: c.name,
        type: c.dataType,
        pk: c.primaryKey,
        fk: st.foreignKeys.some((fk) => fk.columns.includes(c.name))
      }))
    }
    nodes.push(node)
    pos.set(st.table, node)
    maxY = Math.max(maxY, node.y + node.h)
  })
  const edges: { from: string; fromCol: string; to: string; toCol: string }[] = []
  for (const st of structs) {
    for (const fk of st.foreignKeys) {
      const target = pos.get(fk.refTable)
      if (!target) continue
      fk.columns.forEach((c, idx) => edges.push({ from: st.table, fromCol: c, to: fk.refTable, toCol: fk.refColumns[idx] ?? '' }))
    }
  }
  const maxX = nodes.reduce((m, n) => Math.max(m, n.x + n.w), 400)
  return { nodes, edges, width: maxX + 40, height: Math.max(maxY + 40, 200) }
}

export function ErDiagramModal({ open, connectionId, database, schema, onClose }: { open: boolean; connectionId: string; database?: string; schema?: string; onClose: () => void }): React.JSX.Element {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [structs, setStructs] = useState<TableStructure[]>([])
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!open || !connectionId) return
    let alive = true
    setLoading(true)
    setError('')
    setStructs([])
    void (async () => {
      try {
        const objs = await loadObjects(connectionId, database,schema,true)
        const tables = objs.tables.slice(0, 60)
        const out: TableStructure[] = []
        for (let i = 0; i < tables.length; i += 4) {
          const batch = await Promise.all(tables.slice(i, i + 4).map((t) => api.db.tableStructure(connectionId, database, t,schema).catch(() => null)))
          for (const st of batch) if (st && alive) out.push(st)
        }
        if (alive) {
          setStructs(out)
          if (objs.tables.length > 60) setError(uiText('DbDialogs.ShowingTheFirstOfTables', objs.tables.length))
        }
      } catch (e) {
        if (alive) setError(errMsg(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, connectionId, database, schema, refreshKey])

  const layout = useMemo(() => layoutEr(structs), [structs])

  return (
    <Modal open={open} onClose={onClose} title={uiText('DbDialogs.ErDiagram', database ? ` · ${database}` : '')} width={1100}
      footer={
        <>
          {error && <span className="mr-auto text-[11.5px] text-amber-600">{error}</span>}
          <Button size="sm" variant="primary" disabled={!structs.length} onClick={() => void import('../../diagram/resources').then(m => m.newER({connectionId,database,schema},structs)).then(onClose).catch(e=>setError(errMsg(e)))}>{diagramText('在绘图设计中编辑','Edit in Diagrams')}</Button>
          <Button variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={() => setRefreshKey((k) => k + 1)}>{uiText('Common.Refresh')}</Button>
          <Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>
        </>
      }
    >
      {loading ? (
        <div className="flex h-[300px] items-center justify-center gap-2 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('DbDialogs.LoadingTablesAndForeignKeys')}</div>
      ) : structs.length === 0 ? (
        <Empty icon={<Columns3 size={28} />} title={uiText('DbDialogs.NoTables')} />
      ) : (
        <div className="max-h-[560px] overflow-auto rounded-lg border border-border bg-panel/60">
          <div className="relative" style={{ width: layout.width, height: layout.height }}>
            <svg className="pointer-events-none absolute inset-0" width={layout.width} height={layout.height}>
              <defs>
                <marker id="er-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted-foreground)" />
                </marker>
              </defs>
              {layout.edges.map((e, i) => {
                const from = layout.nodes.find((n) => n.table === e.from)
                const to = layout.nodes.find((n) => n.table === e.to)
                if (!from || !to) return null
                const fi = from.columns.findIndex((c) => c.name === e.fromCol)
                const ti = to.columns.findIndex((c) => c.name === e.toCol)
                const x1 = from.x + (to.x > from.x ? from.w : 0)
                const y1 = from.y + 28 + (fi >= 0 ? fi * 19 + 9 : 12)
                const x2 = to.x + (to.x > from.x ? 0 : to.w)
                const y2 = to.y + 28 + (ti >= 0 ? ti * 19 + 9 : 12)
                const midX = (x1 + x2) / 2
                return (
                  <path key={i} d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`} fill="none" stroke="var(--muted-foreground)" strokeWidth={1.2} strokeDasharray="4 3" markerEnd="url(#er-arrow)" opacity={0.75} />
                )
              })}
            </svg>
            {layout.nodes.map((n) => (
              <div key={n.table} className="absolute overflow-hidden rounded-lg border border-border bg-card shadow-sm" style={{ left: n.x, top: n.y, width: n.w }}>
                <div className="flex h-[28px] items-center gap-1.5 border-b border-border bg-primary/10 px-2.5">
                  <Table2 size={12} className="text-primary" />
                  <span className="truncate font-mono text-[12px] font-semibold">{n.table}</span>
                </div>
                {n.columns.map((c) => (
                  <div key={c.name} className="flex h-[19px] items-center gap-1.5 px-2.5 text-[11px]">
                    <span className={cn('w-3 shrink-0 font-bold', c.pk ? 'text-amber-500' : c.fk ? 'text-purple-500' : 'text-transparent')}>{c.pk ? 'K' : c.fk ? 'F' : '·'}</span>
                    <span className="min-w-0 flex-1 truncate font-mono">{c.name}</span>
                    <span className="shrink-0 truncate font-mono text-[10px] text-muted-foreground">{c.type}</span>
                  </div>
                ))}
                {n.h > 28 + n.columns.length * 19 && <div className="px-2.5 text-[10px] text-muted-foreground">{uiText('DbDialogs.MoreColumnsHidden')}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
