import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import type { Environment, SqlConfirmationItem, SqlExecuteResponse } from '@shared/types'
import { cn } from '../../lib/utils'
import { Badge, Button, Checkbox, Modal } from '../../components/ui'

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
