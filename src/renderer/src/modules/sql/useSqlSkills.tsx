import { notesForDraft, sqlDraft } from '../../lib/aiReview'
import { AiAction, AiPending, AiChanges, AiResultActions } from '../../components/AiAction'
import { uiText } from '../../lib/i18n'
import { tr } from '../../lib/sqlInsight'
import { useState } from 'react'
import type { editor as MonacoEditor } from 'monaco-editor'
import { Languages, Sparkles } from 'lucide-react'
import type { DbDialect } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg, fmtDuration } from '../../lib/utils'
import { Badge, Button, Modal, Segmented, Select, Textarea } from '../../components/ui'
import { SimpleMarkdown } from '../../components/AiPanel'
import type { SqlTabSession } from './session'
import { isExplainResult, explainPlanText, formatErrorForPrompt } from './resultHelpers'

type SkillName = 'sql-explain' | 'sql-optimize' | 'sql-fix' | 'sql-convert'

interface ConvertOptions {
  mode: 'convert' | 'rewrite'
  targetDialect: DbDialect
  instructions: string
}

interface SkillContext {
  session: SqlTabSession
  connectionId: string
  database?: string
  dialect: DbDialect
  editorRef: React.RefObject<MonacoEditor.IStandaloneCodeEditor | null>
  effectiveSql: () => string
  applySql: (sql: string) => Promise<boolean>
}

export function useSqlSkills({ session, connectionId, database, dialect, editorRef, effectiveSql, applySql }: SkillContext) {
  const { state } = session
  const activeResult = state.results[state.activeIdx]
  const toast = useApp((s) => s.toast)
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [aiModal, setAiModal] = useState<{
    title: string
    retry: () => void
    replace: (value: string) => string | null
    result?: { ok: boolean; text: string; data?: Record<string, unknown>; error?: string; durationMs?: number; model?: string }
    applyKey?: string
  } | null>(null)
  const [convertModal, setConvertModal] = useState<ConvertOptions | null>(null)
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
      database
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
    const range =
      selection && model && !selection.isEmpty()
        ? { start: model.getOffsetAt(selection.getStartPosition()), end: model.getOffsetAt(selection.getEndPosition()) }
        : undefined
    const replace = (value: string) => sqlDraft(state.sql, source, value, range)
    const request = { title, applyKey, replace, retry: () => void runSkill(skill, { ...override, sql: source }) }
    setAiBusy(skill)
    setAiModal(request)
    try {
      const res = await api.ai.skill({ skill, messages: [], skillParams })
      setAiModal((current) => (current === request ? { ...request, result: res } : current))
      if (!res.ok) toast('error', res.error || uiText('Common.AiRequestFailed'))
    } catch (e) {
      setAiModal((current) => (current === request ? { ...request, result: { ok: false, text: '', error: errMsg(e) } } : current))
    } finally {
      setAiBusy(null)
    }
  }

  const runErrorFix = (): void => {
    if (!activeResult?.error) return
    void runSkill('sql-fix', { sql: activeResult.statement || effectiveSql(), error: formatErrorForPrompt(activeResult.error) })
  }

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

  const dialogs = (
    <>
      {/* SQL 方言转换 / 等价重写弹窗 */}
      <Modal
        open={!!convertModal}
        onClose={() => setConvertModal(null)}
        title={
          <span className="flex items-center gap-2">
            <Languages size={15} className="text-primary" /> {uiText('SqlEditor.ConvertSqlDialectOrRewrite')}{' '}
            <Badge color="gray">
              {uiText('SqlEditor.CurrentDialect')}
              {dialect}
            </Badge>
          </span>
        }
        width={540}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setConvertModal(null)}>
              {uiText('Common.Cancel')}
            </Button>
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
              {uiText('SqlEditor.Generate')}
            </AiAction>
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
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
                <div className="mt-1 text-[11px] text-muted-foreground">{uiText('SqlEditor.PreserveBusinessLogicAndFlagIncompatible')}</div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-panel px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                {uiText('SqlEditor.Current2')} {dialect} {uiText('SqlEditor.KeepFiltersAndResultsUnchanged')}
              </div>
            )}
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-foreground/80">{uiText('SqlEditor.RequirementsOptional')}</div>
              <Textarea
                rows={3}
                className="font-mono text-[12px]"
                placeholder={
                  convertModal.mode === 'convert' ? uiText('SqlEditor.EGKeepPaginationAndExplain') : uiText('SqlEditor.EGUseALeftJoin')
                }
                value={convertModal.instructions}
                onChange={(e) => setConvertModal({ ...convertModal, instructions: e.target.value })}
              />
            </div>
            <div className="rounded-lg bg-muted/50 px-3 py-2 text-[11.5px] text-muted-foreground">
              {uiText('SqlEditor.ReviewTheResultBeforeApplyingIt')}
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
            <Sparkles size={15} className="text-primary" /> {aiModal?.title ?? 'AI'}
            {aiModal?.result?.model && <Badge color="blue">{aiModal.result.model}</Badge>}
          </span>
        }
        width={680}
        footer={
          <>
            {aiModal?.result?.model && (
              <span className="mr-auto text-[11.5px] text-muted-foreground">
                {uiText('Common.Duration')} {fmtDuration(aiModal.result.durationMs)}{' '}
                {uiText('SqlEditor.ReviewAiSuggestionsBeforeExecuting')}
              </span>
            )}
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>
              {uiText('Common.Close')}
            </Button>
            {aiModal?.result && (
              <AiResultActions
                text={aiModalApplyText || aiModal.result.text}
                retry={aiModal.retry}
                apply={
                  proposedSql && proposedSql !== state.sql
                    ? async () => {
                        if (await applySql(proposedSql)) setAiModal(null)
                      }
                    : undefined
                }
              />
            )}
          </>
        }
      >
        {!aiModal?.result ? (
          <AiPending />
        ) : !aiModal.result.ok ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive">
            {aiModal.result.error || uiText('SqlEditor.RequestFailed')}
          </div>
        ) : (
          <div className="space-y-3">
            {proposedSql === null && (
              <p className="text-sm text-muted-foreground">
                {tr('无法唯一定位原语句，请复制建议或重新选择 SQL。', 'Select the original statement again or copy the suggestion.')}
              </p>
            )}
            {proposedSql && <AiChanges before={state.sql} after={proposedSql} />}
            {aiModalApplyText && (!proposedSql || proposedSql === state.sql) && (
              <pre
                data-font-text="sql"
                data-font-scope="sql"
                tabIndex={0}
                className="selectable overflow-auto rounded-lg bg-muted p-3 font-mono text-[12px]"
              >
                {aiModalApplyText}
              </pre>
            )}
            {aiNotes ? <SimpleMarkdown text={aiNotes} /> : !aiModalApplyText && uiText('SqlEditor.EmptyResponse')}
          </div>
        )}
      </Modal>
    </>
  )
  return { aiBusy, dialogs, setConvertModal, runErrorFix, runSkill }
}
