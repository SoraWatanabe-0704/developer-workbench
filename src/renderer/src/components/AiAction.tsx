import { useMemo, type ComponentProps } from 'react'
import { Check, Copy, RotateCcw, Sparkles } from 'lucide-react'
import { diffLines } from 'diff'
import { useAiStore } from '../store/aiStore'
import { useApp } from '../store/appStore'
import { copyText } from '../lib/utils'
import { uiText } from '../lib/i18n'
import { Button, cn, Spinner } from './ui'

export function AiAction({ className, variant = 'ghost', icon = <Sparkles size={13} />, ...props }: ComponentProps<typeof Button>) {
  const configured = useAiStore((s) => s.providers.length > 0)
  return (
    <Button variant={variant} icon={icon} type="button" className={cn('ai-action', className)} data-configured={configured} {...props} />
  )
}

export function AiPending() {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-muted-foreground">
      <Spinner size={14} />
      {uiText('Common.Thinking')}
    </div>
  )
}

export function AiResultActions({
  text,
  retry,
  apply,
  label,
  busy
}: {
  text?: string
  retry?: () => void
  apply?: () => void
  label?: string
  busy?: boolean
}) {
  const toast = useApp((s) => s.toast)
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5" data-ai-result>
      {!!text && (
        <Button
          size="sm"
          variant="ghost"
          icon={<Copy size={13} />}
          onClick={async () => {
            try {
              await copyText(text)
              toast('success', uiText('Common.Copied'))
            } catch {
              toast('error', uiText('Common.CopyFailed'))
            }
          }}
        >
          {uiText('Common.Copy')}
        </Button>
      )}
      {retry && (
        <Button size="sm" variant="outline" data-ai-retry loading={busy} icon={<RotateCcw size={13} />} onClick={retry}>
          {uiText('AI.regenerate')}
        </Button>
      )}
      {apply && (
        <Button size="sm" variant="primary" data-ai-apply disabled={busy} icon={<Check size={13} />} onClick={apply}>
          {label || uiText('AI.apply')}
        </Button>
      )}
    </div>
  )
}

// Compare locally. Never add editor contents to a generation request for the preview.
export function AiChanges({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => {
    if (!before || before === after) return []
    if (before.length + after.length > 300000) return undefined
    return diffLines(before, after, { timeout: 80, maxEditLength: 2000 })
  }, [before, after])
  if (!before || before === after) return null
  return (
    <section className="ai-changes overflow-hidden rounded-lg border border-border text-[12px]">
      <div className="flex items-center gap-3 border-b border-border bg-panel px-3 py-1.5">
        <strong>{uiText('AI.review')}</strong>
        <span className="text-rose-600 dark:text-rose-400">− {uiText('AI.before')}</span>
        <span className="text-emerald-700 dark:text-emerald-400">+ {uiText('AI.after')}</span>
      </div>
      <div className="selectable max-h-[28vh] overflow-auto font-mono leading-relaxed" tabIndex={0}>
        {(
          parts ?? [
            { removed: true, added: false, value: before },
            { added: true, removed: false, value: after }
          ]
        ).map(({ added, removed, value }, i) => (
          <pre key={i} className={added ? 'added' : removed ? 'removed' : ''}>
            {added ? '+ ' : removed ? '− ' : '  '}
            {value}
          </pre>
        ))}
      </div>
    </section>
  )
}
