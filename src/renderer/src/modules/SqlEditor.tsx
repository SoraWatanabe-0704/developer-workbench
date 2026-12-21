import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { editor as MonacoEditor, IDisposable } from 'monaco-editor'
import {
  AlertTriangle,
  ArrowLeftRight,
  Bot,
  Bug,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  Eraser,
  FolderOpen,
  History,
  Languages,
  ListTree,
  Play,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Star,
  Table2,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import type { DbDialect, Environment, QueryFavorite, QueryResult, ResultError, SqlConfirmationItem, SqlExecuteResponse, SqlStatementAnalysis, WorkspaceTab } from '@shared/types'
import { DB_KINDS } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cellText, cn, downloadText, errMsg, fmtDuration, fmtTime, shortcutLabel } from '../lib/utils'
import { Badge, Button, Checkbox, Empty, IconButton, Modal, Segmented, Select, Spinner, Textarea } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'
import { registerSqlCompletion } from '../lib/sqlCompletion'
import { DataGrid } from '../components/DataGrid'
import { SimpleMarkdown } from '../components/AiPanel'
import { useWorkspaceContext, type SqlSelectionSnapshot } from '../store/contextStore'
import { askAiAboutSelection, askAiAboutTabContext } from '../lib/aiActions'

interface SqlTabState {
  sql: string
  database?: string
  aiGenerated: boolean
  running: boolean
  results: QueryResult[]
  analysis: SqlStatementAnalysis[]
  activeIdx: number
  pinnedResultIdxs: number[]
  message: { kind: 'ok' | 'error' | 'warn'; text: string } | null
  durationMs?: number
  showHistory: boolean
  showFavorites: boolean
}

const tabCache = new Map<string, SqlTabState>()

function getState(tab: WorkspaceTab): SqlTabState {
  let st = tabCache.get(tab.id)
  if (!st) {
    st = {
      sql: tab.params.sql ?? '',
      database: tab.params.database,
      aiGenerated: !!tab.params.aiGenerated,
      running: false,
      results: [],
      analysis: [],
      activeIdx: 0,
      pinnedResultIdxs: [],
      message: null,
      showHistory: false,
      showFavorites: false
    }
    tabCache.set(tab.id, st)
  }
  return st
}

function rowsToCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const esc = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [columns.map(esc).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n')
}

/** 计算光标所在语句序号（按未加引号的分号粗略统计，与主进程 SQL 拆分配合使用） */
function statementIndexAt(sql: string, offset: number): number {
  let idx = 0
  let quote: string | null = null
  let lineComment = false
  let blockComment = false
  for (let i = 0; i < offset && i < sql.length; i++) {
    const ch = sql[i]
    const next = sql[i + 1]
    if (lineComment) {
      if (ch === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '-' && next === '-') {
      lineComment = true
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      blockComment = true
      i++
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === ';') {
      // 只看分号后是否还有非空内容
      const rest = sql.slice(i + 1, offset).replace(/[\s;]/g, '')
      if (sql.slice(0, i).trim() !== '') idx++
      void rest
    }
  }
  // 若光标前的最后一段只有空白/分号，则仍属于上一条
  const tail = sql.slice(0, offset)
  if (tail.trim() === '') return 0
  return idx
}

function isExplainResult(r: QueryResult | undefined): boolean {
  if (!r) return false
  return r.kind === 'EXPLAIN' || /^\s*EXPLAIN\b/i.test(r.statement)
}

function explainPlanText(r: QueryResult): string {
  const lines: string[] = []
  for (const row of r.rows) {
    if (row['execution plan'] !== undefined) lines.push(String(row['execution plan']))
    else if (row['PLAN_TABLE_OUTPUT'] !== undefined) lines.push(String(row['PLAN_TABLE_OUTPUT']))
    else if (row['QUERY PLAN'] !== undefined) lines.push(String(row['QUERY PLAN']))
    else lines.push(r.columns.map((c) => `${c}=${row[c] === null || row[c] === undefined ? 'NULL' : typeof row[c] === 'object' ? JSON.stringify(row[c]) : String(row[c])}`).join(' | '))
  }
  return lines.join('\n').slice(0, 20000)
}

function formatErrorForPrompt(err: ResultError): string {
  const parts = [err.message || '执行失败']
  if (err.code) parts.push(`错误码：${err.code}`)
  if (err.line !== undefined) parts.push(`行：${err.line}`)
  if (err.column !== undefined) parts.push(`列：${err.column}`)
  if (err.position !== undefined) parts.push(`字符偏移：${err.position}`)
  return parts.join('\n')
}

type SkillName = 'sql-explain' | 'sql-optimize' | 'sql-fix' | 'sql-convert'

interface ConvertOptions {
  mode: 'convert' | 'rewrite'
  targetDialect: DbDialect
  instructions: string
}

interface ConfirmState {
  res: SqlExecuteResponse
  env?: Environment
  resolve: (v: boolean) => void
}

export function SqlEditor({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const settings = useApp((s) => s.settings)
  const envOf = useApp((s) => s.envOf)
  const toast = useApp((s) => s.toast)
  const openTab = useApp((s) => s.openTab)
  const updateTabParams = useApp((s) => s.updateTabParams)
  const updateTab = useApp((s) => s.updateTab)

  const dbConns = useMemo(() => connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind)), [connections])
  const state = getState(tab)
  const [, setTick] = useState(0)
  const rerender = useCallback(() => setTick((t) => t + 1), [])
  const patch = useCallback(
    (p: Partial<SqlTabState>) => {
      Object.assign(state, p)
      rerender()
    },
    [state, rerender]
  )

  const connectionId = tab.params.connectionId ?? ''
  const conn = connections.find((c) => c.id === connectionId)
  const env = envOf(conn?.environmentId ?? null)
  const dialect: DbDialect = (conn?.kind && (DB_KINDS as readonly string[]).includes(conn.kind) ? conn.kind : 'mysql') as DbDialect
  const activeResult = state.results[state.activeIdx]

  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null)
  // 单例 AI SQL 标签页复用：当外部再次「去执行」写入新 SQL 时（nonce 变化），同步替换编辑器内容
  const tabNonceRef = useRef<number | undefined>(tab.params.nonce)
  useEffect(() => {
    const nonce = tab.params.nonce
    if (nonce && nonce !== tabNonceRef.current && tab.params.sql !== undefined) {
      tabNonceRef.current = nonce
      patch({
        sql: tab.params.sql,
        aiGenerated: !!tab.params.aiGenerated,
        database: tab.params.database,
        results: [],
        analysis: [],
        activeIdx: 0,
        pinnedResultIdxs: [],
        message: null,
        durationMs: undefined
      })
    } else if (!nonce) {
      tabNonceRef.current = nonce
    }
  }, [tab.params.nonce, tab.params.sql, tab.params.aiGenerated, tab.params.database, patch])
  const [dbs, setDbs] = useState<string[]>([])
  // SQL 自动补全所需的库 / 表 / 列元数据（按连接 + 当前库加载，失败时静默降级为仅关键字/函数）
  const [schemaMeta, setSchemaMeta] = useState<{ tables: string[]; views: string[]; columns: Record<string, string[]> }>({ tables: [], views: [], columns: {} })
  const selectedDb = tab.params.database ?? state.database ?? undefined
  const completionCtxRef = useRef({ connectionId: '', database: undefined as string | undefined, databases: [] as string[], tables: [] as string[], views: [] as string[], columns: {} as Record<string, string[]> })
  completionCtxRef.current = { connectionId, database: selectedDb, databases: dbs, tables: schemaMeta.tables, views: schemaMeta.views, columns: schemaMeta.columns }
  const completionRef = useRef<{ dispose: () => void } | null>(null)
  const [dbLoading, setDbLoading] = useState(false)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [history, setHistory] = useState<{ id: string; sql: string; status: string; durationMs: number | null; rowsAffected: number | null; error: string | null; aiGenerated: boolean; createdAt: number }[]>([])
  const [historyKw, setHistoryKw] = useState('')
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [aiModal, setAiModal] = useState<{ title: string; result?: { ok: boolean; text: string; data?: Record<string, unknown>; error?: string; durationMs?: number; model?: string }; applyKey?: string } | null>(null)
  const [convertModal, setConvertModal] = useState<ConvertOptions | null>(null)
  const [selectedSql, setSelectedSql] = useState('')
  const [selection, setSelection] = useState<SqlSelectionSnapshot | null>(null)
  const [favorites, setFavorites] = useState<QueryFavorite[]>([])
  const [favModal, setFavModal] = useState<{ id?: string; name: string; content: string } | null>(null)

  // 发布当前 SQL 标签页快照，供 AI 面板「授权当前上下文」与上下文刷新读取
  const publishSnapshot = useCallback(
    (overrides?: Partial<Pick<SqlTabState, 'pinnedResultIdxs'>>): void => {
      useWorkspaceContext.getState().publish({
        kind: 'sql',
        tabId: tab.id,
        connectionId,
        connectionName: conn?.name,
        dialect,
        database: selectedDb,
        environmentName: env?.name,
        environmentType: env?.type,
        sql: state.sql,
        selectedSql: selectedSql.trim() ? selectedSql : undefined,
        aiGenerated: state.aiGenerated,
        results: state.results,
        activeIdx: state.activeIdx,
        pinnedResultIdxs: overrides?.pinnedResultIdxs ?? state.pinnedResultIdxs,
        message: state.message,
        durationMs: state.durationMs
      })
    },
    [
      tab.id,
      connectionId,
      conn?.name,
      dialect,
      selectedDb,
      env?.name,
      env?.type,
      state.sql,
      selectedSql,
      state.aiGenerated,
      state.results,
      state.activeIdx,
      state.pinnedResultIdxs,
      state.message,
      state.durationMs
    ]
  )

  useEffect(() => {
    publishSnapshot()
  }, [publishSnapshot])

  useEffect(() => {
    useWorkspaceContext.getState().setSqlSelection(tab.id, selection)
  }, [tab.id, selection])

  useEffect(() => {
    setSelection(null)
  }, [state.results, state.activeIdx])

  const reloadDbs = useCallback(async () => {
    if (!connectionId) return
    if (conn?.kind === 'sqlite') {
      setDbs([])
      return
    }
    setDbLoading(true)
    try {
      const list = await api.db.listDatabases(connectionId)
      setDbs(list)
    } catch (e) {
      setDbs([])
      toast('error', '获取数据库列表失败：' + errMsg(e))
    } finally {
      setDbLoading(false)
    }
  }, [connectionId, conn?.kind, toast])

  useEffect(() => {
    void reloadDbs()
  }, [reloadDbs])

  // 预加载当前连接 + 当前库的表 / 视图 / 列，用于 SQL 编辑器智能补全（不阻塞编辑器打开）
  useEffect(() => {
    if (!connectionId) {
      setSchemaMeta({ tables: [], views: [], columns: {} })
      return
    }
    let alive = true
    setSchemaMeta({ tables: [], views: [], columns: {} })
    void (async () => {
      try {
        const objs = await api.db.listObjects(connectionId, selectedDb)
        if (!alive) return
        const tables = objs.tables ?? []
        const views = objs.views ?? []
        setSchemaMeta({ tables, views, columns: {} })
        const all = [...tables, ...views].slice(0, 150)
        const columns: Record<string, string[]> = {}
        // 并发拉取列信息（每批 4 张表），完成后一次性更新补全上下文
        for (let i = 0; i < all.length; i += 4) {
          const batch = all.slice(i, i + 4)
          const res = await Promise.all(
            batch.map(async (t) => {
              try {
                const st = await api.db.tableStructure(connectionId, selectedDb, t)
                return [t, st.columns.map((c) => c.name)] as const
              } catch {
                return [t, [] as string[]] as const
              }
            })
          )
          if (!alive) return
          for (const [t, cols] of res) columns[t] = cols
        }
        if (alive) setSchemaMeta({ tables, views, columns })
      } catch {
        /* 元数据加载失败不影响手写 SQL，仅保留关键字 / 函数补全 */
      }
    })()
    return () => {
      alive = false
    }
  }, [connectionId, selectedDb, conn?.kind])

  useEffect(() => {
    return () => completionRef.current?.dispose()
  }, [])

  const loadHistory = useCallback(async () => {
    try {
      const list = await api.db.sqlHistory(connectionId || undefined, 200)
      setHistory(list)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }, [connectionId, toast])

  useEffect(() => {
    if (state.showHistory) void loadHistory()
  }, [state.showHistory, loadHistory])

  const loadFavorites = useCallback(async () => {
    try {
      const list = await api.favorites.list('sql', connectionId || null)
      setFavorites(list)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }, [connectionId, toast])

  useEffect(() => {
    if (state.showFavorites) void loadFavorites()
  }, [state.showFavorites, loadFavorites])

  const openSqlFile = useCallback(async () => {
    try {
      const path = await api.dialog.pickFile({ title: '打开 SQL 文件', filters: [{ name: 'SQL 文件', extensions: ['sql', 'txt'] }] })
      if (!path) return
      const text = await api.file.readText(path)
      patch({ sql: text, aiGenerated: false, results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null })
      setSelectedSql('')
      setSelection(null)
      updateTabParams(tab.id, { filePath: path })
      updateTab(tab.id, { title: path.split(/[\\/]/).pop() || tab.title })
      toast('success', `已打开 ${path}`)
    } catch (e) {
      toast('error', '打开文件失败：' + errMsg(e))
    }
  }, [patch, tab.id, tab.title, updateTabParams, updateTab, toast])

  const saveSqlFile = useCallback(
    async (saveAs: boolean) => {
      try {
        let path = tab.params.filePath
        if (!path || saveAs) {
          const suggested = path?.split(/[\\/]/).pop() || `query-${new Date().toISOString().slice(0, 10)}.sql`
          const picked = await api.dialog.pickSavePath(suggested, [{ name: 'SQL 文件', extensions: ['sql'] }])
          if (!picked) return
          path = picked
        }
        await api.file.writeText(path, state.sql)
        updateTabParams(tab.id, { filePath: path })
        updateTab(tab.id, { title: path.split(/[\\/]/).pop() || tab.title })
        toast('success', `已保存到 ${path}`)
      } catch (e) {
        toast('error', '保存文件失败：' + errMsg(e))
      }
    },
    [state.sql, tab.params.filePath, tab.id, tab.title, updateTabParams, updateTab, toast]
  )
  const saveFileRef = useRef<(saveAs: boolean) => void>(() => undefined)
  saveFileRef.current = (saveAs: boolean) => void saveSqlFile(saveAs)

  const focusEditor = (): void => editorRef.current?.focus()

  const getEditorSelectionSql = (): string => {
    const ed = editorRef.current
    const sel = ed?.getSelection()
    const model = ed?.getModel()
    if (!ed || !sel || !model || sel.isEmpty()) return ''
    return model.getValueInRange(sel).trim()
  }
  const effectiveSql = (): string => getEditorSelectionSql() || state.sql.trim()

  const handleCellClick = (value: unknown, row: Record<string, unknown>, rowIndex: number, column: string, e: React.MouseEvent): void => {
    void value
    void row
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      setSelection((prev) => {
        const current = prev?.rowIndices?.length ? prev.rowIndices : prev ? [prev.rowIndex] : []
        let next: number[]
        if (e.shiftKey && prev) {
          const anchor = prev.rowIndex
          const min = Math.min(anchor, rowIndex)
          const max = Math.max(anchor, rowIndex)
          next = Array.from({ length: max - min + 1 }, (_, i) => min + i)
        } else {
          next = current.includes(rowIndex) ? current.filter((i) => i !== rowIndex) : [...current, rowIndex]
        }
        if (next.length === 0) return null
        return { rowIndex: next[0], rowIndices: next }
      })
    } else {
      setSelection({ rowIndex, column, rowIndices: [rowIndex] })
    }
  }

  // ------------------------------- 执行 SQL -------------------------------

  const applyResponse = (res: SqlExecuteResponse): void => {
    if (res.status === 'ok') {
      const err = res.results?.find((r) => r.error)
      const withRows = res.results?.findIndex((r) => r.columns.length > 0) ?? -1
      patch({
        results: res.results ?? [],
        analysis: res.analysis ?? [],
        activeIdx: withRows >= 0 ? withRows : 0,
        pinnedResultIdxs: [],
        durationMs: res.totalDurationMs,
        message: res.cancelled
          ? { kind: 'warn', text: `查询已取消（已完成 ${res.results?.length ?? 0} 条语句）` }
          : err?.error
            ? { kind: 'error', text: err.error.message }
            : { kind: 'ok', text: `执行成功 · ${res.results?.length ?? 0} 条语句 · ${fmtDuration(res.totalDurationMs)}` }
      })
    } else if (res.status === 'blocked') {
      patch({ message: { kind: 'error', text: res.error || '该操作被策略禁止执行' } })
      toast('error', res.error || '该操作被策略禁止执行')
    } else if (res.status === 'error') {
      patch({ message: { kind: 'error', text: res.error || '执行失败' } })
    }
    if (state.showHistory) void loadHistory()
  }

  const cancelSql = async (): Promise<void> => {
    if (!connectionId) return
    try {
      await api.db.cancelQuery(connectionId)
      patch({ message: { kind: 'warn', text: '正在取消查询…' } })
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const runSql = async (sqlText: string, opts?: { onlyStatementIndex?: number }): Promise<void> => {
    const text = sqlText.trim()
    if (!text) {
      toast('warning', '请输入要执行的 SQL')
      return
    }
    if (!connectionId) {
      toast('warning', '请先在工具栏选择一个数据库连接')
      return
    }
    const prevRunning = state.running
    patch({ running: true, message: { kind: 'ok', text: '执行中…' } })
    try {
      const req = {
        connectionId,
        sql: text,
        mode: settings.sqlExecutionMode,
        aiGenerated: state.aiGenerated,
        onlyStatementIndex: opts?.onlyStatementIndex,
        // 关键：把工具栏当前选中的默认数据库传给执行层，未写库名的语句（如 SHOW TABLES）会落在该库
        database: tab.params.database ?? state.database ?? undefined
      }
      let res = await api.db.execute(req)
      if (res.status === 'awaiting-confirmation') {
        const ok = await new Promise<boolean>((resolve) => setConfirmState({ res, env: envOf(conn?.environmentId ?? null), resolve }))
        if (!ok) {
          patch({ message: { kind: 'warn', text: '已取消执行' }, running: prevRunning })
          void api.logs.count()
          return
        }
        res = await api.db.execute({ ...req, confirmed: true })
      }
      applyResponse(res)
    } catch (e) {
      patch({ message: { kind: 'error', text: errMsg(e) } })
    } finally {
      patch({ running: false })
    }
  }

  const executeFromEditor = (mode: 'auto' | 'current'): void => {
    const ed = editorRef.current
    const full = state.sql
    if (mode === 'auto' && ed) {
      const sel = ed.getSelection()
      const model = ed.getModel()
      if (sel && model && !sel.isEmpty()) {
        const selected = model.getValueInRange(sel)
        if (selected.trim()) {
          void runSql(selected)
          return
        }
      }
    }
    if (mode === 'current' && ed) {
      const pos = ed.getPosition()
      if (pos && full.slice(0, pos.column - 1 + 0).length >= 0) {
        const offset = ed.getModel()?.getOffsetAt(pos) ?? 0
        const idx = statementIndexAt(full, offset)
        void runSql(full, { onlyStatementIndex: idx })
        return
      }
    }
    void runSql(full)
  }

  // ------------------------------- AI 技能 -------------------------------

  const runSkill = async (
    skill: SkillName,
    override?: { sql?: string; error?: string; plan?: string; convert?: ConvertOptions }
  ): Promise<void> => {
    const titleMap: Record<SkillName, string> = {
      'sql-explain': 'AI 解释 SQL',
      'sql-optimize': 'AI 优化建议',
      'sql-fix': 'AI 修复 SQL',
      'sql-convert': override?.convert?.mode === 'rewrite' ? 'AI 等价重写 SQL' : 'AI 方言转换 SQL'
    }
    const text = (override?.sql ?? effectiveSql()).trim()
    if (!text) return toast('warning', '请先输入 SQL')
    const skillParams: Record<string, unknown> = {
      sql: text,
      dialect,
      connectionId: connectionId || undefined,
      database: tab.params.database ?? state.database
    }
    let applyKey: string | undefined
    if (skill === 'sql-explain') {
      const plan = override?.plan || (isExplainResult(activeResult) ? explainPlanText(activeResult!) : '')
      if (plan) skillParams.plan = plan
    } else if (skill === 'sql-optimize') {
      applyKey = 'optimizedSql'
      if (isExplainResult(activeResult)) skillParams.plan = explainPlanText(activeResult!)
    } else if (skill === 'sql-fix') {
      applyKey = 'sql'
      const errResult = activeResult?.error ? activeResult : undefined
      if (override?.sql) skillParams.sql = override.sql
      else if (errResult?.statement?.trim()) skillParams.sql = errResult.statement.trim()
      skillParams.error = override?.error || (errResult?.error ? formatErrorForPrompt(errResult.error) : '')
    } else if (skill === 'sql-convert') {
      applyKey = 'sql'
      const opt = override?.convert
      skillParams.mode = opt?.mode ?? 'convert'
      skillParams.targetDialect = opt?.targetDialect ?? dialect
      if (opt?.instructions?.trim()) skillParams.instructions = opt.instructions.trim()
    }
    const title = titleMap[skill]
    setAiBusy(skill)
    setAiModal({ title, applyKey })
    try {
      const res = await api.ai.skill({ skill, messages: [], skillParams })
      setAiModal({ title, result: res, applyKey })
      if (!res.ok) toast('error', res.error || 'AI 调用失败')
    } catch (e) {
      setAiModal({ title, result: { ok: false, text: '', error: errMsg(e) }, applyKey })
    } finally {
      setAiBusy(null)
    }
  }

  const runErrorFix = (): void => {
    if (!activeResult?.error) return
    void runSkill('sql-fix', { sql: activeResult.statement || effectiveSql(), error: formatErrorForPrompt(activeResult.error) })
  }

  // ------------------------------- 快捷键 -------------------------------

  const runRef = useRef(executeFromEditor)
  runRef.current = executeFromEditor
  const keyRef = useRef<(e: KeyboardEvent) => boolean>(() => false)
  keyRef.current = (e: KeyboardEvent): boolean => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      runRef.current('auto')
      return true
    }
    if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
      e.preventDefault()
      saveFileRef.current(false)
      return true
    }
    if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && e.shiftKey) {
      e.preventDefault()
      saveFileRef.current(true)
      return true
    }
    return false
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (keyRef.current(e)) e.stopPropagation()
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [])

  const analysisByIdx = useMemo(() => {
    const m = new Map<number, SqlStatementAnalysis>()
    for (const a of state.analysis) m.set(a.index, a)
    return m
  }, [state.analysis])

  const aiModalApplyText =
    aiModal?.result?.ok && aiModal.applyKey
      ? String(
          aiModal.result.data?.[aiModal.applyKey] ??
            aiModal.result.data?.sql ??
            aiModal.result.data?.optimizedSql ??
            aiModal.result.data?.fixedSql ??
            ''
        )
      : ''

  // ------------------------------- 渲染 -------------------------------

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 工具栏 */}
      <div className="flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-panel px-2.5">
        <Select
          className="h-7 w-[190px] text-[12px]"
          value={connectionId}
          onChange={(e) => {
            const id = e.target.value
            updateTabParams(tab.id, { connectionId: id, database: undefined })
            patch({ database: undefined, results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null })
            const c = connections.find((x) => x.id === id)
            if (c && tab.title.startsWith('SQL ·')) updateTab(tab.id, { title: `SQL · ${c.name}` })
          }}
        >
          <option value="">选择数据库连接…</option>
          {dbConns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.kind})
            </option>
          ))}
        </Select>
        {state.aiGenerated && (
          <Badge color="purple" className="gap-1" title="这条 SQL 由 AI 生成；无论读写，执行前都必须人工确认">
            <Sparkles size={10} /> AI 生成 · 执行前需确认
          </Badge>
        )}
        {conn?.kind !== 'sqlite' && (
          <Select
            className="h-7 w-[150px] text-[12px]"
            value={tab.params.database ?? state.database ?? ''}
            disabled={dbLoading}
            onChange={(e) => {
              updateTabParams(tab.id, { database: e.target.value || undefined })
              patch({ database: e.target.value || undefined })
            }}
            title="当前 SQL 默认数据库（执行语句与 AI 上下文都使用此库）"
          >
            <option value="">{conn ? (conn.config.database || '默认数据库') : '数据库'}</option>
            {dbs.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        )}
        {env && (
          <Badge color={env.isProduction ? 'red' : env.type === 'staging' ? 'amber' : 'green'} className="gap-1">
            {env.isProduction && <ShieldAlert size={10} />}
            {env.name}
          </Badge>
        )}
        <div className="mx-1 h-5 w-px bg-border" />
        {state.running ? (
          <Button variant="primary" size="sm" icon={<Square size={12} />} onClick={() => void cancelSql()} title="取消正在执行的查询">
            取消
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            icon={<Play size={13} />}
            onClick={() => executeFromEditor('auto')}
            title={`执行选中内容或全部 SQL（${shortcutLabel(settings.shortcuts.executeSql)}）`}
          >
            执行
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={state.running} onClick={() => executeFromEditor('current')} title="仅执行光标所在的语句">
          当前语句
        </Button>
        <Button variant="ghost" size="sm" icon={<ListTree size={13} />} disabled={!connectionId || !state.sql.trim()} onClick={async () => {
          try {
            const sqlForExplain = effectiveSql()
            const res = await api.db.explain(connectionId, sqlForExplain)
            patch({
              message: res.ok ? { kind: 'ok', text: `执行计划（原生 EXPLAIN · ${fmtDuration(res.durationMs)}）` } : { kind: 'error', text: res.error || 'EXPLAIN 失败' },
              results: res.ok ? [{ index: 0, statement: sqlForExplain, kind: 'EXPLAIN', columns: res.planRows?.length ? Object.keys(res.planRows[0]) : ['execution plan'], rows: res.planRows?.length ? res.planRows : res.planText.split('\n').map((l) => ({ 'execution plan': l })), rowCount: res.planRows?.length ?? res.planText.split('\n').length, affectedRows: null, durationMs: Math.round(res.durationMs) }] : state.results,
              activeIdx: 0,
              pinnedResultIdxs: [],
              analysis: []
            })
          } catch (e) {
            toast('error', errMsg(e))
          }
        }}>
          EXPLAIN
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button variant="ghost" size="sm" icon={<Sparkles size={13} />} onClick={() => openTab({ type: 'text2sql', title: '自然语言 → SQL', params: { connectionId, database: tab.params.database ?? state.database } })}>
          AI 生成 SQL
        </Button>
        <Button variant="ghost" size="sm" icon={<Bot size={13} />} loading={aiBusy === 'sql-explain'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-explain')}>
          解释
        </Button>
        <Button variant="ghost" size="sm" icon={<Wrench size={13} />} loading={aiBusy === 'sql-optimize'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-optimize')}>
          优化
        </Button>
        <Button variant="ghost" size="sm" icon={<Wrench size={13} />} loading={aiBusy === 'sql-fix'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-fix')}>
          修复
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={<Languages size={13} />}
          loading={aiBusy === 'sql-convert'}
          disabled={!state.sql.trim()}
          onClick={() =>
            setConvertModal({
              mode: 'convert',
              targetDialect: dialect === 'mysql' ? 'postgres' : 'mysql',
              instructions: ''
            })
          }
          title="SQL 方言转换 / 等价重写"
        >
          转换
        </Button>
        <div className="ml-auto flex items-center gap-0.5">
          {tab.params.filePath && (
            <span className="max-w-[160px] truncate px-1 font-mono text-[11px] text-muted-foreground" title={tab.params.filePath}>
              {tab.params.filePath.split(/[\\/]/).pop()}
            </span>
          )}
          <IconButton size="sm" title="打开本地 .sql 文件" onClick={() => void openSqlFile()}>
            <FolderOpen size={14} />
          </IconButton>
          <IconButton size="sm" title="保存到本地文件（Ctrl/⌘+S）" onClick={() => void saveSqlFile(false)}>
            <Save size={14} />
          </IconButton>
          <IconButton
            size="sm"
            title="收藏当前 SQL（查询片段库）"
            disabled={!state.sql.trim()}
            onClick={() => setFavModal({ name: '', content: effectiveSql() })}
          >
            <Star size={14} />
          </IconButton>
          <IconButton size="sm" title="清空编辑器" onClick={() => { patch({ sql: '', results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null, aiGenerated: false }); setSelectedSql(''); setSelection(null) }}>
            <Eraser size={14} />
          </IconButton>
          <IconButton size="sm" title="刷新数据库列表" onClick={() => void reloadDbs()}>
            <RefreshCw size={14} />
          </IconButton>
          <IconButton size="sm" title="SQL 历史" active={state.showHistory} onClick={() => patch({ showHistory: !state.showHistory })}>
            <History size={14} />
          </IconButton>
          <IconButton size="sm" title="SQL 收藏 / 片段库" active={state.showFavorites} onClick={() => patch({ showFavorites: !state.showFavorites })}>
            <Star size={14} />
          </IconButton>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 编辑器 + 结果 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-[120px] flex-[4] border-b border-border bg-card">
            <CodeEditor
              value={state.sql}
              language="sql"
              onChange={(v) => patch({ sql: v, aiGenerated: v.trim() ? state.aiGenerated : false })}
              onMount={(ed, monaco) => {
                editorRef.current = ed
                const ctrlKey = monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter
                ed.addCommand(ctrlKey, () => runRef.current('auto'))
                void ctrlKey
                completionRef.current?.dispose()
                completionRef.current = registerSqlCompletion(ed, () => completionCtxRef.current)
                ed.onDidChangeCursorSelection(() => {
                  const sel = ed.getSelection()
                  const model = ed.getModel()
                  setSelectedSql(sel && model && !sel.isEmpty() ? model.getValueInRange(sel) : '')
                })
                ed.onDidDispose(() => {
                  completionRef.current?.dispose()
                  completionRef.current = null
                })
              }}
              options={{
                lineNumbers: 'on',
                fontSize: settings.editorFontSize,
                // 输入时自动弹出补全；Tab 接受当前候选项（也可用 ↑↓ 选择后 Tab / Enter 带出）
                quickSuggestions: { other: true, comments: false, strings: false },
                quickSuggestionsDelay: 120,
                suggestOnTriggerCharacters: true,
                tabCompletion: 'on',
                acceptSuggestionOnEnter: 'on',
                snippetSuggestions: 'top',
                wordBasedSuggestions: 'off'
              }}
            />
            {!state.sql.trim() && (
              <div className="pointer-events-none absolute left-[62px] top-2 font-mono text-[13px] text-muted-foreground/50">
                -- 在这里输入 SQL（自动提示关键字 / 函数 / 库 / 表 / 列，Tab 带出），Ctrl/⌘ + Enter 执行
              </div>
            )}
          </div>

          {/* 结果区 */}
          <div className="flex min-h-[100px] flex-[3] flex-col bg-card">
            <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border bg-panel px-2">
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                {state.results.map((r, i) => {
                  const a = analysisByIdx.get(r.index)
                  const pinned = state.pinnedResultIdxs.includes(i)
                  return (
                    <div
                      key={i}
                      className={cn(
                        'flex h-6 shrink-0 items-center rounded-md text-[11.5px] transition-colors',
                        state.activeIdx === i ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <button onClick={() => patch({ activeIdx: i })} className="flex h-6 items-center gap-1.5 px-2">
                        {r.error ? <span className="text-destructive">✕</span> : r.columns.length > 0 ? <Table2 size={11} /> : <span className="text-emerald-600">✓</span>}
                        结果 {i + 1}
                        <span className="text-muted-foreground">{r.columns.length > 0 ? `${r.rowCount} 行` : `影响 ${r.affectedRows ?? 0} 行`}</span>
                        <span className="rounded bg-muted px-1 text-[10px]">{a?.kind ?? r.kind}</span>
                      </button>
                      {i !== state.activeIdx && (
                        <button
                          className={cn('mr-1 flex h-5 w-5 items-center justify-center rounded hover:bg-muted', pinned ? 'text-primary' : 'text-muted-foreground/70 hover:text-foreground')}
                          title={pinned ? '取消固定：不额外加入 AI 上下文' : '固定加入 AI 上下文（可多选结果后让 AI 对比）'}
                          onClick={(e) => {
                            e.stopPropagation()
                            patch({ pinnedResultIdxs: pinned ? state.pinnedResultIdxs.filter((x) => x !== i) : [...state.pinnedResultIdxs, i] })
                          }}
                        >
                          {pinned ? <CheckCircle2 size={12} /> : <Circle size={12} />}
                        </button>
                      )}
                    </div>
                  )
                })}
                {state.results.length === 0 && <span className="px-1 text-[11.5px] text-muted-foreground">执行结果</span>}
              </div>
              {activeResult && (
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {state.results.length > 1 && (
                    <button
                      className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground/85 hover:border-primary/50 hover:text-primary"
                      onClick={() => {
                        const all = state.results.map((_, i) => i)
                        patch({ pinnedResultIdxs: all })
                        publishSnapshot({ pinnedResultIdxs: all })
                        void askAiAboutTabContext(tab, '请对比当前上下文中多个结果集的差异（列、行数、值、受影响行数或错误），说明可能原因与下一步建议。')
                      }}
                      title="把全部结果集加入上下文并让 AI 对比"
                    >
                      <ArrowLeftRight size={11} /> AI 对比结果
                    </button>
                  )}
                  <button
                    className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground/85 hover:border-primary/50 hover:text-primary"
                    onClick={() => {
                      const prompt = activeResult.error
                        ? '请结合当前 SQL 与结果区报错，分析错误原因、涉及对象/语法/权限问题，并给出可执行的修复 SQL 与验证步骤。'
                        : isExplainResult(activeResult)
                          ? '请解读当前 SQL 的数据库原生执行计划（EXPLAIN），说明访问路径、扫描行数、JOIN/排序/聚合代价与优化建议。'
                          : activeResult.columns.length > 0
                            ? '请结合当前 SQL 解释结果集的含义、字段特征、数据分布或异常点。'
                            : '请结合当前 SQL 说明这次写操作的影响范围、结果含义与后续验证建议。'
                      void askAiAboutTabContext(tab, prompt)
                    }}
                    title="把当前 SQL 与结果区内容加入上下文，并在 AI 面板中解读"
                  >
                    <Bot size={11} /> AI 解读{activeResult.error ? '报错' : isExplainResult(activeResult) ? '计划' : '结果'}
                  </button>
                </div>
              )}
            </div>

            {state.message && (
              <div
                className={cn(
                  'flex h-7 shrink-0 items-center gap-1.5 border-b border-border px-3 text-[12px]',
                  state.message.kind === 'error' ? 'bg-red-500/8 text-destructive' : state.message.kind === 'warn' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400' : 'bg-emerald-500/6 text-emerald-700 dark:text-emerald-400'
                )}
              >
                {state.message.kind === 'error' ? <AlertTriangle size={12} /> : state.message.kind === 'warn' ? <AlertTriangle size={12} /> : <span>✓</span>}
                <span className="truncate">{state.message.text}</span>
                {state.durationMs !== undefined && state.message.kind === 'ok' && <span className="ml-auto text-muted-foreground">总耗时 {fmtDuration(state.durationMs)}</span>}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-hidden">
              {!activeResult ? (
                <Empty icon={<Table2 size={26} />} title="暂无结果" desc="执行 SQL 后在此查看结果网格；写操作会显示影响行数。" />
              ) : activeResult.error ? (
                <div className="flex h-full flex-col overflow-auto p-3 font-mono text-[12px] leading-relaxed text-destructive">
                  <div className="selectable min-h-0 flex-1">
                    <div className="mb-1 font-semibold">✕ {activeResult.error.message}</div>
                    {activeResult.error.code && <div>错误码：{activeResult.error.code}</div>}
                    {activeResult.error.line !== undefined && <div>行：{activeResult.error.line}{activeResult.error.column !== undefined ? `，列：${activeResult.error.column}` : ''}</div>}
                    {activeResult.error.position !== undefined && <div>位置：{activeResult.error.position}</div>}
                    <div className="mt-2 text-muted-foreground">语句：{activeResult.statement.slice(0, 1000)}</div>
                  </div>
                  <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-destructive/20 pt-2.5">
                    <Button variant="primary" size="xs" icon={<Sparkles size={11} />} loading={aiBusy === 'sql-fix'} onClick={runErrorFix}>
                      AI 一键修复
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      icon={<Bot size={11} />}
                      onClick={() => void askAiAboutTabContext(tab, '请结合当前 SQL 与结果区报错，分析错误原因、涉及对象/语法/权限问题，并给出可执行的修复 SQL 与验证步骤。')}
                    >
                      AI 助手解答
                    </Button>
                    <span className="font-sans text-[11px] text-muted-foreground">修复结果会先填入编辑器，仍需你确认后执行</span>
                  </div>
                </div>
              ) : activeResult.columns.length > 0 ? (
                <div className="flex h-full flex-col">
                  <div className="min-h-0 flex-1">
                    <DataGrid
                      columns={activeResult.columns}
                      rows={activeResult.rows}
                      dense
                      onCellClick={handleCellClick}
                      selectedRowIndices={selection?.rowIndices ?? []}
                      selectedCell={selection && selection.rowIndices.length === 1 && selection.column ? { rowIndex: selection.rowIndex, column: selection.column } : null}
                      footerNote={<span>点击单元格选中；按住 Ctrl/⌘ 或 Shift 点击可多选行</span>}
                    />
                  </div>
                  <div className="flex h-7 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-border bg-panel px-3 text-[11.5px] text-muted-foreground">
                    <span>{activeResult.rowCount} 行</span>
                    <span>耗时 {fmtDuration(activeResult.durationMs)}</span>
                    {activeResult.truncated && <span className="text-amber-600">结果已截断</span>}
                    {selection && selection.rowIndices.length > 0 && (
                      <>
                        <span className="text-primary">
                          已选 {selection.rowIndices.length} 行{selection.rowIndices.length === 1 && selection.column ? ` · ${selection.column}` : ''}
                        </span>
                        <button className="flex shrink-0 items-center gap-1 text-primary hover:underline" onClick={() => void askAiAboutSelection(tab)}>
                          <Send size={12} /> 发送选中给 AI
                        </button>
                      </>
                    )}
                    <button className="ml-auto flex shrink-0 items-center gap-1 hover:text-foreground" onClick={() => downloadText(`query-result-${Date.now()}.csv`, rowsToCsv(activeResult.columns, activeResult.rows), 'text/csv')}>
                      <Download size={12} /> 导出 CSV
                    </button>
                    <button className="flex shrink-0 items-center gap-1 hover:text-foreground" onClick={() => downloadText(`query-result-${Date.now()}.json`, JSON.stringify(activeResult.rows, null, 2), 'application/json')}>
                      <Download size={12} /> 导出 JSON
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[13px]">
                  <div className="text-emerald-600 dark:text-emerald-400">✓ 执行成功</div>
                  <div className="text-foreground/80">影响 {activeResult.affectedRows ?? 0} 行</div>
                  <div className="text-[12px] text-muted-foreground">耗时 {fmtDuration(activeResult.durationMs)}</div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 收藏面板 */}
        {state.showFavorites && (
          <div className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold"><Star size={13} /> SQL 收藏 / 片段</span>
              <div className="flex items-center gap-1">
                <button className="text-[11px] text-primary hover:underline" disabled={!state.sql.trim()} onClick={() => setFavModal({ name: '', content: effectiveSql() })}>
                  + 收藏当前
                </button>
                <IconButton size="sm" title="关闭" onClick={() => patch({ showFavorites: false })}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {favorites.length === 0 && <div className="p-3 text-center text-[12px] text-muted-foreground">还没有收藏。把常用 SQL 收藏起来，随时一键载入编辑器。</div>}
              {favorites.map((f) => (
                <div key={f.id} className="mb-1.5 rounded-lg border border-border bg-card p-2 hover:border-primary/40">
                  <div className="flex items-center gap-1.5">
                    <button
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:text-primary"
                      title="点击载入到编辑器"
                      onClick={() => {
                        patch({ sql: f.content, aiGenerated: false })
                        setSelectedSql('')
                        setSelection(null)
                        focusEditor()
                      }}
                    >
                      {f.name}
                    </button>
                    <IconButton size="sm" title="编辑收藏名称" onClick={() => setFavModal({ id: f.id, name: f.name, content: f.content })}>
                      <Wrench size={12} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      title="删除收藏"
                      onClick={async () => {
                        await api.favorites.remove(f.id).catch(() => undefined)
                        void loadFavorites()
                      }}
                    >
                      <Trash2 size={12} className="text-destructive" />
                    </IconButton>
                  </div>
                  <div className="selectable mt-1 line-clamp-3 font-mono text-[11px] leading-snug text-muted-foreground">{f.content}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 历史面板 */}
        {state.showHistory && (
          <div className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold"><Clock size={13} /> SQL 执行历史</span>
              <div className="flex items-center gap-1">
                <button
                  className="text-[11px] text-muted-foreground hover:text-destructive"
                  onClick={async () => {
                    await api.db.clearSqlHistory(connectionId || undefined).catch(() => undefined)
                    void loadHistory()
                  }}
                >
                  清空
                </button>
                <IconButton size="sm" title="关闭" onClick={() => patch({ showHistory: false })}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>
            <div className="p-2">
              <input className="field-sm w-full" placeholder="过滤 SQL…" value={historyKw} onChange={(e) => setHistoryKw(e.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {history
                .filter((h) => !historyKw.trim() || h.sql.toLowerCase().includes(historyKw.trim().toLowerCase()))
                .map((h) => (
                  <button
                    key={h.id}
                    className="mb-1.5 block w-full rounded-lg border border-border bg-card p-2 text-left hover:border-primary/40 hover:bg-accent/60"
                    onClick={() => {
                      patch({ sql: h.sql, aiGenerated: false })
                      setSelectedSql('')
                      setSelection(null)
                      focusEditor()
                    }}
                    title="点击载入到编辑器"
                  >
                    <div className="selectable line-clamp-3 font-mono text-[11.5px] leading-snug text-foreground/90">{h.sql}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      <span className={h.status === 'success' ? 'text-emerald-600' : 'text-destructive'}>{h.status === 'success' ? '成功' : '失败'}</span>
                      {h.durationMs !== null && <span>{fmtDuration(h.durationMs)}</span>}
                      {h.rowsAffected !== null && <span>{h.rowsAffected} 行</span>}
                      {h.aiGenerated && <Badge color="purple" className="!py-0 !text-[9.5px]">AI</Badge>}
                      <span className="ml-auto">{fmtTime(h.createdAt).slice(5, 16)}</span>
                    </div>
                    {h.error && <div className="mt-1 truncate text-[11px] text-destructive">{h.error}</div>}
                  </button>
                ))}
              {history.length === 0 && <div className="p-3 text-center text-[12px] text-muted-foreground">暂无历史记录</div>}
            </div>
          </div>
        )}
      </div>

      {/* 收藏弹窗 */}
      <Modal
        open={!!favModal}
        onClose={() => setFavModal(null)}
        title={favModal?.id ? '编辑 SQL 收藏' : '收藏当前 SQL'}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setFavModal(null)}>取消</Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                if (!favModal) return
                if (!favModal.name.trim()) return toast('warning', '请输入收藏名称')
                if (!favModal.content.trim()) return toast('warning', '收藏内容不能为空')
                try {
                  await api.favorites.save({ id: favModal.id, module: 'sql', connectionId: connectionId || null, name: favModal.name.trim(), content: favModal.content })
                  toast('success', favModal.id ? '收藏已更新' : '已收藏')
                  setFavModal(null)
                  void loadFavorites()
                } catch (e) {
                  toast('error', errMsg(e))
                }
              }}
            >
              保存
            </Button>
          </>
        }
      >
        {favModal && (
          <div className="space-y-3">
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">收藏名称</div>
              <input className="field-sm w-full" autoFocus placeholder="如：最近 7 天订单统计" value={favModal.name} onChange={(e) => setFavModal({ ...favModal, name: e.target.value })} />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">SQL 内容</div>
              <Textarea rows={10} className="font-mono" value={favModal.content} onChange={(e) => setFavModal({ ...favModal, content: e.target.value })} />
            </div>
          </div>
        )}
      </Modal>

      {/* 执行确认弹窗 */}
      {confirmState && (
        <SqlConfirmModal
          res={confirmState.res}
          env={confirmState.env}
          onCancel={() => {
            confirmState.resolve(false)
            setConfirmState(null)
          }}
          onConfirm={() => {
            confirmState.resolve(true)
            setConfirmState(null)
          }}
        />
      )}

      {/* SQL 方言转换 / 等价重写弹窗 */}
      <Modal
        open={!!convertModal}
        onClose={() => setConvertModal(null)}
        title={
          <span className="flex items-center gap-2">
            <Languages size={15} className="text-primary" /> SQL 方言转换 / 等价重写
            <Badge color="gray">当前方言：{dialect}</Badge>
          </span>
        }
        width={540}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setConvertModal(null)}>取消</Button>
            <Button
              variant="primary"
              size="md"
              icon={<Sparkles size={13} />}
              onClick={() => {
                if (!convertModal) return
                const opt = convertModal
                setConvertModal(null)
                void runSkill('sql-convert', { convert: opt })
              }}
            >
              开始生成
            </Button>
          </>
        }
      >
        {convertModal && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-foreground/80">模式</div>
              <Segmented
                size="sm"
                value={convertModal.mode}
                onChange={(v) => setConvertModal({ ...convertModal, mode: v })}
                items={[
                  { key: 'convert', label: '方言转换', title: '转换为另一种数据库方言的等价 SQL' },
                  { key: 'rewrite', label: '等价重写', title: '不改变结果语义，重写 SQL 结构（如子查询改 JOIN）' }
                ]}
              />
            </div>
            {convertModal.mode === 'convert' ? (
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-foreground/80">目标方言</div>
                <Select
                  className="h-8 text-[12.5px]"
                  value={convertModal.targetDialect}
                  onChange={(e) => setConvertModal({ ...convertModal, targetDialect: e.target.value as DbDialect })}
                >
                  {(['mysql', 'postgres', 'oracle', 'sqlserver', 'sqlite'] as DbDialect[]).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </Select>
                <div className="mt-1 text-[11px] text-muted-foreground">会保留原业务语义，并说明无法直接等价转换的方言差异。</div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-panel px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                在当前 {dialect} 方言内做等价重写，不改变筛选条件、JOIN 类型、去重/排序/分页和 NULL 语义。
              </div>
            )}
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-foreground/80">额外要求（可选）</div>
              <Textarea
                rows={3}
                className="font-mono text-[12px]"
                placeholder={convertModal.mode === 'convert' ? '例如：保留原有分页逻辑，并说明 LIMIT/OFFSET 的差异' : '例如：把相关子查询改成 LEFT JOIN，并保留去重逻辑'}
                value={convertModal.instructions}
                onChange={(e) => setConvertModal({ ...convertModal, instructions: e.target.value })}
              />
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2 text-[11.5px] text-muted-foreground">
              生成结果会先展示在弹窗中，点击「替换编辑器内容」后才会写入编辑器并标记为 AI 生成；执行前仍需人工确认。
            </div>
          </div>
        )}
      </Modal>

      {/* AI 结果弹窗 */}
      <Modal
        open={!!aiModal}
        onClose={() => setAiModal(null)}
        title={
          <span className="flex items-center gap-2">
            <Bot size={15} className="text-primary" /> {aiModal?.title ?? 'AI'}
            {aiModal?.result?.model && <Badge color="blue">{aiModal.result.model}</Badge>}
          </span>
        }
        width={680}
        footer={
          <>
            {aiModal?.result?.model && <span className="mr-auto text-[11.5px] text-muted-foreground">耗时 {fmtDuration(aiModal.result.durationMs)} · AI 输出仅供参考，执行前请确认</span>}
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>
              关闭
            </Button>
            {aiModalApplyText && (
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  patch({
                    sql: aiModalApplyText,
                    aiGenerated: true,
                    results: [],
                    analysis: [],
                    activeIdx: 0,
                    pinnedResultIdxs: [],
                    message: null,
                    durationMs: undefined
                  })
                  setSelection(null)
                  setSelectedSql('')
                  toast('info', '已填入编辑器（AI 生成 SQL，将在执行时要求确认）')
                  setAiModal(null)
                }}
              >
                替换编辑器内容
              </Button>
            )}
          </>
        }
      >
        {!aiModal?.result ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground">
            <Spinner size={15} /> AI 正在分析 SQL…
          </div>
        ) : !aiModal.result.ok ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive">{aiModal.result.error || '调用失败'}</div>
        ) : (
          <div className="space-y-3">
            {typeof aiModal.result.data?.explanation === 'string' && aiModal.result.data.explanation && (
              <div className="rounded-lg bg-muted/60 p-3 text-[12.5px] leading-relaxed">{String(aiModal.result.data.explanation)}</div>
            )}
            {aiModalApplyText && (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-between bg-panel px-3 py-1.5 text-[11px] text-muted-foreground">
                  <span>生成的 SQL</span>
                </div>
                <pre className="selectable overflow-auto bg-[#0f172a] p-3 font-mono text-[12px] leading-relaxed text-slate-100">{aiModalApplyText}</pre>
              </div>
            )}
            <SimpleMarkdown text={aiModal.result.text || '（空响应）'} />
          </div>
        )}
      </Modal>
    </div>
  )
}

// ----------------------------- SQL 执行确认弹窗 -----------------------------

export function SqlConfirmModal({ res, env, onCancel, onConfirm }: { res: SqlExecuteResponse; env?: Environment; onCancel: () => void; onConfirm: () => void }): React.JSX.Element {
  const items: SqlConfirmationItem[] = res.confirmations ?? []
  const hasDanger = items.some((i) => i.doubleConfirm)
  const hasAi = items.some((i) => /AI\s*生成/i.test(i.reason))
  const isProd = env?.isProduction || res.environmentType === 'production'
  const [checked, setChecked] = useState(false)
  const [typed, setTyped] = useState('')
  const needType = items.some((i) => i.doubleConfirm && /DROP|TRUNCATE/i.test(i.statement)) ? 'DROP' : items.some((i) => i.doubleConfirm) ? 'CONFIRM' : ''
  const blocked = (hasDanger && !checked) || (needType !== '' && typed.trim().toUpperCase() !== needType)

  useEffect(() => {
    setChecked(false)
    setTyped('')
  }, [res])

  return (
    <Modal
      open
      onClose={onCancel}
      width={600}
      title={
        <span className="flex items-center gap-2">
          <AlertTriangle size={16} className={hasDanger ? 'text-destructive' : 'text-amber-500'} />
          {hasDanger ? '危险操作确认' : hasAi ? '确认执行 AI 生成的 SQL' : '确认执行 SQL'}
          {hasAi && <Badge color="purple">AI 生成</Badge>}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onCancel}>
            取消
          </Button>
          <Button variant={hasDanger ? 'danger' : 'primary'} size="md" disabled={blocked} onClick={onConfirm}>
            {hasDanger ? '我已知晓风险，确认执行' : '确认执行'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {isProd && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/8 px-3 py-2 text-[12.5px] font-medium text-destructive">
            <ShieldAlert size={15} />
            当前为生产环境{env ? `（${env.name}）` : ''}：此操作将直接作用于生产数据，请务必核对语句与目标对象。
          </div>
        )}
        <div className="text-[12.5px] text-muted-foreground">以下 {items.length} 条语句需要你确认后才会执行：</div>
        <div className="space-y-2">
          {items.map((c) => (
            <div key={c.index} className={cn('rounded-lg border p-3', c.doubleConfirm ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-panel')}>
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <Badge color={c.doubleConfirm ? 'red' : 'amber'}>{c.doubleConfirm ? '危险 · 需二次确认' : '需确认'}</Badge>
                <Badge color="blue">{c.kind}</Badge>
                {c.crossDatabase && <Badge color="purple">跨库操作</Badge>}
                {c.targets.length > 0 && <span className="text-[11.5px] text-muted-foreground">目标：{c.targets.join(', ')}</span>}
              </div>
              <pre className="selectable max-h-[120px] overflow-auto rounded bg-card p-2 font-mono text-[12px] leading-relaxed">{c.statement}</pre>
              <div className="mt-1.5 text-[12px] text-amber-700 dark:text-amber-400">风险说明：{c.reason}</div>
            </div>
          ))}
        </div>
        {hasDanger && <Checkbox checked={checked} onChange={setChecked} label="我已核对上述语句的影响范围，理解此操作可能无法撤销" />}
        {needType !== '' && (
          <div>
            <div className="mb-1 text-[12px] text-muted-foreground">
              请输入 <span className="font-mono font-semibold text-destructive">{needType}</span> 以确认执行：
            </div>
            <input autoFocus className="field field-mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={needType} />
          </div>
        )}
      </div>
    </Modal>
  )
}

export { Textarea }