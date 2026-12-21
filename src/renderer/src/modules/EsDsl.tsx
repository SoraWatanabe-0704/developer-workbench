import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { AlertTriangle, Bot, Braces, Clock, FileJson, Play, RefreshCw, RotateCcw, Search, Sparkles, Star, Trash2 } from 'lucide-react'
import type { EsIndexInfo, EsSearchResult, QueryFavorite, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtTime } from '../lib/utils'
import { Badge, Button, IconButton, Input, Modal, Select, Spinner } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'
import { SimpleMarkdown } from '../components/AiPanel'
import { useWorkspaceContext } from '../store/contextStore'
import { askAiAboutTabContext } from '../lib/aiActions'

const TEMPLATES: { label: string; dsl: (index: string) => string }[] = [
  { label: 'match_all（前 N 条）', dsl: () => JSON.stringify({ query: { match_all: {} } }, null, 2) },
  { label: 'terms 聚合（按字段分组 Top 10）', dsl: () => JSON.stringify({ size: 0, aggs: { by_field: { terms: { field: 'field.keyword', size: 10 } } } }, null, 2) },
  { label: 'range 范围查询', dsl: () => JSON.stringify({ query: { range: { '@timestamp': { gte: 'now-1d', lte: 'now' } } }, size: 20 }, null, 2) },
  { label: 'bool 组合查询', dsl: () => JSON.stringify({ query: { bool: { must: [{ match: { message: 'error' } }], filter: [{ term: { level: 'ERROR' } }], must_not: [{ term: { debug: true } }] } }, size: 20 }, null, 2) },
  { label: '高亮查询', dsl: () => JSON.stringify({ query: { match: { message: 'error' } }, highlight: { fields: { message: {} } }, size: 20 }, null, 2) },
  { label: '排序 + 分页', dsl: () => JSON.stringify({ query: { match_all: {} }, sort: [{ '@timestamp': { order: 'desc' } }], size: 20 }, null, 2) }
]

interface EsHistoryItem {
  id: string
  connectionId: string | null
  indexName: string | null
  dsl: string
  createdAt: number
}

export function EsDsl({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connectionId = tab.params.connectionId ?? ''
  const connections = useApp((s) => s.connections)
  const conn = connections.find((c) => c.id === connectionId)

  const [index, setIndex] = useState(tab.params.index ?? '')
  const [indices, setIndices] = useState<EsIndexInfo[]>([])
  const [dsl, setDsl] = useState(tab.params.sql || JSON.stringify({ query: { match_all: {} }, size: 20 }, null, 2))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<EsSearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [durationMs, setDurationMs] = useState<number | null>(null)
  const [rightTab, setRightTab] = useState<'hits' | 'aggs' | 'raw'>('hits')
  const [history, setHistory] = useState<EsHistoryItem[]>([])
  const [fields, setFields] = useState<{ name: string; type: string }[]>([])
  const [fieldsQuery, setFieldsQuery] = useState('')
  const [favorites, setFavorites] = useState<QueryFavorite[]>([])
  const [favModal, setFavModal] = useState<{ id?: string; name: string; content: string } | null>(null)
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null)
  const fieldsRef = useRef<{ name: string; type: string }[]>([])
  fieldsRef.current = fields
  const [aiOpen, setAiOpen] = useState(false)
  const [aiState, setAiState] = useState({
    question: '',
    scriptType: 'query',
    loading: false,
    fixing: false,
    dsl: '',
    script: '',
    explanation: '',
    aiError: ''
  })
  const patchAi = (p: Partial<typeof aiState>): void => setAiState((st) => ({ ...st, ...p }))

  const dslRef = useRef(dsl)
  dslRef.current = dsl
  const pageRef = useRef(page)
  pageRef.current = page
  const sizeRef = useRef(pageSize)
  sizeRef.current = pageSize
  const indexRef = useRef(index)
  indexRef.current = index

  // 发布 ES DSL 控制台快照：DSL + 结果/报错 + 分页，供 AI 上下文授权与刷新
  useEffect(() => {
    if (!connectionId) return
    useWorkspaceContext.getState().publish({
      kind: 'es-dsl',
      tabId: tab.id,
      connectionId,
      connectionName: conn?.name,
      index,
      dsl,
      page,
      pageSize,
      result,
      error,
      durationMs
    })
  }, [tab.id, connectionId, conn?.name, index, dsl, page, pageSize, result, error, durationMs])

  const loadHistory = useCallback(async (): Promise<void> => {
    try {
      setHistory(await api.db.esHistory(connectionId || null))
    } catch {
      /* ignore */
    }
  }, [connectionId])

  const loadFavorites = useCallback(async (): Promise<void> => {
    try {
      setFavorites(await api.favorites.list('es', connectionId || null))
    } catch {
      /* ignore */
    }
  }, [connectionId])

  useEffect(() => {
    void api.es
      .listIndices(connectionId)
      .then(setIndices)
      .catch(() => setIndices([]))
    void loadHistory()
    void loadFavorites()
  }, [connectionId, loadHistory, loadFavorites])

  useEffect(() => {
    if (!connectionId || !index.trim() || index.includes('*')) {
      setFields([])
      return
    }
    let alive = true
    void api.es
      .getFields(connectionId, index.trim())
      .then((list) => alive && setFields(list))
      .catch(() => alive && setFields([]))
    return () => {
      alive = false
    }
  }, [connectionId, index])

  const filteredFields = useMemo(() => {
    const kw = fieldsQuery.trim().toLowerCase()
    return (kw ? fields.filter((f) => f.name.toLowerCase().includes(kw) || f.type.toLowerCase().includes(kw)) : fields).slice(0, 40)
  }, [fields, fieldsQuery])

  const insertField = (name: string): void => {
    const ed = editorRef.current
    if (!ed) {
      void navigator.clipboard?.writeText(`"${name}"`)
      return
    }
    const sel = ed.getSelection()
    if (!sel) return
    ed.executeEdits('es-insert-field', [{ range: sel, text: `"${name}"`, forceMoveMarkers: true }])
    ed.focus()
  }

  const run = useCallback(
    async (p?: number): Promise<void> => {
      if (!connectionId) return
      let parsed: unknown
      try {
        parsed = JSON.parse(dslRef.current)
      } catch (e) {
        setError('DSL JSON 解析失败：' + errMsg(e))
        return
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setError('DSL 必须是一个 JSON 对象，例如 { "query": { "match_all": {} } }')
        return
      }
      const targetPage = p ?? pageRef.current
      setPage(targetPage)
      setRunning(true)
      setError(null)
      const started = performance.now()
      try {
        const res = await api.es.executeDsl({ connectionId, index: indexRef.current.trim() || undefined, dsl: dslRef.current, page: targetPage, pageSize: sizeRef.current })
        setResult(res)
        setDurationMs(Math.round(performance.now() - started))
        if (res.aggregations && Object.keys(res.aggregations).length > 0) setRightTab('aggs')
        else if (res.hits.length > 0) setRightTab('hits')
        void loadHistory()
      } catch (e) {
        setError(errMsg(e))
        setDurationMs(Math.round(performance.now() - started))
      } finally {
        setRunning(false)
      }
    },
    [connectionId, loadHistory]
  )

  const runRef = useRef(run)
  runRef.current = run

  const totalPages = result ? Math.max(1, Math.ceil((result.total ?? 0) / pageSize)) : 1

  const generateEs = async (): Promise<void> => {
    const q = aiState.question.trim()
    if (!q) {
      patchAi({ aiError: '请先描述要查询或计算的需求' })
      return
    }
    patchAi({ loading: true, aiError: '' })
    try {
      const res = await api.ai.skill({
        skill: 'es-script-generate',
        messages: [],
        skillParams: { question: q, connectionId, index: index.trim(), scriptType: aiState.scriptType }
      })
      if (!res.ok) {
        patchAi({ loading: false, aiError: res.error || 'AI 调用失败' })
        return
      }
      const d = res.data ?? {}
      const nextDsl = typeof d.dsl === 'string' ? d.dsl : ''
      const nextScript = typeof d.script === 'string' && !/^(无|none)$/i.test(d.script.trim()) ? d.script : ''
      patchAi({ loading: false, dsl: nextDsl, script: nextScript, explanation: typeof d.explanation === 'string' ? d.explanation : res.text || '', aiError: '' })
      if (nextDsl) setDsl(nextDsl)
    } catch (e) {
      patchAi({ loading: false, aiError: errMsg(e) })
    }
  }

  const fixEs = async (): Promise<void> => {
    if (!dsl.trim()) return
    patchAi({ fixing: true, aiError: '' })
    try {
      const res = await api.ai.skill({
        skill: 'es-script-fix',
        messages: [],
        skillParams: { connectionId, index: index.trim(), dsl, script: aiState.script, error: error || '' }
      })
      if (!res.ok) {
        patchAi({ fixing: false, aiError: res.error || 'AI 修复失败' })
        return
      }
      const d = res.data ?? {}
      const nextDsl = typeof d.dsl === 'string' && d.dsl ? d.dsl : dsl
      const nextScript = typeof d.script === 'string' && !/^(无|none)$/i.test(d.script.trim()) ? d.script : aiState.script
      patchAi({ fixing: false, dsl: nextDsl, script: nextScript, explanation: typeof d.explanation === 'string' ? d.explanation : res.text || aiState.explanation, aiError: '' })
      setDsl(nextDsl)
      setError(null)
    } catch (e) {
      patchAi({ fixing: false, aiError: errMsg(e) })
    }
  }

  if (!conn) {
    return <div className="flex h-full items-center justify-center text-[12.5px] text-muted-foreground">缺少 Elasticsearch 连接信息</div>
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Braces size={14} className="text-teal-600" />
        <span className="text-[13px] font-semibold">Elasticsearch DSL 控制台</span>
        <Badge color="gray">{conn.name}</Badge>
        <span className="text-[11.5px] text-muted-foreground">索引</span>
        <input className="field-sm w-[190px] font-mono text-[12px]" list="es-dsl-indices" placeholder="留空 = 全部索引（*）" value={index} onChange={(e) => setIndex(e.target.value)} />
        <datalist id="es-dsl-indices">
          {indices.map((i) => (
            <option key={i.name} value={i.name} />
          ))}
        </datalist>
        <span className="text-[11.5px] text-muted-foreground">每页</span>
        <Select className="h-6 w-[68px] py-0 text-[11.5px]" value={String(pageSize)} onChange={(e) => setPageSize(Number(e.target.value))}>
          {[10, 20, 50, 100].map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </Select>
        <Button variant="primary" size="sm" icon={<Play size={12} />} loading={running} onClick={() => void run(1)} title="Ctrl/⌘ + Enter">
          执行 DSL
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={<Bot size={12} />}
          onClick={() => void askAiAboutTabContext(tab, '请解释当前 ES DSL 的功能与查询逻辑，并结合执行结果或报错指出性能风险与改进建议。')}
          title="把当前 DSL 与结果/报错加入上下文并让 AI 解释"
        >
          AI 解释
        </Button>
        <Button variant="ghost" size="sm" icon={<Sparkles size={12} className="text-teal-500" />} onClick={() => setAiOpen(true)} title="AI 生成 ES DSL / Painless 脚本">
          AI 写 DSL / 脚本
        </Button>
        <Button variant="ghost" size="sm" icon={<Star size={12} />} onClick={() => setFavModal({ name: '', content: dsl })} title="收藏当前 DSL 查询">
          收藏
        </Button>
        <Select
          className="ml-auto h-7 w-[200px] text-[11.5px]"
          value=""
          onChange={(e) => {
            const t = TEMPLATES[Number(e.target.value)]
            if (t) setDsl(t.dsl(index))
          }}
        >
          <option value="">插入模板…</option>
          {TEMPLATES.map((t, i) => (
            <option key={t.label} value={i}>{t.label}</option>
          ))}
        </Select>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左：DSL 编辑 */}
        <div className="flex w-[44%] min-w-[320px] shrink-0 flex-col border-r border-border">
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-panel px-2 py-1.5">
            <Search size={12} className="shrink-0 text-muted-foreground" />
            <input className="field-sm h-6 w-[130px] shrink-0 text-[11px]" placeholder="字段补全（{index}）" value={fieldsQuery} onChange={(e) => setFieldsQuery(e.target.value)} />
            {fields.length === 0 ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">选择索引后可查看字段并插入 DSL</span>
            ) : (
              filteredFields.map((f) => (
                <button
                  key={f.name}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] hover:border-primary/50 hover:text-primary"
                  title={`${f.name} (${f.type}) · 点击插入到光标处`}
                  onClick={() => insertField(f.name)}
                >
                  {f.name}
                  <span className="text-[9.5px] text-muted-foreground">{f.type}</span>
                </button>
              ))
            )}
            {fields.length > 40 && filteredFields.length === 40 && <span className="shrink-0 text-[10.5px] text-muted-foreground">…共 {fields.length} 个字段</span>}
          </div>
          <div className="min-h-0 flex-1">
            <CodeEditor
              language="json"
              value={dsl}
              onChange={setDsl}
              options={{ minimap: { enabled: false }, lineNumbers: 'on' }}
              onMount={(editor, monaco) => {
                editorRef.current = editor
                editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => void runRef.current(1))
                const provider = monaco.languages.registerCompletionItemProvider('json', {
                  triggerCharacters: ['"', '.'],
                  provideCompletionItems: (model, position) => {
                    const word = model.getWordUntilPosition(position)
                    const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn }
                    const list = fieldsRef.current.slice(0, 300)
                    if (list.length === 0) return { suggestions: [] }
                    return {
                      suggestions: list.map((f) => ({
                        label: f.name,
                        kind: monaco.languages.CompletionItemKind.Field,
                        detail: f.type,
                        insertText: f.name,
                        range
                      }))
                    }
                  }
                })
                editor.onDidDispose(() => provider.dispose())
              }}
            />
          </div>
          <div className="shrink-0 border-t border-border bg-panel">
            <div className="flex items-center justify-between px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
              <span className="flex items-center gap-1"><FileJson size={12} /> 查询历史（点击载入）</span>
              <span>{history.length} 条</span>
            </div>
            <div className="max-h-[110px] overflow-y-auto px-1.5 pb-1.5">
              {history.length === 0 && <div className="px-1 py-2 text-[11.5px] text-muted-foreground">暂无历史</div>}
              {history.map((h) => (
                <button
                  key={h.id}
                  className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left font-mono text-[11px] hover:bg-muted"
                  onClick={() => {
                    setDsl(h.dsl)
                    if (h.indexName) setIndex(h.indexName)
                  }}
                  title={h.dsl}
                >
                  <Clock size={11} className="shrink-0 text-muted-foreground" />
                  <span className="shrink-0 text-muted-foreground">{fmtTime(h.createdAt).slice(5, 16)}</span>
                  <span className="shrink-0 rounded bg-muted px-1 text-[10px]">{h.indexName || '*'}</span>
                  <span className="min-w-0 flex-1 truncate">{h.dsl.replace(/\s+/g, ' ')}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
              <span className="flex items-center gap-1"><Star size={12} /> 查询收藏（点击载入）</span>
              <span>{favorites.length} 条</span>
            </div>
            <div className="max-h-[100px] overflow-y-auto px-1.5 pb-1.5">
              {favorites.length === 0 && <div className="px-1 py-2 text-[11.5px] text-muted-foreground">暂无收藏（点击顶部「收藏」保存当前 DSL）</div>}
              {favorites.map((f) => (
                <div key={f.id} className="group flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-muted">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left font-mono text-[11px]"
                    onClick={() => setDsl(f.content)}
                    title={f.content}
                  >
                    <Star size={11} className="shrink-0 text-amber-500" />
                    <span className="shrink-0 text-foreground">{f.name}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{f.content.replace(/\s+/g, ' ')}</span>
                  </button>
                  <button
                    className="shrink-0 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                    title="删除收藏"
                    onClick={async () => {
                      await api.favorites.remove(f.id).catch(() => undefined)
                      void loadFavorites()
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 右：结果 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border bg-panel px-2.5">
            {(['hits', 'aggs', 'raw'] as const).map((t) => (
              <button
                key={t}
                className={cn('h-6 rounded px-2.5 text-[12px]', rightTab === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
                onClick={() => setRightTab(t)}
              >
                {t === 'hits' ? `命中文档${result ? ` (${result.hits.length})` : ''}` : t === 'aggs' ? '聚合结果' : '原始响应'}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2 text-[11.5px] text-muted-foreground">
              {result && !error && (
                <>
                  <span>total <b className="text-foreground">{result.total?.toLocaleString() ?? '?'}</b></span>
                  <span>took {result.took}ms{result.timedOut ? ' · timed_out' : ''}</span>
                </>
              )}
              {durationMs !== null && <span>往返 {durationMs}ms</span>}
              <IconButton size="sm" title="重新执行" disabled={running} onClick={() => void run(page)}>
                <RefreshCw size={12} className={cn(running && 'animate-spin-slow')} />
              </IconButton>
            </div>
          </div>

          {error && (
            <div className="shrink-0 border-b border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive break-all">
              {error}
              <button className="ml-2 inline-flex items-center gap-1 underline" onClick={() => void run(1)}><RotateCcw size={11} /> 重试</button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {running && !result ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner /> 执行中…</div>
            ) : !result ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
                <Search size={26} />
                在左侧编辑查询 DSL，按 Ctrl/⌘ + Enter 或点击「执行 DSL」
              </div>
            ) : rightTab === 'hits' ? (
              <div className="space-y-2">
                {result.hits.map((h) => (
                  <div key={`${h._index}_${h._id}`} className="rounded-lg border border-border bg-card">
                    <div className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-[11.5px]">
                      <Badge color="gray">{h._index}</Badge>
                      <span className="min-w-0 flex-1 truncate font-mono font-semibold text-[12px]">{h._id}</span>
                      <span className="font-mono text-muted-foreground">score {h._score === null ? '-' : h._score.toFixed(3)}</span>
                    </div>
                    <pre className="selectable max-h-[220px] overflow-auto whitespace-pre-wrap break-all px-2.5 py-2 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(h._source, null, 2)}</pre>
                    {h.highlight && (
                      <div className="border-t border-border px-2.5 py-1.5">
                        <div className="mb-0.5 text-[10.5px] text-muted-foreground">highlight</div>
                        <pre className="whitespace-pre-wrap break-all font-mono text-[11px]">{JSON.stringify(h.highlight, null, 2)}</pre>
                      </div>
                    )}
                  </div>
                ))}
                {result.hits.length === 0 && <div className="py-10 text-center text-[12.5px] text-muted-foreground">没有命中的文档</div>}
              </div>
            ) : rightTab === 'aggs' ? (
              result.aggregations && Object.keys(result.aggregations).length > 0 ? (
                <pre className="selectable overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{JSON.stringify(result.aggregations, null, 2)}</pre>
              ) : (
                <div className="py-10 text-center text-[12.5px] text-muted-foreground">本次查询没有聚合结果（DSL 中可添加 aggs 字段）</div>
              )
            ) : (
              <pre className="selectable overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-[11.5px] leading-relaxed">{JSON.stringify(result.raw, null, 2)}</pre>
            )}
          </div>

          <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-panel px-3 text-[12px]">
            <span className="text-muted-foreground">分页按 from = (page-1) × 每页 自动注入（DSL 中已写 from/size 时以 DSL 为准）</span>
            <div className="ml-auto flex items-center gap-1">
              <Button variant="outline" size="xs" disabled={page <= 1 || running} onClick={() => void run(page - 1)}>上一页</Button>
              <span className="px-1 text-muted-foreground">{page} / {totalPages}</span>
              <Button variant="outline" size="xs" disabled={page >= totalPages || running} onClick={() => void run(page + 1)}>下一页</Button>
            </div>
          </div>
        </div>
      </div>
      <Modal
        open={!!favModal}
        onClose={() => setFavModal(null)}
        title={favModal?.id ? '编辑 DSL 收藏' : '收藏当前 DSL'}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setFavModal(null)}>取消</Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                if (!favModal) return
                if (!favModal.name.trim()) return
                await api.favorites.save({ id: favModal.id, module: 'es', connectionId: connectionId || null, name: favModal.name.trim(), content: favModal.content }).catch(() => undefined)
                setFavModal(null)
                void loadFavorites()
              }}
            >
              保存
            </Button>
          </>
        }
      >
        {favModal && (
          <div className="space-y-2">
            <Input autoFocus value={favModal.name} placeholder="收藏名称，如：最近 7 天错误日志聚合" onChange={(e) => setFavModal({ ...favModal, name: e.target.value })} />
            <pre className="max-h-[200px] overflow-auto rounded-lg border border-border bg-panel p-2 font-mono text-[11px]">{favModal.content}</pre>
          </div>
        )}
      </Modal>

      <Modal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-teal-500" /> AI 生成 Elasticsearch DSL / Painless 脚本</span>}
        width={760}
        footer={<Button variant="ghost" size="md" onClick={() => setAiOpen(false)}>关闭</Button>}
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-panel p-2.5">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="text-[12px] font-medium">需求描述</span>
              <div className="ml-auto flex items-center gap-1 rounded-md bg-muted p-0.5">
                {([
                  ['query', '查询 script'],
                  ['aggs', '聚合 script'],
                  ['update', '更新脚本'],
                  ['ingest', 'Ingest Pipeline']
                ] as const).map(([k, label]) => (
                  <button
                    key={k}
                    className={cn('rounded px-2 py-0.5 text-[11px]', aiState.scriptType === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                    onClick={() => patchAi({ scriptType: k })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              className="field h-[72px] resize-none py-2"
              placeholder="例如：按 status 聚合统计订单数，并计算每个订单的 total_amount * quantity 字段；只返回已完成订单"
              value={aiState.question}
              onChange={(e) => patchAi({ question: e.target.value })}
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{index ? `将读取索引 ${index} 的 Mapping` : '未指定索引：建议先在顶部填写索引以读取字段 Mapping'}</span>
              <Button variant="primary" size="sm" icon={<Sparkles size={12} />} loading={aiState.loading} disabled={!aiState.question.trim()} onClick={() => void generateEs()}>
                生成
              </Button>
            </div>
          </div>
          {aiState.aiError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 p-2.5 text-[12px] text-destructive"><AlertTriangle size={13} className="mt-[2px]" /> {aiState.aiError}</div>
          )}
          {aiState.loading && (
            <div className="flex items-center justify-center gap-2 py-6 text-[12.5px] text-muted-foreground"><Spinner /> AI 正在读取 Mapping 并生成 DSL / 脚本…</div>
          )}
          {(aiState.dsl || aiState.script) && !aiState.loading && (
            <>
              {aiState.dsl && (
                <div className="overflow-hidden rounded-lg border border-border">
                  <div className="flex items-center justify-between border-b border-border bg-panel px-2.5 py-1 text-[11px] text-muted-foreground">
                    <span>生成的 DSL（已填入左侧编辑器，可继续编辑）</span>
                    {aiState.scriptType === 'query' || aiState.scriptType === 'aggs' ? <span className="text-emerald-500">可直接点“执行 DSL”</span> : <span className="text-amber-500">写操作请确认后再在对应入口执行</span>}
                  </div>
                  <CodeEditor value={aiState.dsl} onChange={(v) => { patchAi({ dsl: v }); setDsl(v) }} language="json" height={190} options={{ minimap: { enabled: false }, lineNumbers: 'on', folding: false }} />
                </div>
              )}
              {aiState.script && (
                <div className="overflow-hidden rounded-lg border border-border">
                  <div className="border-b border-border bg-panel px-2.5 py-1 text-[11px] text-muted-foreground">Painless 脚本</div>
                  <CodeEditor value={aiState.script} onChange={(v) => patchAi({ script: v })} language="java" height={130} options={{ minimap: { enabled: false }, lineNumbers: 'on', folding: false }} />
                </div>
              )}
              {aiState.explanation && (
                <details className="rounded-lg border border-border bg-panel p-2.5">
                  <summary className="cursor-pointer text-[11.5px] text-muted-foreground">AI 说明与风险提示</summary>
                  <div className="mt-1"><SimpleMarkdown text={aiState.explanation} /></div>
                </details>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">脚本查询可能较慢，建议配合过滤条件与 size 限制；写操作不会自动执行</span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" icon={<Sparkles size={12} />} loading={aiState.fixing} disabled={!dsl.trim()} onClick={() => void fixEs()}>
                    根据报错修复当前 DSL
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => setAiOpen(false)}>
                    填入编辑器并关闭
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}