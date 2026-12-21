import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BookOpen, CheckCircle2, Copy, Database, FileCode2, Play, Sparkles, Wand2 } from 'lucide-react'
import type { WorkspaceTab } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, copyText, errMsg, fmtDuration, fmtTime } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Select, Spinner } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'
import { SemanticLayerModal } from './SemanticLayerModal'

interface Text2SqlCache {
  connectionId: string
  database?: string
  question: string
  loading: boolean
  schema: { text: string; tableCount: number; dialect: string; semanticTableCount?: number; relationCount?: number } | null
  schemaLoading: boolean
  showSchema: boolean
  result: { ok: boolean; text?: string; sql?: string; explanation?: string; error?: string; durationMs?: number; model?: string } | null
  history: { q: string; sql: string; at: number }[]
}

const cache = new Map<string, Text2SqlCache>()

function getCache(tab: WorkspaceTab): Text2SqlCache {
  let c = cache.get(tab.id)
  if (!c) {
    c = {
      connectionId: tab.params.connectionId ?? '',
      database: tab.params.database,
      question: '',
      loading: false,
      schema: null,
      schemaLoading: false,
      showSchema: false,
      result: null,
      history: []
    }
    cache.set(tab.id, c)
  }
  return c
}

export function Text2Sql({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const updateTabParams = useApp((s) => s.updateTabParams)
  const openTab = useApp((s) => s.openTab)
  const toast = useApp((s) => s.toast)
  const state = getCache(tab)
  const [, setTick] = useState(0)
  const patch = useCallback((p: Partial<Text2SqlCache>) => { Object.assign(state, p); setTick((t) => t + 1) }, [state])

  const dbConns = connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const conn = connections.find((c) => c.id === state.connectionId)
  const [dbs, setDbs] = useState<string[]>([])
  const [semanticOpen, setSemanticOpen] = useState(false)

  const loadSchema = useCallback(async () => {
    if (!state.connectionId) return
    patch({ schemaLoading: true })
    try {
      const sc = await api.db.schemaContext(state.connectionId, state.database ?? tab.params.database)
      patch({ schema: sc })
    } catch (e) {
      toast('error', '读取 Schema 失败：' + errMsg(e))
      patch({ schema: null })
    } finally {
      patch({ schemaLoading: false })
    }
  }, [state.connectionId, state.database, tab.params.database, patch, toast])

  useEffect(() => {
    if (!state.connectionId) return
    if (conn?.kind !== 'sqlite') {
      api.db.listDatabases(state.connectionId).then(setDbs).catch(() => setDbs([]))
    } else setDbs([])
    void loadSchema()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.connectionId])

  const generate = async (): Promise<void> => {
    const q = state.question.trim()
    if (!q) return toast('warning', '请输入自然语言查询需求')
    if (!state.connectionId) return toast('warning', '请先选择数据库连接')
    patch({ loading: true, result: null })
    try {
      const res = await api.ai.skill({ skill: 'text2sql', messages: [], skillParams: { connectionId: state.connectionId, database: state.database ?? tab.params.database, question: q } })
      const sql = typeof res.data?.sql === 'string' ? res.data.sql : ''
      const explanation = typeof res.data?.explanation === 'string' ? res.data.explanation : ''
      patch({
        loading: false,
        result: res.ok ? { ok: true, sql, explanation, text: res.text, durationMs: res.durationMs, model: res.model } : { ok: false, error: res.error || '生成失败' }
      })
      if (res.ok && sql) patch({ history: [{ q, sql, at: Date.now() }, ...state.history].slice(0, 12) })
    } catch (e) {
      patch({ loading: false, result: { ok: false, error: errMsg(e) } })
    }
  }

  const openInEditor = (sql: string, autoRun = false): void => {
    // 所有 Text2SQL 「去执行」复用同一个 AI SQL 标签页；重复点击只替换内容，不再无限新开 tab
    openTab({
      type: 'sql',
      title: 'SQL · AI 生成',
      dedupeKey: 'sql:ai-generated',
      params: {
        connectionId: state.connectionId,
        database: state.database ?? tab.params.database,
        sql,
        aiGenerated: true,
        nonce: Date.now()
      }
    })
    if (autoRun) toast('info', '已在 AI SQL 标签页打开；请点击执行，AI 生成的 SQL 不论读写，执行前都会要求你确认')
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Wand2 size={15} className="text-primary" />
        <span className="text-[13px] font-semibold">自然语言 → SQL</span>
        <Badge color="purple">AI 生成 · 执行前需确认</Badge>
        <div className="ml-auto flex items-center gap-1.5">
          <Select className="h-7 w-[180px] text-[12px]" value={state.connectionId} onChange={(e) => { patch({ connectionId: e.target.value, database: undefined, schema: null }); updateTabParams(tab.id, { connectionId: e.target.value, database: undefined }); if (e.target.value) { const c = connections.find((x) => x.id === e.target.value); if (c) updateTabParams(tab.id, { connectionId: c.id }) } }}>
            <option value="">选择数据库连接…</option>
            {dbConns.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>
            ))}
          </Select>
          {conn && conn.kind !== 'sqlite' && (
            <Select className="h-7 w-[140px] text-[12px]" value={state.database ?? tab.params.database ?? ''} onChange={(e) => { patch({ database: e.target.value || undefined }); updateTabParams(tab.id, { database: e.target.value || undefined }) }}>
              <option value="">{conn.config.database || '默认数据库'}</option>
              {dbs.map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[900px] space-y-4 p-5">
          {/* Schema 状态 */}
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="flex items-center gap-2">
              <Database size={14} className="text-teal-600" />
              <span className="text-[12.5px] font-medium">Schema 感知</span>
              {state.schemaLoading ? (
                <span className="flex items-center gap-1 text-[12px] text-muted-foreground"><Spinner size={11} /> 读取表结构…</span>
              ) : state.schema ? (
                <span className="text-[12px] text-muted-foreground">
                  已读取 {state.schema.tableCount} 张表（{state.schema.dialect}）
                  {state.schema.semanticTableCount ? `，已启用语义层 ${state.schema.semanticTableCount} 张表` : ''}
                  {state.schema.relationCount ? ` · ${state.schema.relationCount} 条关系` : ''}
                  ，AI 生成时将作为只读上下文提供
                </span>
              ) : (
                <span className="text-[12px] text-muted-foreground">未选择连接</span>
              )}
              <div className="ml-auto flex items-center gap-1">
                {state.schema && (
                  <button className="text-[11.5px] text-primary hover:underline" onClick={() => patch({ showSchema: !state.showSchema })}>
                    {state.showSchema ? '收起 Schema' : '预览 Schema'}
                  </button>
                )}
                <Button variant="outline" size="xs" icon={<BookOpen size={11} />} disabled={!state.connectionId} onClick={() => setSemanticOpen(true)}>
                  语义层配置
                </Button>
                <IconButton size="sm" title="重新读取 Schema" disabled={!state.connectionId} onClick={() => void loadSchema()}>
                  <Sparkles size={13} />
                </IconButton>
              </div>
            </div>
            {state.showSchema && state.schema && (
              <pre className="selectable mt-2 max-h-[220px] overflow-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11.5px] leading-relaxed">{state.schema.text}</pre>
            )}
          </div>

          {/* 输入 */}
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="mb-1.5 text-[12.5px] font-medium">用自然语言描述你想查询的数据</div>
            <textarea
              className="field h-[92px] resize-none py-2 leading-relaxed"
              placeholder="例如：查询最近 7 天每天的新增订单数和订单总金额，按日期升序排列"
              value={state.question}
              onChange={(e) => patch({ question: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void generate()
                }
              }}
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11.5px] text-muted-foreground">Ctrl/⌘ + Enter 生成 · 仅发送 Schema 与你的问题给 AI</span>
              <Button variant="primary" size="md" icon={<Sparkles size={14} />} loading={state.loading} disabled={!state.question.trim() || !state.connectionId} onClick={() => void generate()}>
                生成 SQL
              </Button>
            </div>
          </div>

          {/* 结果 */}
          {state.loading && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-10 text-[13px] text-muted-foreground">
              <Spinner size={16} /> AI 正在根据 Schema 生成 SQL…
            </div>
          )}
          {state.result && !state.loading && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border bg-panel px-3 py-2">
                <div className="flex items-center gap-2 text-[12.5px] font-medium">
                  {state.result.ok ? <CheckCircle2 size={14} className="text-emerald-600" /> : <AlertTriangle size={14} className="text-destructive" />}
                  生成结果
                  {state.result.model && <Badge color="blue">{state.result.model}</Badge>}
                  {state.result.durationMs !== undefined && <span className="text-[11.5px] font-normal text-muted-foreground">{fmtDuration(state.result.durationMs)}</span>}
                </div>
                {state.result.ok && state.result.sql && (
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" icon={<Copy size={12} />} onClick={async () => { await copyText(state.result?.sql ?? ''); toast('success', '已复制 SQL') }}>
                      复制
                    </Button>
                    <Button size="xs" variant="outline" icon={<FileCode2 size={12} />} onClick={() => openInEditor(state.result?.sql ?? '')}>
                      在 SQL 编辑器中打开
                    </Button>
                    <Button size="xs" variant="primary" icon={<Play size={12} />} onClick={() => openInEditor(state.result?.sql ?? '', true)}>
                      去执行
                    </Button>
                  </div>
                )}
              </div>
              {state.result.ok ? (
                <div>
                  {state.result.sql ? (
                    <div className="bg-[#0f172a]">
                      <CodeEditor value={state.result.sql} language="sql" height={Math.min(320, Math.max(96, state.result.sql.split('\n').length * 20 + 28))} options={{ readOnly: true, lineNumbers: 'on', glyphMargin: false, folding: false }} />
                    </div>
                  ) : (
                    <pre className="selectable whitespace-pre-wrap p-3 font-mono text-[12px]">{state.result.text}</pre>
                  )}
                  {state.result.explanation && (
                    <div className="border-t border-border p-3 text-[12.5px] leading-relaxed">
                      <div className="mb-1 text-[11.5px] font-medium text-muted-foreground">说明</div>
                      {state.result.explanation}
                    </div>
                  )}
                  <div className="flex items-start gap-2 border-t border-border bg-amber-500/8 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">
                    <AlertTriangle size={13} className="mt-[2px] shrink-0" />
                    AI 生成的 SQL 仅基于上述 Schema 推断，可能不准确。请先检查表名与字段；执行时会走确认流程并记录操作日志。
                  </div>
                </div>
              ) : (
                <div className="p-3 text-[12.5px] text-destructive">{state.result.error}</div>
              )}
            </div>
          )}

          {/* 历史 */}
          {state.history.length > 0 && (
            <div>
              <div className="mb-1.5 text-[12.5px] font-semibold">本次会话记录</div>
              <div className="space-y-1.5">
                {state.history.map((h, i) => (
                  <button key={i} className="block w-full rounded-lg border border-border bg-card p-2.5 text-left hover:border-primary/40" onClick={() => openInEditor(h.sql)}>
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="min-w-0 flex-1 truncate font-medium">{h.q}</span>
                      <span className="shrink-0 text-[10.5px] text-muted-foreground">{fmtTime(h.at).slice(11, 19)}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 font-mono text-[11.5px] text-muted-foreground">{h.sql}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!state.result && !state.loading && state.history.length === 0 && (
            <Empty icon={<Wand2 size={28} />} title="把自然语言问题变成 SQL" desc="选择数据库连接后，输入查询需求即可生成 SQL；生成结果可在 SQL 编辑器中继续修改并确认执行。" />
          )}
        </div>
      </div>

      <SemanticLayerModal
        open={semanticOpen}
        connectionId={state.connectionId}
        database={state.database ?? tab.params.database}
        onClose={() => setSemanticOpen(false)}
        onSaved={() => void loadSchema()}
      />
    </div>
  )
}