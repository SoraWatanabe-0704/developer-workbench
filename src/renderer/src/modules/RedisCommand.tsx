import { notesForDraft } from '../lib/aiReview'
import { AiAction, AiPending, AiChanges, AiResultActions } from '../components/AiAction'
import { uiText } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, FileCode2, Clock, Eraser, Play, ShieldAlert, Sparkles, Terminal } from 'lucide-react'
import type { RedisCommandResult, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtDuration, fmtTime } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Modal } from '../components/ui'
import { SimpleMarkdown } from '../components/AiPanel'
import { CodeEditor } from '../components/CodeEditor'
import { useWorkspaceContext } from '../store/contextStore'
import { askAiAboutTabContext } from '../lib/aiActions'

const QUICK = ['PING', 'INFO server', 'DBSIZE', 'SCAN 0 COUNT 20', 'KEYS *', 'GET ', 'HSET ', 'TTL ']

export function RedisCommand({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const connectionId = tab.params.connectionId ?? ''
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const conn = connections.find((c) => c.id === connectionId)
  const [input, setInput] = useState(tab.params.sql||'')
  const [results, setResults] = useState<RedisCommandResult[]>([])
  const [running, setRunning] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const [aiModal, setAiModal] = useState<{ mode: 'generate' | 'explain'; loading: boolean; text?: string; command?: string; error?: string } | null>(null)
  const [aiQuestion, setAiQuestion] = useState('')
  const [scriptOpen, setScriptOpen] = useState(false)
  const [scriptState, setScriptState] = useState({
    goal: '',
    keysHint: '',
    argvHint: '',
    script: '',
    keys: '',
    argv: '',
    explanation: '',
    loading: false,
    executing: false,
    fixing: false,
    error: '',
    execError: ''
  })
  const [proposal, setProposal] = useState<Pick<typeof scriptState, 'script' | 'keys' | 'argv' | 'explanation'> | null>(null)
  const scriptPreview = (draft: Pick<typeof scriptState, 'script' | 'keys' | 'argv'>) =>
    `KEYS: ${draft.keys}\nARGV: ${draft.argv}\n\n${draft.script}`
  const patchScript = (p: Partial<typeof scriptState>): void => setScriptState((s) => ({ ...s, ...p }))
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // 发布命令控制台快照：输入命令 + 最近执行结果 + Lua 脚本弹窗状态
  useEffect(() => {
    if (!connectionId) return
    useWorkspaceContext.getState().publish({
      kind: 'redis-command',
      tabId: tab.id,
      connectionId,
      connectionName: conn?.name,
      host: conn?.config.host,
      port: conn?.config.port,
      db: conn?.config.db,
      input,
      results,
      script:
        scriptOpen || scriptState.script.trim() || scriptState.keys.trim() || scriptState.argv.trim()
          ? {
              script: scriptState.script,
              keys: scriptState.keys,
              argv: scriptState.argv,
              execError: scriptState.execError || undefined,
              explanation: scriptState.explanation || undefined
            }
          : null
    })
  }, [
    tab.id,
    connectionId,
    conn?.name,
    conn?.config.host,
    conn?.config.port,
    conn?.config.db,
    input,
    results,
    scriptOpen,
    scriptState.script,
    scriptState.keys,
    scriptState.argv,
    scriptState.execError,
    scriptState.explanation
  ])

  useEffect(() => {
    void api.db
      .commandHistory('redis', connectionId || null, 100)
      .then((list) => setHistory([...new Set(list.map((l) => l.command))].reverse()))
      .catch(() => undefined)
  }, [connectionId])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [results])

  const execute = async (raw?: string, confirmed = false): Promise<void> => {
    const cmd = (raw ?? input).trim()
    if (!cmd || !connectionId) return
    setRunning(true)
    try {
      const res = await api.redis.executeCommand(connectionId, cmd, confirmed, false)
      if (res.needsConfirm && !confirmed) {
        setRunning(false)
        const ok = await confirm({
          title: uiText('RedisCommand.ConfirmRiskyRedisCommand'),
          message: uiText('RedisCommand.CommandRisk', cmd, res.confirmReason || uiText('RedisCommand.ThisCommandMayAffectLargeAmounts')),
          tone: 'danger',
          confirmLabel: uiText('RedisCommand.IUnderstandRun'),
          requireCheck: uiText('RedisCommand.IHaveCheckedTheImpactAnd')
        })
        if (!ok) {
          setResults((r) => [...r, { ...res, ok: false, value: null, formatted: uiText('RedisCommand.Canceled'), needsConfirm: false }])
          return
        }
        const res2 = await api.redis.executeCommand(connectionId, cmd, true, false)
        setResults((r) => [...r, res2])
        setInput('')
        setHistory((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 200))
        setHistIdx(-1)
        return
      }
      setResults((r) => [...r, res])
      if (!res.needsConfirm) {
        setInput('')
        setHistory((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 200))
        setHistIdx(-1)
      }
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setRunning(false)
    }
  }

  const runAi = async (mode: 'generate' | 'explain'): Promise<void> => {
    if (mode === 'generate' && !aiQuestion.trim()) return
    const latest = results[results.length - 1]
    const cmd = input.trim() || latest?.command.trim() || ''
    if (mode === 'explain' && !cmd) return toast('warning', uiText('RedisCommand.EnterOrRunACommandTo'))
    const useLatestResult = !!latest && (!input.trim() || latest.command.trim() === input.trim())
    const resultText = useLatestResult ? (latest!.ok ? latest!.formatted : latest!.error || latest!.formatted || '') : ''
    const request = {mode, loading: true}
    setAiModal(request)
    const finish = (result: NonNullable<typeof aiModal>) =>
      setAiModal(current => current === request ? result : current)
    try {
      const res =
        mode === 'generate'
          ? await api.ai.skill({ skill: 'redis-generate', messages: [], skillParams: { goal: aiQuestion.trim() } })
          : await api.ai.skill({
              skill: 'redis-explain',
              messages: [],
              skillParams: { command: cmd, result: resultText ? resultText.slice(0, 8000) : undefined }
            })
      if (!res.ok) {
        finish({ mode, loading: false, error: res.error || uiText('Common.AiRequestFailed') })
        return
      }
      finish({ mode, loading: false, text: res.text, command: typeof res.data?.command === 'string' ? res.data.command : undefined })
    } catch (e) {
      finish({ mode, loading: false, error: errMsg(e) })
    }
  }

  const generateScript = async (): Promise<void> => {
    const goal = scriptState.goal.trim()
    if (!goal) return toast('warning', uiText('RedisCommand.DescribeWhatTheScriptShouldDo'))
    patchScript({ loading: true, error: '' })
    try {
      const res = await api.ai.skill({
        skill: 'redis-script-generate',
        messages: [],
        skillParams: { goal, keysHint: scriptState.keysHint.trim(), argvHint: scriptState.argvHint.trim() }
      })
      if (!res.ok) {
        patchScript({ loading: false, error: res.error || uiText('Common.AiRequestFailed') })
        return
      }
      const d = res.data ?? {}
      const script = typeof d.script === 'string' ? d.script : ''
      const keys = Array.isArray(d.keys) ? (d.keys as string[]).join(', ') : ''
      const argv = Array.isArray(d.argv) ? (d.argv as string[]).join(', ') : ''
      if (!script.trim()) throw Error(res.text || uiText('RedisCommand.EmptyScript'))
      patchScript({loading: false})
      setProposal({ script, keys: keys || scriptState.keys, argv: argv || scriptState.argv, explanation: typeof d.explanation === 'string' ? d.explanation : res.text || '' })
    } catch (e) {
      patchScript({ loading: false, error: errMsg(e) })
    }
  }

  const splitArgs = (raw: string): string[] => raw.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)

  const executeScript = async (): Promise<void> => {
    const script = scriptState.script.trim()
    if (!script) return toast('warning', uiText('RedisCommand.EmptyScript'))
    const keys = splitArgs(scriptState.keys)
    const args = splitArgs(scriptState.argv)
    patchScript({ executing: true, execError: '' })
    try {
      const first = await api.redis.executeScript(connectionId, script, keys, args, false, true)
      if (first.needsConfirm) {
        const ok = await confirm({
          title: uiText('RedisCommand.ConfirmRedisLuaExecution'),
          message: uiText('RedisCommand.ScriptLengthKeysArgvRisk', script.length, keys.join(', ') || uiText('RedisCommand.None'), args.join(', ') || uiText('RedisCommand.None'), first.confirmReason || uiText('RedisCommand.RedisLuaScriptsRunAtomicallyAnd')),
          tone: 'danger',
          confirmLabel: uiText('RedisCommand.IUnderstandRunScript'),
          requireCheck: uiText('RedisCommand.ICheckedTheScriptAndParameters')
        })
        if (!ok) {
          patchScript({ executing: false })
          return
        }
        const second = await api.redis.executeScript(connectionId, script, keys, args, true, true)
        setResults((r) => [...r, second])
        if (second.ok) {
          setScriptOpen(false)
          patchScript({ executing: false, execError: '' })
        } else {
          patchScript({ executing: false, execError: second.error || uiText('RedisCommand.ExecutionFailed') })
        }
        return
      }
      setResults((r) => [...r, first])
      patchScript({ executing: false, execError: first.ok ? '' : first.error || uiText('RedisCommand.ExecutionFailed') })
      if (first.ok) setScriptOpen(false)
    } catch (e) {
      patchScript({ executing: false, execError: errMsg(e) })
    }
  }

  const fixScript = async (): Promise<void> => {
    if (!scriptState.script.trim()) return
    patchScript({ fixing: true, error: '' })
    try {
      const res = await api.ai.skill({
        skill: 'redis-script-fix',
        messages: [],
        skillParams: { script: scriptState.script, error: scriptState.execError || scriptState.error }
      })
      if (!res.ok) {
        patchScript({ fixing: false, error: res.error || uiText('RedisCommand.AiFixFailed') })
        return
      }
      const d = res.data ?? {}
      const script = typeof d.script === 'string' && d.script ? d.script : scriptState.script
      const keys = Array.isArray(d.keys) && (d.keys as string[]).length ? (d.keys as string[]).join(', ') : scriptState.keys
      const argv = Array.isArray(d.argv) && (d.argv as string[]).length ? (d.argv as string[]).join(', ') : scriptState.argv
      patchScript({ fixing: false })
      setProposal({script, keys, argv, explanation: typeof d.explanation === 'string' ? d.explanation : res.text || scriptState.explanation})
    } catch (e) {
      patchScript({ fixing: false, error: errMsg(e) })
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Terminal size={14} className="text-red-500" />
        <span className="text-[13px] font-semibold">{uiText('RedisCommand.RedisConsole')}</span>
        <Badge color="gray">{conn?.name ?? uiText('Common.NoConnectionSelected')} · {conn?.config.host}:{conn?.config.port}</Badge>
        <div className="ml-auto flex items-center gap-1">
          <AiAction variant="ghost" size="sm" onClick={() => runAi('explain')} title={uiText('RedisCommand.ExplainACommandOrItsLatest')}>
            {uiText('AI.explainCommand')}</AiAction>
          <AiAction variant="ghost" size="sm" data-ai-redis onClick={() => setAiModal({ mode: 'generate', loading: false })}>
            {uiText('RedisCommand.GenerateCommand')}</AiAction>
          <AiAction variant="ghost" size="sm" onClick={() => setScriptOpen(true)} title={uiText('RedisCommand.DescribeATaskToGenerateLua')}>
            {uiText('RedisCommand.GenerateLua')}</AiAction>
          <IconButton size="sm" title={uiText('RedisCommand.ClearOutput')} onClick={() => setResults([])}>
            <Eraser size={14} />
          </IconButton>
        </div>
      </div>

      <div className="shrink-0 border-b border-border px-3 py-2">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <Clock size={11} />  {uiText('RedisCommand.History')} <select
            className="field-sm h-6 w-[220px] text-[11.5px]"
            value=""
            onChange={(e) => {
              if (e.target.value) {
                setInput(e.target.value)
                inputRef.current?.focus()
              }
            }}
          >
            <option value="">{uiText('RedisCommand.SelectCommand')}</option>
            {history.map((h) => (
              <option key={h} value={h}>{h}</option>
            ))}
          </select>
          <span className="ml-2">{uiText('RedisCommand.QuickActions')}</span>
          {QUICK.slice(0, 5).map((q) => (
            <button key={q} className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] hover:border-primary/50" onClick={() => setInput(q)}>
              {q.trim()}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span data-font-text="redis" className="shrink-0 text-red-500">redis&gt;</span>
          <datalist id={'redis-hints-'+tab.id}>{[...new Set([...QUICK,'HGETALL ','GET ','XINFO GROUPS ','MEMORY USAGE ','ZRANGE ','LRANGE ',...history.slice(0,30)])].map(k=><option key={k} value={k}/>)}</datalist>
          <input list={'redis-hints-'+tab.id}
            data-font-text="redis" data-font-scope="redis"
            ref={inputRef}
            className="field field-mono flex-1"
            placeholder={uiText('RedisCommand.EnterARedisCommandEG')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void execute()
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                const next = Math.min(history.length - 1, histIdx + 1)
                if (history[next]) {
                  setHistIdx(next)
                  setInput(history[next])
                }
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                const next = Math.max(-1, histIdx - 1)
                setHistIdx(next)
                setInput(next >= 0 ? history[next] ?? '' : '')
              }
            }}
          />
          <Button variant="primary" size="sm" loading={running} icon={<Play size={12} />} disabled={!input.trim()} onClick={() => void execute()}>
            {uiText('Common.Run')}</Button>
        </div>
      </div>

      <div data-font-scope="redis" tabIndex={0} ref={scrollRef} className="selectable min-h-0 flex-1 overflow-y-auto p-3">
        {results.length === 0 ? (
          <Empty icon={<Terminal size={26} />} title={uiText('RedisCommand.PressEnterToRun')} desc={uiText('RedisCommand.RunRedisCommandsSuchAsPing')} />
        ) : (
          <div className="space-y-2">
            {results.map((r) => (
              <div key={r.id} className={cn('rounded-lg border bg-card', r.ok ? 'border-border' : r.needsConfirm ? 'border-amber-500/40' : 'border-destructive/30')}>
                <div className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-[12px]">
                  <span className="text-red-500">›</span>
                  <span data-font-text="redis" className="min-w-0 flex-1 truncate">{r.command}</span>
                  {r.blocked && <Badge color="red">{uiText('RedisCommand.Blocked')}</Badge>}
                  {r.needsConfirm && <Badge color="amber">{uiText('Common.Confirm')}</Badge>}
                  {r.ok ? <Badge color="green">{uiText('Common.Success')}</Badge> : <Badge color="red">{uiText('Common.Failed')}</Badge>}
                  {r.type && <Badge color="gray">{r.type}</Badge>}
                  <span className="text-[11px] text-muted-foreground">{fmtDuration(r.durationMs)}</span>
                  <span className="text-[10.5px] text-muted-foreground">{fmtTime(r.id.includes('_') ? Date.now() : Date.now()).slice(11, 19)}</span>
                </div>
                <pre data-font-text="redis" className={cn('max-h-[260px] overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[12px] leading-relaxed', r.ok ? 'text-foreground/90' : 'text-destructive')}>
                  {r.blocked ? uiText('RedisCommand.Blocked2', r.blockReason || r.error || '') : r.needsConfirm ? uiText('RedisCommand.Confirm2', r.confirmReason || '') : r.ok ? r.formatted || '(empty)' : `${r.error || r.formatted || uiText('RedisCommand.Failed')}`}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-panel px-3 text-[11px] text-muted-foreground">
        <ShieldAlert size={12} />  {uiText('RedisCommand.HighRiskCommandsRequireConfirmationCheck')}</div>

      {/* AI Lua 脚本弹窗 */}
      <Modal
        open={scriptOpen}
        onClose={() => setScriptOpen(false)}
        title={<span className="flex items-center gap-2"><FileCode2 size={15} className="text-primary" />  {uiText('RedisCommand.GenerateRedisLuaScript')}</span>}
        width={760}
        footer={<Button variant="ghost" size="md" onClick={() => setScriptOpen(false)}>{uiText('Common.Close')}</Button>}
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-panel p-2.5">
            <div className="mb-1.5 text-[12px] font-medium">{uiText('RedisCommand.Goal')}</div>
            <textarea
              className="field h-[72px] resize-none py-2"
              placeholder={uiText('RedisCommand.EGUpdateLastLoginOn')}
              value={scriptState.goal}
              onChange={(e) => patchScript({ goal: e.target.value })}
            />
            {!scriptState.script && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input className="field-sm font-mono text-[11.5px]" placeholder={uiText('RedisCommand.KeysOptionalCommaSeparated')} value={scriptState.keysHint} onChange={(e) => patchScript({ keysHint: e.target.value })} />
                <input className="field-sm font-mono text-[11.5px]" placeholder={uiText('RedisCommand.ArgvOptionalCommaSeparated')} value={scriptState.argvHint} onChange={(e) => patchScript({ argvHint: e.target.value })} />
              </div>
            )}
          </div>
          {scriptState.error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 p-2.5 text-[12px] text-destructive"><AlertTriangle size={13} className="mt-[2px]" /> {scriptState.error}</div>
          )}
          {scriptState.loading || scriptState.fixing ? <AiPending /> : proposal ? (
            <div className="space-y-3">
              <AiChanges before={scriptPreview(scriptState)} after={scriptPreview(proposal)} />
              {scriptPreview(scriptState) === scriptPreview(proposal) && <pre>{proposal.script}</pre>}
              {proposal.explanation && <SimpleMarkdown text={notesForDraft(proposal.explanation, proposal.script)} />}
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" onClick={() => setProposal(null)}>{uiText('Common.Cancel')}</Button>
                <AiResultActions text={proposal.script} retry={scriptState.execError ? fixScript : generateScript}
                  apply={() => { patchScript({...proposal, execError: '', error: ''}); setProposal(null) }} />
              </div>
            </div>
          ) : scriptState.script ? (
            <>
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-between border-b border-border bg-panel px-2.5 py-1 text-[11px] text-muted-foreground">
                  <span>{uiText('RedisCommand.LuaScriptEditable')}</span>
                  <span>{scriptState.script.split('\n').length}  {uiText('Common.Rows')}</span>
                </div>
                <CodeEditor fontScope="redis" value={scriptState.script} onChange={(v) => patchScript({ script: v })} language="lua" height={230} options={{ minimap: { enabled: false }, lineNumbers: 'on', folding: false }} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('RedisCommand.KeysInOrderSeparatedByCommas')}</div>
                  <input className="field-sm font-mono text-[11.5px]" placeholder="user:1, user:2" value={scriptState.keys} onChange={(e) => patchScript({ keys: e.target.value })} />
                </div>
                <div>
                  <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('RedisCommand.ArgvInOrderSeparatedByCommas')}</div>
                  <input className="field-sm font-mono text-[11.5px]" placeholder="arg1, arg2" value={scriptState.argv} onChange={(e) => patchScript({ argv: e.target.value })} />
                </div>
              </div>
              {scriptState.execError && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-2.5">
                  <div className="text-[12px] text-destructive whitespace-pre-wrap">{uiText('Common.ExecutionFailed')}{scriptState.execError}</div>
                  <AiAction variant="outline" size="xs" className="mt-2" loading={scriptState.fixing} onClick={() => void fixScript()}>
                    {uiText('RedisCommand.FixScriptWithAi')}</AiAction>
                </div>
              )}
              {scriptState.explanation && (
                <details className="rounded-lg border border-border bg-panel p-2.5" open={!scriptState.script ? true : undefined}>
                  <summary className="cursor-pointer text-[11.5px] text-muted-foreground">{uiText('Common.AiNotesAndRisks')}</summary>
                  <div className="mt-1"><SimpleMarkdown text={scriptState.explanation} /></div>
                </details>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted-foreground">{uiText('RedisCommand.EvalRequiresConfirmationCheckTheOrder')}</span>
                <div className="flex items-center gap-2">
                  <AiAction
                    variant="outline"
                    size="sm"
                    onClick={() => void askAiAboutTabContext(tab, uiText('RedisCommand.ExplainThisRedisLuaScriptIts'))}
                    title={uiText('RedisCommand.ShareLuaKeysArgvAndErrors')}
                  >
                    {uiText('RedisCommand.ExplainScript')}</AiAction>
                  <AiResultActions text={scriptState.script} retry={generateScript} busy={scriptState.executing} />
                  <Button variant="primary" size="sm" icon={<Play size={12} />} loading={scriptState.executing} disabled={!scriptState.script.trim()} onClick={() => void executeScript()}>
                    {uiText('RedisCommand.RunScript')}</Button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex justify-end">
              <AiAction variant="primary" size="md" disabled={!scriptState.goal.trim()} onClick={() => void generateScript()}>
                {uiText('RedisCommand.GenerateLua2')}</AiAction>
            </div>
          )}
        </div>
      </Modal>

      {/* AI 弹窗 */}
      <Modal
        open={!!aiModal}
        onClose={() => setAiModal(null)}
        title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-primary" /> {aiModal?.mode === 'generate' ? uiText('RedisCommand.GenerateRedisCommand') : uiText('RedisCommand.ExplainRedisCommand')}</span>}
        width={600}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>{uiText('Common.Close')}</Button>
            {aiModal && !aiModal.loading && (aiModal.text || aiModal.command || aiModal.error) && (
              <AiResultActions text={aiModal.command || aiModal.text} retry={() => runAi(aiModal.mode)}
                label={uiText('RedisCommand.InsertCommand')}
                apply={aiModal.mode === 'generate' && aiModal.command ? () => {
                  setInput(aiModal.command || ''); setAiModal(null); inputRef.current?.focus()
                } : undefined} />
            )}
          </>
        }
      >
        {aiModal?.mode === 'generate' && !aiModal.text && !aiModal.command && !aiModal.loading && !aiModal.error && (
          <div className="space-y-3">
            <div className="text-[12.5px] text-muted-foreground">{uiText('RedisCommand.DescribeTheRedisOperationToGenerate')}</div>
            <textarea className="field h-[80px] resize-none py-2" autoFocus placeholder={uiText('RedisCommand.ShowAllFieldsInHashUser')} value={aiQuestion} onChange={(e) => setAiQuestion(e.target.value)} />
            <div className="flex justify-end">
              <AiAction variant="primary" size="md" disabled={!aiQuestion.trim()} onClick={() => void runAi('generate')}>
                {uiText('Common.Generate')}</AiAction>
            </div>
          </div>
        )}
        {aiModal && (aiModal.loading || aiModal.text || aiModal.command || aiModal.error) && (
          <div className="space-y-3">
            {aiModal.loading ? (
              <AiPending />
            ) : aiModal.error ? (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive"><AlertTriangle size={14} className="mt-[2px]" /> {aiModal.error}</div>
            ) : (
              <>
                {aiModal.command && aiModal.mode === 'generate' && <AiChanges before={input} after={aiModal.command} />}
                {aiModal.command && (!input || input === aiModal.command) && (
                  <pre data-font-text="redis" className="selectable overflow-auto rounded-lg bg-[#0f172a] p-3 font-mono text-[12.5px] text-slate-100">{aiModal.command}</pre>
                )}
                <SimpleMarkdown text={notesForDraft(aiModal.text || '', aiModal.command)} />
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}