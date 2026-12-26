import { ModelRouting } from './ModelRouting'
import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Bot, RefreshCw, Save, Trash2 } from 'lucide-react'
import { type AiUsageStats } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, cn } from '../../lib/utils'
import { Button, Input, Spinner } from '../../components/ui'
import { Card } from './shared'

// ------------------------------ AI 用量与预算 ------------------------------

export function AiUsageCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const confirm = useApp((s) => s.confirm)
  const toast = useApp((s) => s.toast)
  const [usage, setUsage] = useState<AiUsageStats | null>(null)
  const [budget, setBudget] = useState(String(settings.aiMonthlyTokenBudget || 0))

  const refresh = async (): Promise<void> => {
    try {
      setUsage(await api.ai.usage())
    } catch {
      setUsage(null)
    }
  }

  useEffect(() => {
    void refresh()
    setBudget(String(settings.aiMonthlyTokenBudget || 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.aiMonthlyTokenBudget])

  const saveBudget = async (): Promise<void> => {
    const n = Math.max(0, Math.round(Number(budget) || 0))
    await updateSettings({ aiMonthlyTokenBudget: n })
    toast('success', n > 0 ? uiText('Settings.MonthlyBudgetSetToTokens', n.toLocaleString()) : uiText('Settings.MonthlyLimitRemoved'))
    void refresh()
  }

  const pct = usage && usage.budgetTokens > 0 ? Math.min(100, Math.round((usage.monthTokens / usage.budgetTokens) * 100)) : 0
  const maxDay = usage ? Math.max(1, ...usage.days.map((d) => d.tokens)) : 1

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" />  {uiText('Settings.TokenUsageBudget')}</div>
        <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={() => void refresh()}>{uiText('Common.Refresh')}</Button>
      </div>
      {!usage ? (
        <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
      ) : (
        <>
          <div className="usage-summary grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.ThisMonth')}</div>
              <div className="mt-0.5 text-[18px] font-semibold">{usage.monthTokens.toLocaleString()}</div>
              <div className="text-[10.5px] text-muted-foreground">{uiText('Settings.Input2')} {usage.monthPromptTokens.toLocaleString()}  {uiText('Settings.Output')} {usage.monthCompletionTokens.toLocaleString()}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.EstimatedCost')}</div>
              <div className="mt-0.5 text-[18px] font-semibold">${usage.monthCostUsd.toFixed(4)}</div>
              <div className="text-[10.5px] text-muted-foreground">{usage.monthRequests}  {uiText('Settings.RequestsTotal')}{usage.totalCostUsd.toFixed(4)}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.MonthlyBudgetTokens')}</div>
              <div className="mt-1 flex items-center gap-1.5">
                <Input className="h-7 min-w-0 flex-1 text-[12px]" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} />
                <Button variant="outline" size="xs" icon={<Save size={11} />} onClick={() => void saveBudget()}>{uiText('Common.Save')}</Button>
              </div>
              <div className="text-[10.5px] text-muted-foreground">{uiText('Settings.UnlimitedRequestsStopAtTheLimit')}</div>
            </div>
          </div>
          {usage.budgetTokens > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>{uiText('Settings.BudgetUsed')}</span>
                <span className={pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-amber-600' : ''}>{pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn('h-full rounded-full transition-all', pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
          {usage.days.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('Settings.DailyTokensOverTheLastDays')}</div>
              <div className="flex h-12 items-end gap-[3px]">
                {usage.days.map((d) => (
                  <div key={d.date} title={`${d.date}：${d.tokens.toLocaleString()} tokens · $${d.costUsd.toFixed(4)}`} className="min-w-[4px] flex-1 rounded-t bg-primary/50 hover:bg-primary" style={{ height: `${Math.max(2, Math.round((d.tokens / maxDay) * 100))}%` }} />
                ))}
              </div>
            </div>
          )}
          {usage.byModel.length > 0 && (
            <div className="mt-3 overflow-hidden rounded-lg border border-border">
              <table className="w-full text-[11.5px]">
                <thead className="bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Settings.Model2')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Requests')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Input2')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Common.Output')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Cost')}</th></tr></thead>
                <tbody>
                  {usage.byModel.map((m) => (
                    <tr key={m.providerName + m.model} className="border-t border-border">
                      <td className="px-2.5 py-1.5">{m.providerName ? `${m.providerName} · ` : ''}{m.model || '—'}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.requests}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.promptTokens.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.completionTokens.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.costUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">{uiText('Settings.EstimatesUseTheConfiguredInputAnd')}</span>
            <Button
              variant="ghost"
              size="xs"
              icon={<Trash2 size={11} />}
              onClick={async () => {
                const ok = await confirm({ title: uiText('Settings.ClearAiUsage'), message: uiText('Settings.DeleteAllUsageAndCostRecords'), tone: 'danger', confirmLabel: uiText('Common.Clear') })
                if (!ok) return
                await api.ai.clearUsage()
                toast('success', uiText('Settings.UsageCleared'))
                void refresh()
              }}
            >
              {uiText('Settings.ClearUsage')}</Button>
          </div>
        </>
      )}
      <ModelRouting />
    </Card>
  )
}
