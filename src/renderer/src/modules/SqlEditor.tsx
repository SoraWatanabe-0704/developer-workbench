import { notesForDraft, sqlDraft } from '../lib/aiReview'
import { AiAction, AiPending, AiChanges, AiResultActions } from '../components/AiAction'
import {useScope} from '../studio/state'
import { uiText } from '../lib/i18n'
import { current, parameters, statements } from '@shared/sqlTools'
import { type Insight, openSource, tr, markError, installInsight, invalidateStructures } from '../lib/sqlInsight'
import { JavaDtoModal } from '../components/JavaDtoModal'
import { SqlResult,hasEdits } from './SqlResult'
import { SqlParams, saveDraft, SqlTools } from './SqlTools'
import { loadObjects } from '../lib/tableIndex'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { editor as MonacoEditor, IDisposable } from 'monaco-editor'
import {
  AlertTriangle,
  Languages,
  ArrowLeftRight,
  Bug,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  Eraser,
  FolderOpen,
  History,
  ListTree,
  MoreHorizontal,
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
import { api, cellText, cn, downloadText, errMsg, fmtDuration, fmtTime, matchShortcut, shortcutLabel } from '../lib/utils'
import { Badge, Button, Checkbox, Empty, IconButton, Modal, Segmented, Select, Textarea } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'
import { registerSqlCompletion } from '../lib/sqlCompletion'
import { DataGrid } from '../components/DataGrid'
import { SimpleMarkdown } from '../components/AiPanel'
import { useWorkspaceContext, type SqlSelectionSnapshot } from '../store/contextStore'
import { askAiAboutSelection, askAiAboutTabContext } from '../lib/aiActions'

const resultKeys = new WeakMap<QueryResult, string>()
function resultKey(result: QueryResult) {
  if (!resultKeys.has(result)) resultKeys.set(result, crypto.randomUUID())
  return resultKeys.get(result)!
}
interface SqlTabState {
  transactionId?:string
  view?:MonacoEditor.ICodeEditorViewState|null
  errorOffset?:number
  previous?:QueryResult
  sql: string
  database?: string
  aiGenerated: boolean
  running: boolean
  queryId?: string
  results: QueryResult[]
  analysis: SqlStatementAnalysis[]
  activeIdx: number
  pinnedResultIdxs: number[]
  message: { kind: 'ok' | 'error' | 'warn'; text: string } | null
  durationMs?: number
  showHistory: boolean
  showFavorites: boolean
}

// The editor unmounts on tab switches. Notify the current subscriber, even for an older execution.
class SqlTabSession {
  private listeners = new Set<() => void>()
  private revision = 0
  constructor(readonly state: SqlTabState) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.revision
  patch = (changes: Partial<SqlTabState>): void => {
    Object.assign(this.state, changes)
    this.revision++
    for (const listener of this.listeners) listener()
  }
}

const tabCache = new Map<string, SqlTabSession>()
const unsubscribe = useApp.subscribe(({ tabs }, previous) => {
  if (tabs === previous.tabs || tabs.length > previous.tabs.length) return
  const open = new Set(tabs.map((t) => t.id))
  for (const id of tabCache.keys())
    if (!open.has(id)) {
      const state = tabCache.get(id)?.state
      if (state?.transactionId) void api.db.finish(state.transactionId, false).catch(() => {})
      const tab = previous.tabs.find((t) => t.id === id)
      if (tab && state?.sql) saveDraft(tab, state.sql, state.aiGenerated, true)
      tabCache.delete(id)
    }
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

function getSession(tab: WorkspaceTab): SqlTabSession {
  let session = tabCache.get(tab.id)
  if (!session) {
    session = new SqlTabSession({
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
    })
    tabCache.set(tab.id, session)
  }
  return session
}

function rowsToCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const esc = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [columns.map(esc).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n')
}

/** 计算光标所在语句序号（按未加引号的分号粗略统计，与主进程 SQL 拆分配合使用） */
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
  const parts = [err.message || uiText('RedisCommand.ExecutionFailed')]
  if (err.code) parts.push(uiText('SqlEditor.ErrorCode2', err.code))
  if (err.line !== undefined) parts.push(uiText('SqlEditor.Line2', err.line))
  if (err.column !== undefined) parts.push(uiText('SqlEditor.Column2', err.column))
  if (err.position !== undefined) parts.push(uiText('SqlEditor.Offset', err.position))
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

  const scoped=useScope().connections
  const dbConns = useMemo(() => connections.filter((c) => (DB_KINDS as readonly string[]).includes(c.kind)&&(scoped.includes(c)||tab.params.connectionId===c.id)), [connections,scoped,tab.params.connectionId])
  const session = getSession(tab)
  useSyncExternalStore(session.subscribe, session.snapshot)
  const { state, patch } = session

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
  const [schemaMeta, setSchemaMeta] = useState<{ tables: string[]; views: string[] }>({ tables: [], views: [] })
  const selectedDb = tab.params.database ?? state.database ?? undefined
  const completionCtxRef = useRef({
    dialect,
    connectionId: '',
    database: undefined as string | undefined,
    databases: [] as string[],
    tables: [] as string[],
    views: [] as string[]
  })
  completionCtxRef.current = { dialect, connectionId, database: selectedDb, databases: dbs, tables: schemaMeta.tables, views: schemaMeta.views }
  const completionRef = useRef<{ dispose: () => void } | null>(null)
  const [dto, setDto] = useState<Insight>()
  const [peek, setPeek] = useState<Insight>()
  const [tools, setTools] = useState(false)
  const [params, setParams] = useState<{ text: string; names: string[]; offset?: number }>()
  const [historyStatus, setHistoryStatus] = useState('')
  const [toolsExpanded, setToolsExpanded] = useState(false)
  const [dbLoading, setDbLoading] = useState(false)
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [history, setHistory] = useState<{ id: string; sql: string; status: string; durationMs: number | null; rowsAffected: number | null; error: string | null; aiGenerated: boolean; createdAt: number }[]>([])
  const [historyKw, setHistoryKw] = useState('')
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [aiModal, setAiModal] = useState<{ title: string; retry: () => void; replace: (value: string) => string | null; result?: { ok: boolean; text: string; data?: Record<string, unknown>; error?: string; durationMs?: number; model?: string }; applyKey?: string } | null>(null)
  const [convertModal, setConvertModal] = useState<ConvertOptions | null>(null)
  const [selectedSql, setSelectedSql] = useState('')
  const [selection, setSelection] = useState<SqlSelectionSnapshot | null>(null)
  const [favorites, setFavorites] = useState<QueryFavorite[]>([])
  useEffect(()=>{
    const timer=setTimeout(()=>{
      saveDraft(tab,state.sql,state.aiGenerated)
      if(state.sql.length<=500000 && tab.params.sql!==state.sql && !tab.params.nonce)updateTabParams(tab.id,{sql:state.sql,aiGenerated:state.aiGenerated})
    },500)
    const flush=()=>saveDraft(tab,state.sql,state.aiGenerated)
    window.addEventListener('beforeunload',flush)
    return ()=>{clearTimeout(timer);window.removeEventListener('beforeunload',flush)}
  },[tab.id,state.sql,selectedDb,connectionId])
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
      toast('error', uiText('SqlEditor.CannotListDatabases') + errMsg(e))
    } finally {
      setDbLoading(false)
    }
  }, [connectionId, conn?.kind, toast])

  useEffect(() => {
    void reloadDbs()
  }, [reloadDbs])

  useEffect(() => {
    let version=0
    const load=()=>{
      const n=++version
      setSchemaMeta({tables:[],views:[]})
      if(connectionId)void loadObjects(connectionId,selectedDb).then(({tables,views})=>{
        if(n===version)setSchemaMeta({tables,views})
      }).catch(()=>{})
    }
    load()
    window.addEventListener('sql-schema-change',load)
    return ()=>{version++;window.removeEventListener('sql-schema-change',load)}
  },[connectionId,selectedDb,conn?.updatedAt])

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
      const path = await api.dialog.pickFile({ title: uiText('SqlEditor.OpenSqlFile'), filters: [{ name: uiText('SqlEditor.SqlFiles'), extensions: ['sql', 'txt'] }] })
      if (!path) return
      const text = await api.file.readText(path)
      patch({ sql: text, aiGenerated: false, results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null })
      setSelectedSql('')
      setSelection(null)
      updateTabParams(tab.id, { filePath: path })
      updateTab(tab.id, { title: path.split(/[\\/]/).pop() || tab.title })
      toast('success', uiText('SqlEditor.Opened', path))
    } catch (e) {
      toast('error', uiText('SqlEditor.OpenFailed') + errMsg(e))
    }
  }, [patch, tab.id, tab.title, updateTabParams, updateTab, toast])

  const saveSqlFile = useCallback(
    async (saveAs: boolean) => {
      try {
        let path = tab.params.filePath
        if (!path || saveAs) {
          const suggested = path?.split(/[\\/]/).pop() || `query-${new Date().toISOString().slice(0, 10)}.sql`
          const picked = await api.dialog.pickSavePath(suggested, [{ name: uiText('SqlEditor.SqlFiles'), extensions: ['sql'] }])
          if (!picked) return
          path = picked
        }
        await api.file.writeText(path, state.sql)
        updateTabParams(tab.id, { filePath: path })
        updateTab(tab.id, { title: path.split(/[\\/]/).pop() || tab.title })
        toast('success', uiText('SqlEditor.SavedTo', path))
      } catch (e) {
        toast('error', uiText('SqlEditor.SaveFailed') + errMsg(e))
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

  const handleCellClick = (value: unknown, row: Record<string, unknown>, rowIndex: number, column: string, e: React.MouseEvent,range?:number[]): void => {
    if(range&&selection){setSelection({...selection,rowIndices:range});return}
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
        return { rowIndex: next[0], rowIndices: next,column }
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
        activeIdx: err ? res.results!.indexOf(err) : withRows >= 0 ? withRows : 0,
        pinnedResultIdxs: [],
        durationMs: res.totalDurationMs,
        message: res.cancelled
          ? { kind: 'warn', text: uiText('SqlEditor.QueryCanceledStatementsCompleted', res.results?.filter(r => !r.error).length ?? 0) }
          : err?.error
            ? { kind: 'error', text: err.error.message }
            : { kind: 'ok', text: uiText('SqlEditor.SuccessStatements', res.results?.length ?? 0, fmtDuration(res.totalDurationMs)) }
      })
    } else if (res.status === 'blocked') {
      patch({ message: { kind: 'error', text: res.error || uiText('SqlEditor.BlockedByPolicy') } })
      toast('error', res.error || uiText('SqlEditor.BlockedByPolicy'))
    } else if (res.status === 'error') {
      patch({ message: { kind: 'error', text: res.error || uiText('RedisCommand.Failed') } })
    }
    if (state.showHistory) void loadHistory()
  }

  const cancelSql = async (): Promise<void> => {
    const id = state.queryId
    if (!id) return
    try {
      patch({ message: { kind: 'warn', text: uiText('SqlEditor.CancelingQuery') } })
      await api.db.cancelQuery(id)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const discardEdits = async () =>
    !hasEdits(state.results) ||
    (await useApp.getState().confirm({
      title: tr('放弃暂存修改？', 'Discard staged changes?'),
      message: tr('新结果将替换当前结果和暂存修改。', 'New results replace these rows and their pending edits.'),
      tone: 'danger'
    }))
  const runSql = async (sqlText: string, opts?: { offset?: number; bindings?: Record<string, string | number | null> }): Promise<void> => {
    if (state.running || !(await discardEdits())) return
    const text = sqlText.trim()
    if (!text) {
      toast('warning', uiText('SqlEditor.EnterSql'))
      return
    }
    if (!connectionId) {
      toast('warning', uiText('SqlEditor.SelectADatabaseConnectionFirst'))
      return
    }
    const prevRunning = state.running
    const queryId = crypto.randomUUID()
    patch({ running: true, queryId, message: { kind: 'ok', text: uiText('Common.Running') } })
    try {
      const req = {
        queryId,
        connectionId,
        sql: text,
        mode: settings.sqlExecutionMode,
        aiGenerated: state.aiGenerated,
        transactionId: state.transactionId,
        bindings: opts?.bindings,
        // 关键：把工具栏当前选中的默认数据库传给执行层，未写库名的语句（如 SHOW TABLES）会落在该库
        database: tab.params.database ?? state.database ?? undefined
      }
      let res = await api.db.execute(req)
      if (res.status === 'awaiting-confirmation') {
        const ok = await new Promise<boolean>((resolve) => setConfirmState({ res, env: envOf(conn?.environmentId ?? null), resolve }))
        if (!ok) {
          patch({ message: { kind: 'warn', text: uiText('SqlEditor.Canceled') }, running: prevRunning })
          void api.logs.count()
          return
        }
        res = await api.db.execute({ ...req, confirmed: true })
      }
      if (res.results) {
        const err = res.results.find((r) => r.error)
        if (state.transactionId && err?.error?.message.includes('已回滚')) patch({ transactionId: undefined })
        const errorOffset = (opts?.offset ?? 0) + (err ? (statements(text, dialect)[err.index]?.start ?? 0) : 0)
        patch({ errorOffset, previous: activeResult })
        const ed = editorRef.current
        if (ed?.getModel()) markError(ed, err, errorOffset)
        if (res.results.some((r) => !r.error && ['ALTER', 'DROP', 'CREATE', 'TRUNCATE'].includes(r.kind))) invalidateStructures()
      }
      if (res.status === 'blocked' && res.error?.includes('事务已结束')) patch({ transactionId: undefined })
      applyResponse(res)
    } catch (e) {
      patch({ message: { kind: 'error', text: errMsg(e) } })
    } finally {
      patch({ running: false, queryId: undefined })
    }
  }

  const cursorStatement = () => {
    const ed = editorRef.current
    return current(state.sql, ed?.getModel()?.getOffsetAt(ed.getPosition()!) ?? 0, dialect)
  }
  const executeFromEditor = (mode: 'auto' | 'current' | 'all') => {
    const ed = editorRef.current,
      sel = ed?.getSelection()
    const selected = mode === 'auto' ? getEditorSelectionSql() : ''
    const all = mode === 'all' || (mode === 'auto' && settings.sqlLegacyRun)
    const part = cursorStatement()
    const text = selected.trim() ? selected : all ? state.sql : (part?.text ?? '')
    const offset = selected.trim() && sel ? ed?.getModel()?.getOffsetAt(sel.getStartPosition()) : all ? 0 : part?.start
    const names = parameters(text, dialect).names
    if (names.length) setParams({ names, text, offset })
    else void runSql(text, { offset })
  }

  // ------------------------------- AI 技能 -------------------------------

  const runSkill = async (
    skill: SkillName,
    override?: { sql?: string; error?: string; plan?: string; convert?: ConvertOptions }
  ): Promise<void> => {
    const titleMap: Record<SkillName, string> = {
      'sql-explain': uiText('SqlEditor.ExplainSql'),
      'sql-optimize': uiText('SqlEditor.OptimizationTips'),
      'sql-fix': uiText('SqlEditor.FixSql'),
      'sql-convert': override?.convert?.mode === 'rewrite' ? uiText('SqlEditor.RewriteSql') : uiText('SqlEditor.ConvertSqlDialect')
    }
    const text = (override?.sql ?? effectiveSql()).trim()
    if (!text) return toast('warning', uiText('SqlEditor.EnterSqlFirst'))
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
    const editor = editorRef.current
    const selection = editor?.getSelection()
    const model = editor?.getModel()
    const source = String(skillParams.sql).trim()
    const range = selection && model && !selection.isEmpty()
      ? {start: model.getOffsetAt(selection.getStartPosition()), end: model.getOffsetAt(selection.getEndPosition())}
      : undefined
    const replace = (value: string) => sqlDraft(state.sql, source, value, range)
    const request = { title, applyKey, replace, retry: () => void runSkill(skill, {...override, sql: source}) }
    setAiBusy(skill)
    setAiModal(request)
    try {
      const res = await api.ai.skill({ skill, messages: [], skillParams })
      setAiModal(current => current === request ? { ...request, result: res } : current)
      if (!res.ok) toast('error', res.error || uiText('Common.AiRequestFailed'))
    } catch (e) {
      setAiModal(current => current === request ? { ...request, result: { ok: false, text: '', error: errMsg(e) } } : current)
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
    if (matchShortcut(e, settings.shortcuts.executeSql)) {
      e.preventDefault()
      runRef.current('auto')
      return true
    }
    if(matchShortcut(e,'Mod+Shift+Enter')){e.preventDefault();runRef.current('all');return true}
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
      if (e.isComposing || e.defaultPrevented || useApp.getState().paletteOpen || document.querySelector('.dialog-backdrop, .dialog-surface')) return
      // Only the focused pane may receive SQL execution and save shortcuts.
      if (document.querySelector('[data-split-pane]')) {
        const target=e.target instanceof Element ? e.target : document.activeElement
        if(target?.closest('[data-split-pane]')?.getAttribute('data-split-pane')!==tab.id)return
      }
      if (e.target instanceof Element && e.target.closest('.assistant-pane')) return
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

  const proposedSql = aiModalApplyText && aiModal ? aiModal.replace(aiModalApplyText) : ''
  const aiNotes = notesForDraft(aiModal?.result?.text || '', aiModalApplyText)

  const explain = async () => {
    if (!connectionId || !state.sql.trim() || state.running || !(await discardEdits())) return
    patch({ running: true })

    try {
      const sqlForExplain = getEditorSelectionSql() || cursorStatement()?.text || ''
      const res = await api.db.explain(connectionId, sqlForExplain, selectedDb)
      patch({
        previous: activeResult,
        message: res.ok
          ? { kind: 'ok', text: uiText('SqlEditor.ExecutionPlanExplain', fmtDuration(res.durationMs)) }
          : { kind: 'error', text: res.error || uiText('SqlEditor.ExplainFailed') },
        results: res.ok
          ? [
              {
                index: 0,
                statement: sqlForExplain,
                kind: 'EXPLAIN',
                columns: res.planRows?.length ? Object.keys(res.planRows[0]) : ['execution plan'],
                rows: res.planRows?.length ? res.planRows : res.planText.split('\n').map((l) => ({ 'execution plan': l })),
                rowCount: res.planRows?.length ?? res.planText.split('\n').length,
                affectedRows: null,
                durationMs: Math.round(res.durationMs)
              }
            ]
          : state.results,
        activeIdx: 0,
        pinnedResultIdxs: [],
        analysis: []
      })
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      patch({ running: false })
    }
  }
  const commands = useRef<Record<string, () => void>>({})
  commands.current = {
    [tr('执行当前语句', 'Run statement')]: () => executeFromEditor('current'),
    [tr('执行全部', 'Run all')]: () => executeFromEditor('all'),
    EXPLAIN: () => void explain(),
    [tr('收藏 SQL', 'Save favorite')]: () => setFavModal({ name: '', content: effectiveSql() }),
    [tr('AI 解释 SQL', 'Explain with AI')]: () => void runSkill('sql-explain'),
    [tr('AI 优化 SQL', 'Optimize with AI')]: () => void runSkill('sql-optimize')
  }
  const transaction = async (commit?: boolean) => {
    if (state.running) return
    if (
      commit &&
      !(await useApp
        .getState()
        .confirm({
          title: tr('确认提交当前事务', 'Commit transaction'),
          message: [env?.name, conn?.name, selectedDb].filter(Boolean).join(' / '),
          tone: env?.isProduction ? 'danger' : 'primary'
        }))
    )
      return
    patch({ running: true })
    try {
      if (commit === undefined) {
        const transactionId = await api.db.begin(connectionId, selectedDb)
        if (!tabCache.has(tab.id)) await api.db.finish(transactionId, false)
        else patch({ transactionId })
      } else if (state.transactionId) {
        try {
          await api.db.finish(state.transactionId, commit)
          toast('success', commit ? 'COMMIT' : 'ROLLBACK')
        } finally {
          patch({ transactionId: undefined })
        }
      }
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      patch({ running: false })
    }
  }

  // ------------------------------- 渲染 -------------------------------

  return (
    <div className="sql-workspace flex h-full min-h-0 flex-col bg-background">
      {params&&<SqlParams key={params.text} scope={connectionId+':'+selectedDb} names={params.names} close={()=>setParams(undefined)} submit={bindings=>{void runSql(params.text,{offset:params.offset,bindings});setParams(undefined)}}/>}
      {tools&&<SqlTools c={completionCtxRef.current} sql={getEditorSelectionSql()||cursorStatement()?.text||state.sql} full={state.sql} close={()=>setTools(false)}/>}
      {dto&&<JavaDtoModal table={dto.st} close={()=>setDto(undefined)}/>}
      {peek&&<Modal open onClose={()=>setPeek(undefined)} title={peek.st.table+' · '+(peek.st.comment||tr('结构预览','Schema preview'))} width={680}
        footer={<><Button onClick={()=>openSource(completionCtxRef.current,peek)}>{tr('查看结构','Definition')}</Button><Button onClick={()=>openSource(completionCtxRef.current,peek,true)}>{tr('查看数据','Rows')}</Button></>}>
        <div className="max-h-[50vh]"><DataGrid columns={['Field','Type','Key','Nullable','Default','Comment']} rows={peek.st.columns.map(f=>({Field:f.name,Type:f.dataType,Key:f.primaryKey?'PK':'',Nullable:f.nullable,Default:f.defaultValue,Comment:f.comment}))} selectedIndex={peek.col?peek.st.columns.indexOf(peek.col):null}/></div>
      </Modal>}
      {env?.isProduction&&<div className="border-t-2 border-destructive bg-destructive/10 px-3 py-1 text-xs text-destructive">{env.name} · {conn?.name} / {selectedDb||conn?.config.database} · {tr('生产环境，请核对目标','Production · Verify target')}</div>}
      {/* 工具栏 */}
      <div data-expanded={toolsExpanded} className="work-toolbar sql-toolbar flex min-h-11 shrink-0 items-center gap-1.5 border-b border-border bg-panel px-2.5">
        <Select
          disabled={state.running||!!state.transactionId} className="h-7 w-[160px] text-[12px]"
          value={connectionId}
          onChange={async (e) => {
            const id = e.target.value
            if(!await discardEdits())return
            updateTabParams(tab.id, { connectionId: id, database: undefined,dbLookup:undefined })
            patch({ database: undefined,previous:undefined, results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null })
            const c = connections.find((x) => x.id === id)
            if (c && tab.title.startsWith('SQL ·')) updateTab(tab.id, { title: `SQL · ${c.name}` })
          }}
        >
          <option value="">{uiText('Common.SelectConnection')}</option>
          {dbConns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.kind})
            </option>
          ))}
        </Select>
        {state.aiGenerated && (
          <Badge color="purple" className="gap-1" title={uiText('SqlEditor.AllAiGeneratedSqlRequiresConfirmation')}>
            <Sparkles size={10} />  {uiText('Common.AiGeneratedVerifyBeforeRunning')}</Badge>
        )}
        {conn?.kind !== 'sqlite' && (
          <Select
            className="h-7 w-[150px] text-[12px]"
            value={tab.params.database ?? state.database ?? ''}
            disabled={dbLoading || state.running || !!state.transactionId}
            onChange={async (e) => {
              const database=e.target.value||undefined
              if(!await discardEdits())return
              updateTabParams(tab.id,{ database,dbLookup:undefined })
              patch({ database,results:[],previous:undefined,analysis:[],pinnedResultIdxs:[],activeIdx:0,message:null });setSelection(null)
            }}
            title={uiText('SqlEditor.DefaultDatabaseForExecutionAndAi')}
          >
            <option value="">{conn ? (conn.config.database || uiText('Common.DefaultDatabase')) : uiText('Common.Database')}</option>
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
          <Button variant="primary" size="sm" disabled={dialect === "sqlite"} icon={<Square size={12} />} onClick={() => void cancelSql()} title={dialect === "sqlite" ? uiText('SqlEditor.SqliteCannotCancelQueries') : uiText('SqlEditor.CancelRunningQuery')}>
            {dialect === "sqlite" ? uiText('Common.Running') : uiText('Common.Cancel')}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            icon={<Play size={13} />}
            onClick={() => executeFromEditor('auto')}
            title={settings.sqlLegacyRun?uiText('SqlEditor.RunSelectionOrAllSql',shortcutLabel(settings.shortcuts.executeSql)):tr('执行选中或当前语句 ','Run selection or statement ')+shortcutLabel(settings.shortcuts.executeSql)}
          >
            {uiText('Common.Run')}</Button>
        )}
        <Button variant="outline" size="sm" disabled={state.running} onClick={() => executeFromEditor('current')} title={uiText('SqlEditor.RunStatementAtCursor')}>
          {uiText('SqlEditor.Current')}</Button>
        <Button size="sm" disabled={state.running} title="Ctrl / ⌘ + Shift + Enter" onClick={()=>executeFromEditor('all')}>{tr('全部','Run all')}</Button>
        <Button size="sm" data-db-tools onClick={()=>setTools(true)} icon={<Wrench size={13}/>}>{tr('SQL 工具','SQL tools')}</Button>
        {state.transactionId?<><Button size="sm" disabled={state.running} onClick={()=>void transaction(true)}>COMMIT</Button><Button size="sm" disabled={state.running} onClick={()=>void transaction(false)}>ROLLBACK</Button></>:<Button size="sm" disabled={!connectionId||state.running} onClick={()=>void transaction()} title={tr('独立连接 · 关闭标签回滚','Dedicated connection · Roll back on tab close')}>{tr('开启事务','Begin')}</Button>}
        <Button data-db-explain variant="ghost" size="sm" icon={<ListTree size={13} />} disabled={state.running||!connectionId || !state.sql.trim()} onClick={()=>void explain()}>
          EXPLAIN
        </Button>
        <IconButton className="sql-more ml-auto" aria-expanded={toolsExpanded} active={toolsExpanded}
          title={toolsExpanded ? uiText('SqlEditor.CollapseTools') : uiText('SqlEditor.MoreToolsAiFilesHistoryAnd')} onClick={() => setToolsExpanded(!toolsExpanded)}>
          <MoreHorizontal size={17} />
        </IconButton>
        <div className="sql-ai flex flex-wrap items-center gap-0.5">
          <AiAction data-ai-sql variant="ghost" size="sm" onClick={() => openTab({ type: 'text2sql', title: uiText('Common.TextToSql'), params: { connectionId, database: tab.params.database ?? state.database } })}>
            {uiText('SqlEditor.GenerateSql')}</AiAction>
          <AiAction icon={null} variant="ghost" size="sm" loading={aiBusy === 'sql-explain'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-explain')}>
            {uiText('SqlEditor.Explain')}</AiAction>
          <AiAction icon={null} variant="ghost" size="sm" data-ai-optimize loading={aiBusy === 'sql-optimize'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-optimize')}>
            {uiText('SqlEditor.Optimize')}</AiAction>
          <AiAction icon={null} variant="ghost" size="sm" loading={aiBusy === 'sql-fix'} disabled={!state.sql.trim()} onClick={() => void runSkill('sql-fix')}>
            {uiText('SqlEditor.Fix')}</AiAction>
          <AiAction icon={null}
            variant="ghost"
            size="sm"
            loading={aiBusy === 'sql-convert'}
            disabled={!state.sql.trim()}
            onClick={() =>
              setConvertModal({
                mode: 'convert',
                targetDialect: dialect === 'mysql' ? 'postgres' : 'mysql',
                instructions: ''
              })
            }
            title={uiText('SqlEditor.ConvertSqlDialectOrRewrite')}
          >
            {uiText('SqlEditor.Convert')}</AiAction>
        </div>
        <div className="sql-files ml-auto flex items-center gap-0.5">
          {tab.params.filePath && (
            <span className="max-w-[160px] truncate px-1 font-mono text-[11px] text-muted-foreground" title={tab.params.filePath}>
              {tab.params.filePath.split(/[\\/]/).pop()}
            </span>
          )}
          <IconButton size="sm" title={uiText('SqlEditor.OpenSqlFile2')} onClick={() => void openSqlFile()}>
            <FolderOpen size={14} />
          </IconButton>
          <IconButton size="sm" title={uiText('SqlEditor.SaveFileCtrlS')} onClick={() => void saveSqlFile(false)}>
            <Save size={14} />
          </IconButton>
          <IconButton
            size="sm"
            title={uiText('SqlEditor.SaveSqlSnippet')}
            disabled={!state.sql.trim()}
            onClick={() => setFavModal({ name: '', content: effectiveSql() })}
          >
            <Star size={14} />
          </IconButton>
          <IconButton size="sm" title={uiText('SqlEditor.ClearEditor')} onClick={() => { patch({ sql: '', results: [], analysis: [], activeIdx: 0, pinnedResultIdxs: [], message: null, aiGenerated: false }); setSelectedSql(''); setSelection(null) }}>
            <Eraser size={14} />
          </IconButton>
          <IconButton size="sm" title={uiText('SqlEditor.RefreshDatabases')} onClick={() => void reloadDbs()}>
            <RefreshCw size={14} />
          </IconButton>
          <IconButton size="sm" title={uiText('SqlEditor.SqlHistory')} active={state.showHistory} onClick={() => patch({ showHistory: !state.showHistory })}>
            <History size={14} />
          </IconButton>
          <IconButton size="sm" title={uiText('SqlEditor.SqlFavoritesAndSnippets')} active={state.showFavorites} onClick={() => patch({ showFavorites: !state.showFavorites })}>
            <Star size={14} />
          </IconButton>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 编辑器 + 结果 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-[120px] flex-[4] border-b border-border bg-card">
            <CodeEditor fontScope="sql"
              value={state.sql}
              language="sql"
              onChange={(v) => patch({ sql: v, aiGenerated: v.trim() ? state.aiGenerated : false })}
              onMount={(ed) => {
                editorRef.current = ed
                if(state.view)ed.restoreViewState(state.view)
                const remember=()=>{state.view=ed.saveViewState()}
                ed.onDidChangeCursorSelection(remember);ed.onDidScrollChange(remember);ed.onDidChangeHiddenAreas(remember)
                if(activeResult?.error)markError(ed,activeResult,state.errorOffset)
                installInsight(ed,()=>completionCtxRef.current,(x,dto)=>dto?setDto(x):setPeek(x),Object.fromEntries(Object.keys(commands.current).map(k=>[k,()=>commands.current[k]?.()])))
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
                {uiText('SqlEditor.EnterSqlHereTabAcceptsSuggestions')}{shortcutLabel(settings.shortcuts.executeSql)}  {uiText('Common.Run')}</div>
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
                        {uiText('Common.Result')} {i + 1}
                        <span className="text-muted-foreground">{r.columns.length > 0 ? uiText('SqlEditor.Rows', r.rowCount) : uiText('SqlEditor.Affected', r.affectedRows ?? 0)}</span>
                        <span className="rounded bg-muted px-1 text-[10px]">{a?.kind ?? r.kind}</span>
                      </button>
                      {i !== state.activeIdx && (
                        <button
                          className={cn('mr-1 flex h-5 w-5 items-center justify-center rounded hover:bg-muted', pinned ? 'text-primary' : 'text-muted-foreground/70 hover:text-foreground')}
                          title={pinned ? uiText('SqlEditor.UnpinFromAiContext') : uiText('SqlEditor.PinForAiComparison')}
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
                {state.results.length === 0 && <span className="px-1 text-[11.5px] text-muted-foreground">{uiText('SqlEditor.Results')}</span>}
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
                        void askAiAboutTabContext(tab, uiText('SqlEditor.CompareTheseResultsIncludingColumnsRows'))
                      }}
                      title={uiText('SqlEditor.CompareAllResultsWithAi')}
                    >
                      <ArrowLeftRight size={11} />  {uiText('SqlEditor.CompareWithAi')}</button>
                  )}
                  <button
                    className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] text-foreground/85 hover:border-primary/50 hover:text-primary"
                    onClick={() => {
                      const prompt = activeResult.error
                        ? uiText('SqlEditor.DiagnoseThisSqlErrorCheckSyntax')
                        : isExplainResult(activeResult)
                          ? uiText('SqlEditor.ExplainTheExecutionPlanAccessPaths')
                          : activeResult.columns.length > 0
                            ? uiText('SqlEditor.ExplainThisResultSetDistributionsAnd')
                            : uiText('SqlEditor.ExplainTheImpactOfThisWrite')
                      void askAiAboutTabContext(tab, prompt)
                    }}
                    title={uiText('SqlEditor.ShareSqlAndResultsWithThe')}
                  >
                    <Sparkles size={13} />  {uiText('SqlEditor.Explain2')}{activeResult.error ? uiText('SqlEditor.Error') : isExplainResult(activeResult) ? uiText('SqlEditor.Plan') : uiText('Common.Result')}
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
                {state.durationMs !== undefined && state.message.kind === 'ok' && <span className="ml-auto text-muted-foreground">{uiText('Common.TotalTime')} {fmtDuration(state.durationMs)}</span>}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-hidden">
              {!activeResult ? (
                <Empty icon={<Table2 size={26} />} title={uiText('SqlEditor.NoResults')} desc={uiText('SqlEditor.RunSqlToViewResultsOr')} />
              ) : activeResult.error ? (
                <div className="flex h-full flex-col overflow-auto p-3 font-mono text-[12px] leading-relaxed text-destructive">
                  <div data-font-text="sql" data-font-scope="sql" tabIndex={0} className="selectable min-h-0 flex-1">
                    <button className="mb-1 font-semibold underline" onClick={()=>{if(editorRef.current){markError(editorRef.current,activeResult,state.errorOffset);focusEditor()}}}>✕ {activeResult.error.message}</button>
                    {activeResult.error.code && <div>{uiText('SqlEditor.ErrorCode')}{activeResult.error.code}</div>}
                    {activeResult.error.line !== undefined && <div>{uiText('SqlEditor.Line')}{activeResult.error.line}{activeResult.error.column !== undefined ? uiText('SqlEditor.Column', activeResult.error.column) : ''}</div>}
                    {activeResult.error.position !== undefined && <div>{uiText('SqlEditor.Position')}{activeResult.error.position}</div>}
                    <div className="mt-2 text-muted-foreground">{uiText('SqlEditor.Statement')}{activeResult.statement.slice(0, 1000)}</div>
                  </div>
                  <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-destructive/20 pt-2.5">
                    <AiAction variant="primary" size="xs" loading={aiBusy === 'sql-fix'} onClick={runErrorFix}>
                      {uiText('SqlEditor.FixWithAi')}</AiAction>
                    <AiAction
                      variant="outline"
                      size="xs"
                      onClick={() => void askAiAboutTabContext(tab, uiText('SqlEditor.DiagnoseThisSqlErrorCheckSyntax'))}
                    >
                      {uiText('SqlEditor.AskAi')}</AiAction>
                    <span className="font-sans text-[11px] text-muted-foreground">{uiText('SqlEditor.ReviewTheSuggestedFixInThe')}</span>
                  </div>
                </div>
              ) : activeResult.columns.length > 0 ? (
                <div className="flex h-full flex-col">
                  <div className="min-h-0 flex-1">
                    <SqlResult key={resultKey(activeResult)} c={completionCtxRef.current} inTx={!!state.transactionId} previous={state.results.find(r=>r!==activeResult&&r.columns.length>0)??state.previous} result={activeResult} selection={selection} onClick={handleCellClick} clear={()=>setSelection(null)}/>
                  </div>
                  <div className="flex h-7 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-border bg-panel px-3 text-[11.5px] text-muted-foreground">
                    <span>{activeResult.rowCount}  {uiText('Common.Rows')}</span>
                    <span>{uiText('Common.Duration')} {fmtDuration(activeResult.durationMs)}</span>
                    {activeResult.truncated && <span className="text-amber-600">{uiText('SqlEditor.Truncated')}</span>}
                    {selection && selection.rowIndices.length > 0 && (
                      <>
                        <span className="text-primary">
                          {uiText('SqlEditor.Selected')} {selection.rowIndices.length}  {uiText('Common.Rows')}{selection.rowIndices.length === 1 && selection.column ? ` · ${selection.column}` : ''}
                        </span>
                        <button className="flex shrink-0 items-center gap-1 text-primary hover:underline" onClick={() => void askAiAboutSelection(tab)}>
                          <Send size={12} />  {uiText('SqlEditor.SendSelectionToAi')}</button>
                      </>
                    )}
                    <button className="ml-auto flex shrink-0 items-center gap-1 hover:text-foreground" onClick={() => downloadText(`query-result-${Date.now()}.csv`, rowsToCsv(activeResult.columns, activeResult.rows), 'text/csv')}>
                      <Download size={12} />  {uiText('Common.ExportCsv')}</button>
                    <button className="flex shrink-0 items-center gap-1 hover:text-foreground" onClick={() => downloadText(`query-result-${Date.now()}.json`, JSON.stringify(activeResult.rows, null, 2), 'application/json')}>
                      <Download size={12} />  {uiText('Common.ExportJson')}</button>
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[13px]">
                  <div className="text-emerald-600 dark:text-emerald-400">{uiText('SqlEditor.Success')}</div>
                  <div className="text-foreground/80">{uiText('SqlEditor.Affected2')} {activeResult.affectedRows ?? 0}  {uiText('Common.Rows')}</div>
                  <div className="text-[12px] text-muted-foreground">{uiText('Common.Duration')} {fmtDuration(activeResult.durationMs)}</div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 收藏面板 */}
        {state.showFavorites && (
          <div className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold"><Star size={13} />  {uiText('SqlEditor.SqlSnippets')}</span>
              <div className="flex items-center gap-1">
                <button className="text-[11px] text-primary hover:underline" disabled={!state.sql.trim()} onClick={() => setFavModal({ name: '', content: effectiveSql() })}>
                  {uiText('SqlEditor.Favorite')}</button>
                <IconButton size="sm" title={uiText('Common.Close')} onClick={() => patch({ showFavorites: false })}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {favorites.length === 0 && <div className="p-3 text-center text-[12px] text-muted-foreground">{uiText('SqlEditor.SaveFrequentlyUsedSqlAndLoad')}</div>}
              {favorites.map((f) => (
                <div key={f.id} className="mb-1.5 rounded-lg border border-border bg-card p-2 hover:border-primary/40">
                  <div className="flex items-center gap-1.5">
                    <button
                      className="min-w-0 flex-1 truncate text-left text-[12px] font-medium hover:text-primary"
                      title={uiText('SqlEditor.LoadInEditor')}
                      onClick={() => {
                        patch({ sql: f.content, aiGenerated: false })
                        setSelectedSql('')
                        setSelection(null)
                        focusEditor()
                      }}
                    >
                      {f.name}
                    </button>
                    <IconButton size="sm" title={uiText('SqlEditor.RenameFavorite')} onClick={() => setFavModal({ id: f.id, name: f.name, content: f.content })}>
                      <Wrench size={12} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      title={uiText('Common.RemoveFavorite')}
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
              <span className="flex items-center gap-1.5 text-[12px] font-semibold"><Clock size={13} />  {uiText('SqlEditor.SqlHistory2')}</span>
              <div className="flex items-center gap-1">
                <button
                  className="text-[11px] text-muted-foreground hover:text-destructive"
                  onClick={async () => {
                    await api.db.clearSqlHistory(connectionId || undefined).catch(() => undefined)
                    void loadHistory()
                  }}
                >
                  {uiText('Common.Clear')}</button>
                <IconButton size="sm" title={uiText('Common.Close')} onClick={() => patch({ showHistory: false })}>
                  <X size={14} />
                </IconButton>
              </div>
            </div>
            <div className="p-2">
              <Select value={historyStatus} onChange={e=>setHistoryStatus(e.target.value)}><option value="">{tr('全部记录','All')}</option><option value="error">{tr('失败','Failed')}</option><option value="success">{tr('成功','Success')}</option><option value="slow">≥ 1 s</option><option value="ai">AI</option></Select>
              <input className="field-sm w-full" placeholder={uiText('SqlEditor.FilterSql')} value={historyKw} onChange={(e) => setHistoryKw(e.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {history
                .filter(h=>!historyStatus||(historyStatus==='slow'?(h.durationMs??0)>=1000:historyStatus==='ai'?h.aiGenerated:h.status===historyStatus))
                .filter((h) => !historyKw.trim() || h.sql.toLowerCase().includes(historyKw.trim().toLowerCase()))
                .map((h) => (
                  <button
                    key={h.id}
                    className="mb-1.5 block w-full rounded-lg border border-border bg-card p-2 text-left hover:border-primary/40 hover:bg-accent/60"
                    onClick={() => {
                      patch({ sql: h.sql, aiGenerated: h.aiGenerated })
                      setSelectedSql('')
                      setSelection(null)
                      focusEditor()
                    }}
                    title={uiText('SqlEditor.LoadInEditor')}
                  >
                    <div className="selectable line-clamp-3 font-mono text-[11.5px] leading-snug text-foreground/90">{h.sql}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      <span className={h.status === 'success' ? 'text-emerald-600' : 'text-destructive'}>{h.status === 'success' ? uiText('Common.Success') : uiText('Common.Failed')}</span>
                      {h.durationMs !== null && <span>{fmtDuration(h.durationMs)}</span>}
                      {h.rowsAffected !== null && <span>{h.rowsAffected}  {uiText('Common.Rows')}</span>}
                      {h.aiGenerated && <Badge color="purple" className="!py-0 !text-[9.5px]">AI</Badge>}
                      <span className="ml-auto">{fmtTime(h.createdAt).slice(5, 16)}</span>
                    </div>
                    {h.error && <div className="mt-1 truncate text-[11px] text-destructive">{h.error}</div>}
                  </button>
                ))}
              {history.length === 0 && <div className="p-3 text-center text-[12px] text-muted-foreground">{uiText('SqlEditor.NoHistory')}</div>}
            </div>
          </div>
        )}
      </div>

      {/* 收藏弹窗 */}
      <Modal
        open={!!favModal}
        onClose={() => setFavModal(null)}
        title={favModal?.id ? uiText('SqlEditor.EditFavorite') : uiText('SqlEditor.SaveSql')}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setFavModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                if (!favModal) return
                if (!favModal.name.trim()) return toast('warning', uiText('SqlEditor.EnterAName'))
                if (!favModal.content.trim()) return toast('warning', uiText('SqlEditor.SqlCannotBeEmpty'))
                try {
                  await api.favorites.save({ id: favModal.id, module: 'sql', connectionId: connectionId || null, name: favModal.name.trim(), content: favModal.content })
                  toast('success', favModal.id ? uiText('SqlEditor.FavoriteUpdated') : uiText('SqlEditor.Saved'))
                  setFavModal(null)
                  void loadFavorites()
                } catch (e) {
                  toast('error', errMsg(e))
                }
              }}
            >
              {uiText('Common.Save')}</Button>
          </>
        }
      >
        {favModal && (
          <div className="space-y-3">
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.Name')}</div>
              <input className="field-sm w-full" autoFocus placeholder={uiText('SqlEditor.OrdersInTheLastDays')} value={favModal.name} onChange={(e) => setFavModal({ ...favModal, name: e.target.value })} />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.Sql')}</div>
              <Textarea data-font-text="sql" data-font-scope="sql" rows={10} className="font-mono" value={favModal.content} onChange={(e) => setFavModal({ ...favModal, content: e.target.value })} />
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
            <Languages size={15} className="text-primary" />  {uiText('SqlEditor.ConvertSqlDialectOrRewrite')} <Badge color="gray">{uiText('SqlEditor.CurrentDialect')}{dialect}</Badge>
          </span>
        }
        width={540}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setConvertModal(null)}>{uiText('Common.Cancel')}</Button>
            <AiAction
              variant="primary"
              size="md"
              onClick={() => {
                if (!convertModal) return
                const opt = convertModal
                setConvertModal(null)
                void runSkill('sql-convert', { convert: opt })
              }}
            >
              {uiText('SqlEditor.Generate')}</AiAction>
          </>
        }
      >
        {convertModal && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-foreground/80">{uiText('Common.Mode')}</div>
              <Segmented
                size="sm"
                value={convertModal.mode}
                onChange={(v) => setConvertModal({ ...convertModal, mode: v })}
                items={[
                  { key: 'convert', label: uiText('SqlEditor.ConvertDialect'), title: uiText('SqlEditor.ConvertToAnotherSqlDialect') },
                  { key: 'rewrite', label: uiText('SqlEditor.Rewrite'), title: uiText('SqlEditor.RewriteTheQueryWithoutChangingIts') }
                ]}
              />
            </div>
            {convertModal.mode === 'convert' ? (
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.TargetDialect')}</div>
                <Select
                  className="h-8 text-[12.5px]"
                  value={convertModal.targetDialect}
                  onChange={(e) => setConvertModal({ ...convertModal, targetDialect: e.target.value as DbDialect })}
                >
                  {(['mysql', 'postgres', 'oracle', 'sqlserver', 'sqlite'] as DbDialect[]).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </Select>
                <div className="mt-1 text-[11px] text-muted-foreground">{uiText('SqlEditor.PreserveBusinessLogicAndFlagIncompatible')}</div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-panel px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                {uiText('SqlEditor.Current2')} {dialect}  {uiText('SqlEditor.KeepFiltersAndResultsUnchanged')}</div>
            )}
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.RequirementsOptional')}</div>
              <Textarea
                rows={3}
                className="font-mono text-[12px]"
                placeholder={convertModal.mode === 'convert' ? uiText('SqlEditor.EGKeepPaginationAndExplain') : uiText('SqlEditor.EGUseALeftJoin')}
                value={convertModal.instructions}
                onChange={(e) => setConvertModal({ ...convertModal, instructions: e.target.value })}
              />
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2 text-[11.5px] text-muted-foreground">
              {uiText('SqlEditor.ReviewTheResultBeforeApplyingIt')}</div>
          </div>
        )}
      </Modal>

      {/* AI 结果弹窗 */}
      <Modal
        open={!!aiModal}
        onClose={() => setAiModal(null)}
        title={
          <span className="flex items-center gap-2">
            <Sparkles size={15} className="text-primary" /> {aiModal?.title ?? 'AI'}
            {aiModal?.result?.model && <Badge color="blue">{aiModal.result.model}</Badge>}
          </span>
        }
        width={680}
        footer={
          <>
            {aiModal?.result?.model && <span className="mr-auto text-[11.5px] text-muted-foreground">{uiText('Common.Duration')} {fmtDuration(aiModal.result.durationMs)}  {uiText('SqlEditor.ReviewAiSuggestionsBeforeExecuting')}</span>}
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>
              {uiText('Common.Close')}</Button>
            {aiModal?.result && <AiResultActions
              text={aiModalApplyText || aiModal.result.text}
              retry={aiModal.retry}
              apply={proposedSql && proposedSql !== state.sql ? async () => {
                if (!(await discardEdits())) return
                patch({ sql: proposedSql, aiGenerated: true, results: [], analysis: [], activeIdx: 0,
                  pinnedResultIdxs: [], message: null, durationMs: undefined })
                setSelection(null)
                setSelectedSql('')
                toast('info', uiText('SqlEditor.ApplySqlToEditorConfirmationRequired'))
                setAiModal(null)
              } : undefined}
            />}
          </>
        }
      >
        {!aiModal?.result ? (
          <AiPending />
        ) : !aiModal.result.ok ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive">{aiModal.result.error || uiText('SqlEditor.RequestFailed')}</div>
        ) : (
          <div className="space-y-3">
            {proposedSql === null && (
              <p className="text-sm text-muted-foreground">{tr('无法唯一定位原语句，请复制建议或重新选择 SQL。', 'Select the original statement again or copy the suggestion.')}</p>
            )}
            {proposedSql && <AiChanges before={state.sql} after={proposedSql} />}
            {aiModalApplyText && (!proposedSql || proposedSql === state.sql) && (
              <pre data-font-text="sql" data-font-scope="sql" tabIndex={0} className="selectable overflow-auto rounded-lg bg-muted p-3 font-mono text-[12px]">{aiModalApplyText}</pre>
            )}
            {aiNotes ? <SimpleMarkdown text={aiNotes} /> : !aiModalApplyText && uiText('SqlEditor.EmptyResponse')}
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
          {hasDanger ? uiText('SqlEditor.ConfirmRiskyOperation') : hasAi ? uiText('SqlEditor.ConfirmAiGeneratedSql') : uiText('SqlEditor.ConfirmSqlExecution')}
          {hasAi && <Badge color="purple">{uiText('Common.AiGenerated')}</Badge>}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" size="md" onClick={onCancel}>
            {uiText('Common.Cancel')}</Button>
          <Button variant={hasDanger ? 'danger' : 'primary'} size="md" disabled={blocked} onClick={onConfirm}>
            {hasDanger ? uiText('SqlEditor.IUnderstandTheRiskRun') : uiText('SqlEditor.ConfirmExecution')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {isProd && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/8 px-3 py-2 text-[12.5px] font-medium text-destructive">
            <ShieldAlert size={15} />
            {uiText('SqlEditor.ProductionEnvironment')}{env ? `（${env.name}）` : ''}{uiText('SqlEditor.ThisAffectsProductionDataReviewEach')}</div>
        )}
        <div className="text-[12.5px] text-muted-foreground">{uiText('SqlEditor.TheFollowing')} {items.length}  {uiText('SqlEditor.StatementsRequireYourApproval')}</div>
        <div className="space-y-2">
          {items.map((c) => (
            <div key={c.index} className={cn('rounded-lg border p-3', c.doubleConfirm ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-panel')}>
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <Badge color={c.doubleConfirm ? 'red' : 'amber'}>{c.doubleConfirm ? uiText('SqlEditor.HighRiskConfirmAgain') : uiText('Common.Confirm')}</Badge>
                <Badge color="blue">{c.kind}</Badge>
                {c.crossDatabase && <Badge color="purple">{uiText('SqlEditor.CrossDatabase')}</Badge>}
                {c.targets.length > 0 && <span className="text-[11.5px] text-muted-foreground">{uiText('SqlEditor.Target')}{c.targets.join(', ')}</span>}
              </div>
              <pre data-font-text="sql" data-font-scope="sql" tabIndex={0} className="selectable max-h-[120px] overflow-auto rounded bg-card p-2 font-mono text-[12px] leading-relaxed">{c.statement}</pre>
              <div className="mt-1.5 text-[12px] text-amber-700 dark:text-amber-400">{uiText('SqlEditor.Risk')}{c.reason}</div>
            </div>
          ))}
        </div>
        {hasDanger && <Checkbox checked={checked} onChange={setChecked} label={uiText('SqlEditor.IHaveReviewedTheImpactAnd')} />}
        {needType !== '' && (
          <div>
            <div className="mb-1 text-[12px] text-muted-foreground">
              {uiText('ui.Type')} <span className="font-mono font-semibold text-destructive">{needType}</span>  {uiText('SqlEditor.ToConfirm')}</div>
            <input autoFocus className="field field-mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={needType} />
          </div>
        )}
      </div>
    </Modal>
  )
}

export { Textarea }