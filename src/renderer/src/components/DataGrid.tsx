import { useMemo } from 'react'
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
  if (columns.length === 0) {
    return <div className="flex h-full items-center justify-center p-4 text-[12.5px] text-muted-foreground">（无列）</div>
  }
  return (
    <div className={cn('h-full min-h-0 overflow-auto', className)}>
      <table className="data-grid w-max min-w-full selectable">
        <thead>
          <tr className="text-left text-[11.5px] font-semibold text-foreground/80">
            <th className="w-[46px] text-center text-muted-foreground">#</th>
            {columns.map((c) => (
              <th key={c} title={c} className={cn(pkColumns.includes(c) && 'text-primary')}>
                {pkColumns.includes(c) && <span className="mr-1 text-[10px]">🔑</span>}
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr
              key={i}
              className={cn('hover:bg-accent/50', (selectedIndex === i || selectedRowIndices.includes(i)) && 'bg-accent')}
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
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length + 1} className="!border-r-0 py-8 text-center text-[12.5px] text-muted-foreground">
                查询返回 0 行
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {(rows.length > maxRows || footerNote) && (
        <div className="sticky left-0 flex items-center gap-2 px-2 py-1.5 text-[11.5px] text-muted-foreground">
          {rows.length > maxRows && <span>仅渲染前 {maxRows} 行（共 {rows.length} 行）</span>}
          {footerNote}
        </div>
      )}
    </div>
  )
}