import {GeneratedReview} from './semantic/Rules'
import {tr} from '../lib/dbText'
import { AiAction } from '../components/AiAction'
import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BookOpen, CheckCircle2, Copy, Database, FileCode2, Play, Sparkles, Wand2 } from 'lucide-react'
import type { WorkspaceTab, SchemaContext } from '@shared/types'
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
  schema: SchemaContext | null
  schemaRevision: number
  schemaLoading: boolean
  showSchema: boolean
  result: { context?:SchemaContext; ok: boolean; text?: string; sql?: string; explanation?: string; error?: string; durationMs?: number; model?: string } | null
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
      schemaRevision: 0,
      showSchema: false,
      result: null,
      history: []
    }
    cache.set(tab.id, c)
  }
  return c
}

const unsubscribe = useApp.subscribe(({ tabs }, prev) => {
  if (tabs === prev.tabs) return
  const open = new Set(tabs.map(t => t.id))
  for (const id of cache.keys()) if (!open.has(id)) cache.delete(id)
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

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

  const database = state.database ?? tab.params.database
  const invalidatePreview = (changes: Partial<Text2SqlCache>) => {
    patch({ ...changes, schemaRevision: state.schemaRevision + 1, schema: null, schemaLoading: false, showSchema: false })
  }
  const loadSchema = async () => {
    if (!state.connectionId) return
    const revision = ++state.schemaRevision
    patch({ schemaLoading: true })
    try {
      const sc = await api.db.schemaContext(state.connectionId, database, state.question.trim())
      if (revision === state.schemaRevision) patch({ schema: sc })
    } catch (e) {
      if (revision !== state.schemaRevision) return
      toast('error', uiText('Text2Sql.CannotLoadSchema') + errMsg(e))
      patch({ schema: null })
    } finally {
      if (revision === state.schemaRevision) patch({ schemaLoading: false })
    }
  }

  useEffect(() => {
    let active = true
    setDbs([])
    if (state.connectionId && conn?.kind !== 'sqlite') {
      api.db.listDatabases(state.connectionId).then(list => { if (active) setDbs(list) }).catch(() => {})
    }
    return () => { active = false }
  }, [state.connectionId, conn?.kind])

  const generate = async (): Promise<void> => {
    if (state.loading) return
    const q = state.question.trim()
    if (!q) return toast('warning', uiText('Text2Sql.EnterAQuestion'))
    if (!state.connectionId) return toast('warning', uiText('Common.SelectADatabaseConnection'))
    const revision = ++state.schemaRevision
    patch({ loading: true, result: null, schemaLoading: false })
    try {
      const res = await api.ai.skill({ skill: 'text2sql', messages: [], skillParams: { connectionId: state.connectionId, database: state.database ?? tab.params.database, question: q } })
      const context = res.data?.schemaContext as SchemaContext | undefined
      if (revision === state.schemaRevision && context) patch({ schema: context })
      const sql = typeof res.data?.sql === 'string' ? res.data.sql : ''
      const explanation = typeof res.data?.explanation === 'string' ? res.data.explanation : ''
      patch({
        loading: false,
        result: res.ok ? { ok: true,context:context??undefined, sql, explanation, text: res.text, durationMs: res.durationMs, model: res.model } : { ok: false, error: res.error || uiText('Text2Sql.GenerationFailed') }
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
      title: uiText('Text2Sql.SqlAi'),
      dedupeKey: 'sql:ai-generated',
      params: {
        connectionId: state.connectionId,
        database: state.database ?? tab.params.database,
        sql,
        aiGenerated: true,
        nonce: Date.now()
      }
    })
    if (autoRun) toast('info', uiText('Text2Sql.ReviewTheSqlInTheEditor'))
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Wand2 size={15} className="text-primary" />
        <span className="text-[13px] font-semibold">{uiText('Common.TextToSql')}</span>
        <Badge color="purple">{uiText('Common.AiGeneratedVerifyBeforeRunning')}</Badge>
        <div className="ml-auto flex items-center gap-1.5">
          <Select className="h-7 w-[180px] text-[12px]" disabled={state.loading} value={state.connectionId} onChange={(e) => { invalidatePreview({ connectionId: e.target.value, database: undefined, result: null, history: [] }); updateTabParams(tab.id, { connectionId: e.target.value, database: undefined }) }}>
            <option value="">{uiText('Common.SelectConnection')}</option>
            {dbConns.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>
            ))}
          </Select>
          {conn && conn.kind !== 'sqlite' && (
            <Select className="h-7 w-[140px] text-[12px]" disabled={state.loading} value={database ?? ''} onChange={(e) => { invalidatePreview({ database: e.target.value || undefined, result: null, history: [] }); updateTabParams(tab.id, { database: e.target.value || undefined }) }}>
              <option value="">{conn.config.database || uiText('Common.DefaultDatabase')}</option>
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
              <span className="text-[12.5px] font-medium">{uiText('Text2Sql.SchemaAware')}</span>
              {state.schemaLoading ? (
                <span className="flex items-center gap-1 text-[12px] text-muted-foreground"><Spinner size={11} />  {uiText('Common.LoadingSchema')}</span>
              ) : state.schema ? (
                <span className="text-[12px] text-muted-foreground">
                  {uiText('Text2Sql.Loaded')} {state.schema.tableCount}  {uiText('Text2Sql.Tables')}{state.schema.dialect}）
                  {state.schema.semanticTableCount ? uiText('Text2Sql.SemanticDefinitionsEnabledForTables', state.schema.semanticTableCount) : ''}
                  {state.schema.relationCount ? uiText('Text2Sql.Relations', state.schema.relationCount) : ''}
                  {uiText('Text2Sql.UsedAsReadOnlyContext')}</span>
              ) : (
                <span className="text-[12px] text-muted-foreground">{state.connectionId ? uiText('Text2Sql.SchemaOnDemand') : uiText('Common.NoConnectionSelected')}</span>
              )}
              <div className="ml-auto flex items-center gap-1">
                {state.connectionId && (
                  <button data-schema-preview className="text-[11.5px] text-primary hover:underline" disabled={state.loading || state.schemaLoading} onClick={() => {
                    const showSchema = !state.showSchema
                    patch({ showSchema })
                    if (showSchema && !state.schema) void loadSchema()
                  }}>
                    {state.showSchema ? uiText('Text2Sql.HideSchema') : uiText('Text2Sql.PreviewSchema')}
                  </button>
                )}
                <Button variant="outline" size="xs" icon={<BookOpen size={11} />} disabled={!state.connectionId} data-sem-settings onClick={() => setSemanticOpen(true)}>
                  {uiText('Text2Sql.SemanticSettings')}</Button>
                <IconButton size="sm" title={uiText('Text2Sql.ReloadSchema')} disabled={!state.connectionId || state.loading || state.schemaLoading} onClick={() => void loadSchema()}>
                  <Sparkles size={13} />
                </IconButton>
              </div>
            </div>
            {state.schema?.evidence?.some(x=>x.matches.length||x.rules.length)&&<div className="mt-2 flex flex-wrap gap-1" data-sem-evidence>
              {state.schema.evidence.filter(x=>x.matches.length||x.rules.length).map(x=><span key={x.table} className="rounded-md bg-primary/10 px-2 py-1 text-xs text-primary"><strong>{x.table}</strong> · {[...x.matches,...x.rules].join(' · ')}</span>)}
            </div>}
            {state.showSchema && state.schema && (
              <pre data-schema-content className="selectable mt-2 max-h-[220px] overflow-auto rounded-lg bg-muted/60 p-2.5 font-mono text-[11.5px] leading-relaxed">{state.schema.text}</pre>
            )}
          </div>

          {/* 输入 */}
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="mb-1.5 text-[12.5px] font-medium">{uiText('Text2Sql.DescribeTheDataYouWantTo')}</div>
            <textarea data-sql-question
              className="field h-[92px] resize-none py-2 leading-relaxed"
              placeholder={uiText('Text2Sql.ShowDailyOrderCountsAndTotals')}
              value={state.question}
              onChange={(e) => invalidatePreview({ question: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void generate()
                }
              }}
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11.5px] text-muted-foreground">{uiText('Text2Sql.CtrlEnterToGenerateSharesSchema')}</span>
              <AiAction variant="primary" size="md" loading={state.loading} disabled={!state.question.trim() || !state.connectionId} onClick={() => void generate()}>
                {uiText(state.result ? 'AI.regenerate' : 'Text2Sql.GenerateSql')}</AiAction>
            </div>
          </div>

          {/* 结果 */}
          {state.loading && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-card py-10 text-[13px] text-muted-foreground">
              <Spinner size={16} />  {uiText('Text2Sql.GeneratingSqlFromSchema')}</div>
          )}
          {state.result && !state.loading && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border bg-panel px-3 py-2">
                <div className="flex items-center gap-2 text-[12.5px] font-medium">
                  {state.result.ok ? <CheckCircle2 size={14} className="text-emerald-600" /> : <AlertTriangle size={14} className="text-destructive" />}
                  {uiText('Text2Sql.Result')} {state.result.model && <Badge color="blue">{state.result.model}</Badge>}
                  {state.result.durationMs !== undefined && <span className="text-[11.5px] font-normal text-muted-foreground">{fmtDuration(state.result.durationMs)}</span>}
                </div>
                {state.result.ok && state.result.sql && (
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" icon={<Copy size={12} />} onClick={async () => { await copyText(state.result?.sql ?? ''); toast('success', uiText('Text2Sql.SqlCopied')) }}>
                      {uiText('Common.Copy')}</Button>
                    <Button size="xs" variant="outline" icon={<FileCode2 size={12} />} onClick={() => openInEditor(state.result?.sql ?? '')}>
                      {uiText('Common.OpenInSqlEditor')}</Button>
                    <Button size="xs" variant="primary" icon={<Play size={12} />} onClick={() => openInEditor(state.result?.sql ?? '', true)}>
                      {uiText('Text2Sql.OpenInEditor')}</Button>
                  </div>
                )}
              </div>
              {state.result.ok ? (
                <div>
                  {state.result.sql ? (
                    <div className="bg-[#0f172a]">
                      <CodeEditor fontScope="sql" value={state.result.sql} language="sql" height={Math.min(320, Math.max(96, state.result.sql.split('\n').length * 20 + 28))} options={{ readOnly: true, lineNumbers: 'on', glyphMargin: false, folding: false }} />
                    </div>
                  ) : (
                    <pre className="selectable whitespace-pre-wrap p-3 font-mono text-[12px]">{state.result.text}</pre>
                  )}
                  {state.result.sql&&state.result.context&&<>
                    <GeneratedReview id={state.connectionId} database={database} sql={state.result.sql} dialect={state.result.context.dialect} version={state.result.context.version}/>
                    <details className="selectable border-t border-border p-3 text-xs">
                      <summary className="cursor-pointer">{tr('生成依据','Generation context')} · {state.result.context.version?fmtTime(state.result.context.version):state.result.context.dialect}</summary>
                      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap">{state.result.context.text}</pre>
                    </details>
                  </>}
                  {state.result.sql && state.result.explanation && (
                    <div className="border-t border-border p-3 text-[12.5px] leading-relaxed">
                      <div className="mb-1 text-[11.5px] font-medium text-muted-foreground">{uiText('Common.Description')}</div>
                      {state.result.explanation}
                    </div>
                  )}
                  <div className="flex items-start gap-2 border-t border-border bg-amber-500/8 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">
                    <AlertTriangle size={13} className="mt-[2px] shrink-0" />
                    {uiText('Text2Sql.ReviewGeneratedSqlForCorrectnessBefore')}</div>
                </div>
              ) : (
                <div className="p-3 text-[12.5px] text-destructive">{state.result.error}</div>
              )}
            </div>
          )}

          {/* 历史 */}
          {state.history.length > 0 && (
            <div>
              <div className="mb-1.5 text-[12.5px] font-semibold">{uiText('Text2Sql.SessionHistory')}</div>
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
            <Empty icon={<Wand2 size={28} />} title={uiText('Text2Sql.TurnAQuestionIntoSql')} desc={uiText('Text2Sql.SelectADatabaseAndDescribeYour')} />
          )}
        </div>
      </div>

      <SemanticLayerModal
        open={semanticOpen}
        connectionId={state.connectionId}
        database={state.database ?? tab.params.database}
        onClose={() => setSemanticOpen(false)}
        onSaved={() => { invalidatePreview({}); void loadSchema() }}
      />
    </div>
  )
}