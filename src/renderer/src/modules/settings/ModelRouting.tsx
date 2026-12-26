import { useState } from 'react'
import { useAiStore } from '../../store/aiStore'
import { useT } from '../../lib/i18n'
import { tr } from '../../lib/dbText'
import { Button, Input } from '../../components/ui'
import { save, useStudio } from '../../studio/state'

export function ModelRouting() {
  const t = useT()
  const providers = useAiStore((s) => s.providers)
  const ready = useStudio((s) => s.ready)
  const { routes, limit } = useStudio((s) => s.library)
  const [changes, patch] = useState<Record<string, string>>({})
  const [usd, setUsd] = useState<string>()
  const [busy, setBusy] = useState(false)
  async function commit() {
    setBusy(true)
    try {
      await save((l) => ({ routes: { ...l.routes, ...changes }, limit: usd === undefined ? l.limit : Number(usd) }))
      patch({})
      setUsd(undefined)
    } catch {
      // save reports the failure and reloads the library. Keep pending edits.
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="mt-4 border-t pt-3">
      <summary className="cursor-pointer text-sm font-medium">{tr('按模块选择模型与费用预算', 'Module models and cost budget')}</summary>
      <fieldset disabled={!ready || busy} className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
        {['database', 'servers', 'terminal', 'redis', 'kafka', 'api', 'elasticsearch', 'studio'].map((k) => (
          <label className="flex items-center justify-between gap-2" key={k}>
            {t('nav.' + k)}
            <select
              className="w-3/5 rounded-md border bg-background px-2 py-1.5"
              value={changes[k] ?? routes[k] ?? ''}
              onChange={(e) => patch({ ...changes, [k]: e.target.value })}
            >
              <option value="">{tr('当前模型', 'Current model')}</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.model}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="flex items-center justify-between gap-2">
          {tr('每月费用上限', 'Monthly limit')} (USD)
          <Input className="w-2/5" type="number" min="0" step="any" value={usd ?? limit} onChange={(e) => setUsd(e.target.value)} />
        </label>
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={
              (!Object.keys(changes).length && usd === undefined) || (usd !== undefined && (!usd || !Number.isFinite(+usd) || +usd < 0))
            }
            onClick={() => void commit()}
          >
            {tr('保存', 'Save')}
          </Button>
        </div>
        <p className="text-muted-foreground sm:col-span-2">
          {tr(
            '0 不限制。按本地记录的估算成本检查，未配置价格的模型可能为 0。',
            'Set 0 for no limit. Estimates use local records and may be zero for models without pricing.'
          )}
        </p>
      </fieldset>
    </details>
  )
}
