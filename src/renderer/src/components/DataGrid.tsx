import { uiText } from '../lib/i18n'
import { KeyRound } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gridWindow } from '../lib/gridWindow'
import { cellText, cn } from '../lib/utils'

export interface DataGridProps {
  columns: string[]
  rows: Record<string, unknown>[]
  maxRows?: number
  dense?: boolean
  onCellDoubleClick?: (value: unknown, row: Record<string, unknown>, column: string) => void
  onRowClick?: (row: Record<string, unknown>, index: number) => void
  onCellClick?: (value: unknown, row: Record<string, unknown>, rowIndex: number, column: string, event: React.MouseEvent) => void
  selectedIndex?: number | null
  /** 多选行（行索引，0 开始） */
  selectedRowIndices?: number[]
  /** 当前选中的单元格 */
  selectedCell?: { rowIndex: number; column: string } | null
  pkColumns?: string[]
  className?: string
  footerNote?: React.ReactNode
}

export function DataGrid({ columns, rows, maxRows = 5000, dense, onCellDoubleClick, onRowClick, onCellClick, selectedIndex, selectedRowIndices = [], selectedCell, pkColumns = [], className, footerNote }: DataGridProps): React.JSX.Element {
  const shown = useMemo(() => (rows.length > maxRows ? rows.slice(0, maxRows) : rows), [rows, maxRows])
  const viewport = useRef<HTMLDivElement>(null)
  const rowHeight = dense ? 24 : 28
  const virtual = shown.length > 100
  const [view, setView] = useState({ scrollTop: 0, height: 400 })
  const { start, end } = gridWindow(shown.length, view.scrollTop, view.height, rowHeight)
  const selected = useMemo(() => new Set(selectedRowIndices), [selectedRowIndices])
  useLayoutEffect(() => {
    const element = viewport.current
    if (!element || !virtual) return
    const measure = (): void => setView({ scrollTop: element.scrollTop, height: element.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    element.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', measure)
    }
  }, [virtual, shown.length, columns.length])
  const widths = useMemo(() => !virtual ? [] : columns.map(c => {
    let width = c.length * 10 + 36
    for (const row of shown.slice(0, 32)) width = Math.max(width, cellText(row[c]).length * 9 + 26)
    return Math.min(420, Math.max(108, width))
  }), [virtual, columns, shown])
  const spacer = (count: number) => count > 0 && (
    <tr aria-hidden="true"><td colSpan={columns.length + 1} style={{ height: count * rowHeight, padding: 0, border: 0 }} /></tr>
  )
  if (columns.length === 0) {
    return <div className="flex h-full items-center justify-center p-4 text-[12.5px] text-muted-foreground">{uiText('DataGrid.NoColumns')}</div>
  }
  return (
    <div ref={viewport} className={cn('h-full min-h-0 overflow-auto [overflow-anchor:none]', className)}>
      <table className="data-grid w-max min-w-full selectable" aria-rowcount={shown.length + 1}
        style={virtual ? { tableLayout: 'fixed', width: widths.reduce((sum, w) => sum + w, 52) } : undefined}>
        {virtual && <colgroup><col style={{ width: 52 }} />{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>}
        <thead>
          <tr className="text-left text-[11.5px] font-semibold text-foreground/80">
            <th className="w-[46px] text-center text-muted-foreground">#</th>
            {columns.map((c) => (
              <th key={c} title={c} className={cn(pkColumns.includes(c) && 'text-primary')}>
                {pkColumns.includes(c) && <KeyRound size={12} aria-label={uiText('Common.PrimaryKey')} className="mr-1 inline-block" />}
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spacer(start)}
          {shown.slice(start, end).map((r, offset) => {
            const i = start + offset
            return (
            <tr
              key={i} aria-rowindex={i + 2} style={virtual ? { height: rowHeight } : undefined}
              className={cn('hover:bg-accent/50', (selectedIndex === i || selected.has(i)) && 'bg-accent')}
              onClick={() => onRowClick?.(r, i)}
            >
              <td className="text-right text-[11px] text-muted-foreground">{i + 1}</td>
              {columns.map((c) => {
                const v = r[c]
                const isNull = v === null || v === undefined
                const cellSelected = selectedCell?.rowIndex === i && selectedCell.column === c
                return (
                  <td
                    key={c}
                    title={isNull ? 'NULL' : cellText(v).slice(0, 500)}
                    className={cn(
                      'font-mono text-[12px]',
                      dense && '!py-[2px]',
                      onCellClick && 'cursor-cell',
                      isNull && 'italic text-muted-foreground/70',
                      typeof v === 'number' && 'text-right',
                      cellSelected && 'bg-primary/20 ring-1 ring-inset ring-primary/60'
                    )}
                    onClick={(e) => onCellClick?.(v, r, i, c, e)}
                    onDoubleClick={() => onCellDoubleClick?.(v, r, c)}
                  >
                    {isNull ? 'NULL' : cellText(v)}
                  </td>
                )
              })}
            </tr>
            )
          })}
          {spacer(shown.length - end)}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length + 1} className="!border-r-0 py-8 text-center text-[12.5px] text-muted-foreground">
                {uiText('DataGrid.NoRowsReturned')}</td>
            </tr>
          )}
        </tbody>
      </table>
      {(rows.length > maxRows || footerNote) && (
        <div className="sticky left-0 flex items-center gap-2 px-2 py-1.5 text-[11.5px] text-muted-foreground">
          {rows.length > maxRows && <span>{uiText('DataGrid.ShowingFirst')} {maxRows}  {uiText('DataGrid.RowsOf')} {rows.length}  {uiText('DataGrid.Rows')}</span>}
          {footerNote}
        </div>
      )}
    </div>
  )
}