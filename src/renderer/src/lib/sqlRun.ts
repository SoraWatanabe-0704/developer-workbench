import { uiText } from './i18n'
import { api, errMsg } from './utils'
import { useApp } from '../store/appStore'

export interface SimpleRunResult {
  ok: boolean
  executed: number
  errors: string[]
}

/** 依次执行若干条 SQL（自动处理确认弹窗；每条语句独立确认） */
export async function executeSqlWithConfirm(
  connectionId: string,
  statements: string[],
  opts?: { database?: string; aiGenerated?: boolean }
): Promise<SimpleRunResult> {
  const app = useApp.getState()
  const env = app.envOf(app.connOf(connectionId)?.environmentId ?? null)
  const clean = statements.map((s) => s.trim()).filter(Boolean)
  if (clean.length === 0) return { ok: true, executed: 0, errors: [] }
  const sql = clean.map((s) => (s.endsWith(';') ? s : s + ';')).join('\n')
  const req = { connectionId, sql, database: opts?.database, aiGenerated: opts?.aiGenerated }
  try {
    let res = await api.db.execute(req)
    if (res.status === 'awaiting-confirmation') {
      const confs = res.confirmations ?? []
      const double = confs.some((c) => c.doubleConfirm)
      const ok = await app.confirm({
        title: uiText('Feedback.ConfirmSql'),
        message: env?.isProduction
          ? uiText('Feedback.ProdConfirm', env.name, confs.length)
          : uiText('Feedback.SqlConfirm', env?.name ?? req.connectionId, confs.length),
        details: confs.map((c) => `[${c.kind}${c.risk === 'danger' ? uiText('Feedback.Danger') : ''}] ${c.statement.slice(0, 200)}${c.reason ? `（${c.reason}）` : ''}`),
        tone: double ? 'danger' : 'primary',
        confirmLabel: uiText('Feedback.ConfirmRun'),
        requireCheck: double ? uiText('Feedback.ConfirmRisk') : undefined
      })
      if (!ok) return { ok: false, executed: 0, errors: [uiText('Feedback.Canceled')] }
      res = await api.db.execute({ ...req, confirmed: true })
    }
    if (res.status === 'blocked') return { ok: false, executed: 0, errors: [res.error || uiText('Feedback.Blocked')] }
    if (res.status === 'error') return { ok: false, executed: 0, errors: [res.error || uiText('Feedback.ExecutionFailed')] }
    const errors = (res.results ?? []).filter((r) => r.error).map((r) => r.error!.message)
    if(res.results?.some(r=>!r.error&&['ALTER','CREATE','DROP','TRUNCATE'].includes(r.kind))) {
      const {invalidateStructures}=await import('./sqlInsight')
      invalidateStructures()
    }
    return { ok: errors.length === 0, executed: (res.results ?? []).length, errors }
  } catch (e) {
    return { ok: false, executed: 0, errors: [errMsg(e)] }
  }
}
