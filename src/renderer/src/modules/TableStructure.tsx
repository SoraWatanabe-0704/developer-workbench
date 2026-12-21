import { useCallback, useEffect, useState } from 'react'
import { ArrowRightLeft, Braces, Columns3, Copy, Database, KeyRound, Link2, Pencil, RefreshCw, Table2, Upload } from 'lucide-react'
import type { TableStructure as TableStructureType, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, copyText, errMsg, fmtDuration } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Spinner, cn } from '../components/ui'
import { AlterTableModal, ErDiagramModal, ImportDataModal, TransferDataModal } from '../components/DbDialogs'

export function TableStructure({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const { connectionId = '', database, table = '' } = tab.params
  const openTab = useApp((s) => s.openTab)
  const toast = useApp((s) => s.toast)
  const [st, setSt] = useState<TableStructureType | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [took, setTook] = useState(0)
  const [alterOpen, setAlterOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [erOpen, setErOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)

  const load = useCallback(async () => {
    if (!connectionId || !table) return
    setLoading(true)
    setError(null)
    const start = performance.now()
    try {
      const res = await api.db.tableStructure(connectionId, database, table)
      setSt(res)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setTook(performance.now() - start)
      setLoading(false)
    }
  }, [connectionId, database, table])

  useEffect(() => {
    void load()
  }, [load])

  if (loading && !st) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Spinner /> 读取表结构…
      </div>
    )
  }
  if (error) {
    return (
      <div className="p-4">
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive break-all">{error}</div>
        <Button className="mt-3" variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={() => void load()}>重试</Button>
      </div>
    )
  }
  if (!st) return <Empty title="没有表结构信息" />

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Braces size={14} className="text-teal-600" />
        <span className="text-[13px] font-semibold">{database ? database + '.' : ''}{st.schema ? st.schema + '.' : ''}{st.table}</span>
        {st.comment && <span className="text-[11.5px] text-muted-foreground">· {st.comment}</span>}
        <Badge color="gray">{st.columns.length} 列</Badge>
        {st.indexes.length > 0 && <Badge color="blue">{st.indexes.length} 索引</Badge>}
        {st.foreignKeys.length > 0 && <Badge color="purple">{st.foreignKeys.length} 外键</Badge>}
        <span className="ml-auto text-[11.5px] text-muted-foreground">{fmtDuration(took)}</span>
        <IconButton size="sm" title="刷新" onClick={() => void load()}>
          <RefreshCw size={14} />
        </IconButton>
        <Button variant="outline" size="sm" icon={<Pencil size={13} />} onClick={() => setAlterOpen(true)} title="新增 / 修改 / 删除列与索引">
          编辑结构
        </Button>
        <Button variant="ghost" size="sm" icon={<Upload size={13} />} onClick={() => setImportOpen(true)} title="从 CSV / JSON / SQL 文件导入数据">
          导入数据
        </Button>
        <Button variant="ghost" size="sm" icon={<Columns3 size={13} />} onClick={() => setErOpen(true)} title="查看当前数据库的 ER 关系图">
          ER 图
        </Button>
        <Button variant="ghost" size="sm" icon={<ArrowRightLeft size={13} />} onClick={() => setTransferOpen(true)} title="把该表数据复制到另一个连接 / 数据库">
          传输
        </Button>
        <Button variant="ghost" size="sm" icon={<Table2 size={13} />} onClick={() => openTab({ type: 'table-data', title: table, params: { connectionId, database, schema: tab.params.schema, table }, dedupeKey: `table-data:${connectionId}:${database ?? ''}:${table}` })}>
          查看数据
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* 列 */}
        <section>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><Database size={13} /> 字段（{st.columns.length}）</div>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <table className="w-full text-[12.5px]">
              <thead className="bg-panel text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-medium">#</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">列名</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">类型</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">可空</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">默认值</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">键 / 附加</th>
                  <th className="px-2.5 py-1.5 text-left font-medium">注释</th>
                </tr>
              </thead>
              <tbody>
                {st.columns.map((c) => (
                  <tr key={c.name} className="border-t border-border hover:bg-muted/40">
                    <td className="px-2.5 py-1.5 text-muted-foreground">{c.ordinal}</td>
                    <td className="px-2.5 py-1.5 font-mono font-medium">
                      {c.primaryKey && <KeyRound size={11} className="mr-1 inline text-amber-500" />}
                      {c.name}
                    </td>
                    <td className="px-2.5 py-1.5 font-mono text-[12px] text-primary">{c.dataType}</td>
                    <td className="px-2.5 py-1.5">{c.nullable ? 'YES' : <span className="font-medium">NO</span>}</td>
                    <td className="max-w-[200px] truncate px-2.5 py-1.5 font-mono text-[12px] text-muted-foreground" title={c.defaultValue ?? ''}>{c.defaultValue ?? '—'}</td>
                    <td className="px-2.5 py-1.5">
                      <div className="flex flex-wrap gap-1">
                        {c.primaryKey && <Badge color="amber">PK</Badge>}
                        {c.autoIncrement && <Badge color="blue">AUTO_INCREMENT</Badge>}
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-muted-foreground">{c.comment || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 索引 */}
        <section>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><KeyRound size={13} /> 索引（{st.indexes.length}）</div>
          {st.indexes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">没有索引信息</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[12.5px]">
                <thead className="bg-panel text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">索引名</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">列</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">唯一</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">类型</th>
                  </tr>
                </thead>
                <tbody>
                  {st.indexes.map((idx) => (
                    <tr key={idx.name} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2.5 py-1.5 font-mono">{idx.name}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{idx.columns.join(', ')}</td>
                      <td className="px-2.5 py-1.5">{idx.unique ? <Badge color="green">UNIQUE</Badge> : <span className="text-muted-foreground">否</span>}{idx.primary && <Badge color="amber" className="ml-1">PRIMARY</Badge>}</td>
                      <td className="px-2.5 py-1.5 text-muted-foreground">{idx.type ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 外键 */}
        <section>
          <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><Link2 size={13} /> 外键（{st.foreignKeys.length}）</div>
          {st.foreignKeys.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">没有外键</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[12.5px]">
                <thead className="bg-panel text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">名称</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">列</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">引用表</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">引用列</th>
                    <th className="px-2.5 py-1.5 text-left font-medium">ON DELETE / UPDATE</th>
                  </tr>
                </thead>
                <tbody>
                  {st.foreignKeys.map((fk) => (
                    <tr key={fk.name} className="border-t border-border hover:bg-muted/40">
                      <td className="px-2.5 py-1.5 font-mono">{fk.name}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.columns.join(', ')}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.refTable}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[12px]">{fk.refColumns.join(', ')}</td>
                      <td className="px-2.5 py-1.5 text-muted-foreground">{fk.onDelete ?? '—'} / {fk.onUpdate ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* DDL */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12.5px] font-semibold">DDL（建表语句）</div>
            {st.ddl && (
              <button className="flex items-center gap-1 text-[11.5px] text-primary hover:underline" onClick={async () => { await copyText(st.ddl ?? ''); toast('success', '已复制 DDL') }}>
                <Copy size={12} /> 复制
              </button>
            )}
          </div>
          {st.ddl ? (
            <pre className={cn('selectable overflow-auto rounded-lg border border-border bg-[#0f172a] p-3 font-mono text-[12px] leading-relaxed text-slate-100')}>{st.ddl}</pre>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">该数据库类型无法获取 DDL 原文，可根据上方字段信息查看结构。</div>
          )}
        </section>
      </div>

      <AlterTableModal open={alterOpen} connectionId={connectionId} database={database} schema={tab.params.schema} table={table} structure={st} onClose={() => setAlterOpen(false)} onDone={() => void load()} />
      <ImportDataModal open={importOpen} connectionId={connectionId} database={database} schema={tab.params.schema} table={table} structure={st} onClose={() => setImportOpen(false)} onDone={() => void load()} />
      <ErDiagramModal open={erOpen} connectionId={connectionId} database={database} schema={tab.params.schema} onClose={() => setErOpen(false)} />
      <TransferDataModal open={transferOpen} source={{ connectionId, database, schema: tab.params.schema, table }} onClose={() => setTransferOpen(false)} />
    </div>
  )
}