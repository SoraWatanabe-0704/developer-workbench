import { uiText } from '../lib/i18n'
import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react'
import { useApp } from '../store/appStore'
import { cn } from '../lib/utils'

export { cn }

// ---------------------------------- Button ---------------------------------

type BtnVariant = 'primary' | 'default' | 'ghost' | 'outline' | 'danger' | 'subtle'
type BtnSize = 'xs' | 'sm' | 'md'

export function Button({
  variant = 'default',
  size = 'sm',
  className,
  children,
  loading,
  icon,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize; loading?: boolean; icon?: React.ReactNode }): React.JSX.Element {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap select-none'
  const sizes: Record<BtnSize, string> = {
    xs: 'h-6 px-2 text-[11.5px]',
    sm: 'h-7 px-2.5 text-[12.5px]',
    md: 'h-8 px-3.5 text-[13px]'
  }
  const variants: Record<BtnVariant, string> = {
    primary: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm',
    default: 'border border-border bg-card text-card-foreground hover:bg-muted',
    outline: 'border border-input bg-transparent text-foreground hover:bg-muted',
    ghost: 'text-foreground/80 hover:bg-muted hover:text-foreground',
    subtle: 'bg-muted text-foreground/85 hover:bg-muted/70',
    danger: 'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-sm'
  }
  return (
    <button className={cn("ui-btn", base, sizes[size], variants[variant], className)} {...rest} data-variant={variant} aria-busy={!!loading} disabled={rest.disabled || loading}>
      {loading ? <Loader2 size={13} className="animate-spin-slow" /> : icon}
      {children}
    </button>
  )
}

export function IconButton({
  active,
  className,
  children,
  title,
  size = 'md',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; size?: 'sm' | 'md' }): React.JSX.Element {
  return (
    <button
      title={title}
      aria-label={title}
      className={cn('ui-icon',
        'inline-flex items-center justify-center rounded-md text-foreground/70 transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40',
        size === 'sm' ? 'h-6 w-6' : 'h-7 w-7',
        active && 'bg-accent text-accent-foreground',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

// ---------------------------------- Inputs ---------------------------------

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }>(
  function Input({ className, mono, ...rest }, ref) {
    return <input ref={ref} className={cn('field', mono && 'field-mono', className)} {...rest} />
  }
)

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>): React.JSX.Element {
  return (
    <select className={cn('field cursor-pointer pr-6', className)} {...rest}>
      {children}
    </select>
  )
}

export function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>): React.JSX.Element {
  return <textarea className={cn('field h-auto py-1.5 leading-relaxed', className)} {...rest} />
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: React.ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('inline-flex items-center gap-2 disabled:opacity-50', label ? '' : '')}
    >
      <span className={cn('relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors', checked ? 'bg-primary' : 'bg-input')}>
        <span className={cn('inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[15px]' : 'translate-x-[2px]')} />
      </span>
      {label && <span className="text-[12.5px] text-foreground">{label}</span>}
    </button>
  )
}

export function Checkbox({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; disabled?: boolean }): React.JSX.Element {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground', disabled && 'cursor-not-allowed opacity-50')}>
      <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--primary))]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

// ---------------------------------- Badge ----------------------------------

type BadgeColor = 'gray' | 'green' | 'red' | 'amber' | 'blue' | 'purple' | 'teal' | 'orange'

export function Badge({ color = 'gray', children, className, title }: { color?: BadgeColor; children: React.ReactNode; className?: string; title?: string }): React.JSX.Element {
  const map: Record<BadgeColor, string> = {
    gray: 'bg-muted text-muted-foreground border-border',
    green: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25',
    red: 'bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/25',
    amber: 'bg-amber-500/14 text-amber-700 dark:text-amber-400 border-amber-500/25',
    blue: 'bg-blue-500/12 text-blue-700 dark:text-blue-400 border-blue-500/25',
    purple: 'bg-violet-500/12 text-violet-700 dark:text-violet-400 border-violet-500/25',
    teal: 'bg-teal-500/12 text-teal-700 dark:text-teal-400 border-teal-500/25',
    orange: 'bg-orange-500/14 text-orange-700 dark:text-orange-400 border-orange-500/25'
  }
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-[1px] text-[10.5px] font-medium leading-4 whitespace-nowrap', map[color], className)}>
      {children}
    </span>
  )
}

export function Spinner({ size = 14, className }: { size?: number; className?: string }): React.JSX.Element {
  return <Loader2 size={size} className={cn('animate-spin-slow text-muted-foreground', className)} />
}

export function Empty({ icon, title, desc, action, className }: { icon?: React.ReactNode; title: string; desc?: React.ReactNode; action?: React.ReactNode; className?: string }): React.JSX.Element {
  return (
    <div className={cn('flex h-full min-h-[160px] flex-col items-center justify-center gap-2 p-6 text-center', className)}>
      {icon && <div className="empty-symbol">{icon}</div>}
      <div className="text-[13.5px] font-medium text-foreground/80">{title}</div>
      {desc && <div className="max-w-[380px] text-[12.5px] leading-relaxed text-muted-foreground">{desc}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

// ---------------------------------- Modal ----------------------------------

export function Modal({
  open,
  onClose,
  title,
  width = 520,
  children,
  footer,
  className,
  bodyClassName
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  width?: number | string
  children: React.ReactNode
  footer?: React.ReactNode
  className?: string
  bodyClassName?: string
}): React.JSX.Element | null {
  const headingId = React.useId()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.isComposing) {
        const top = Array.from(document.querySelectorAll('.dialog-surface')).at(-1)
        if (top?.getAttribute('aria-labelledby') !== headingId) return
        // 悬浮编辑区打开时，Esc 只收起编辑区，不关闭外层弹窗
        if (e.target instanceof Element && e.target.closest('[data-expandable-textarea="expanded"]')) return
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose, headingId])

  if (!open) return null
  return createPortal(
    <div className="dialog-backdrop fixed inset-0 z-[100] flex items-start justify-center overflow-auto bg-black/40 p-6 pt-[8vh] animate-fade-in" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={cn('dialog-surface flex max-w-full max-h-[86vh] w-full flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl animate-slide-up', className)}
        role="dialog" aria-modal="true" aria-labelledby={headingId} style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
          <div id={headingId} className="text-[15px] font-semibold">{title}</div>
          <IconButton title={uiText('Common.Close')} onClick={onClose} size="sm">
            <X size={15} />
          </IconButton>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-auto p-5', bodyClassName)}>{children}</div>
        {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-panel px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

// ------------------------------- Segmented tabs ------------------------------

export function Segmented<T extends string>({
  value,
  onChange,
  items,
  size = 'md',
  className
}: {
  value: T
  onChange: (v: T) => void
  items: { key: T; label: React.ReactNode; title?: string }[]
  size?: 'sm' | 'md'
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5', className)}>
      {items.map((it) => (
        <button
          key={it.key}
          title={it.title}
          onClick={() => onChange(it.key)}
          className={cn(
            'rounded-md font-medium transition-colors whitespace-nowrap',
            size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-3 text-[12.5px]',
            value === it.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

// ----------------------------- Form Field Row -----------------------------

export function Field({ label, hint, children, required, className }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; required?: boolean; className?: string }): React.JSX.Element {
  return (
    <label className={cn('block', className)}>
      <div className="mb-1 flex items-center gap-1 text-[12px] font-medium text-foreground/80">
        {label}
        {required && <span className="text-destructive">*</span>}
      </div>
      {children}
      {hint && <div className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{hint}</div>}
    </label>
  )
}

// ------------------------------- Confirm host -------------------------------

export function ConfirmHost(): React.JSX.Element | null {
  const state = useApp((s) => s.confirmState)
  const resolve = useApp((s) => s.resolveConfirm)
  const [checked, setChecked] = useState(false)
  const [text, setText] = useState('')
  useEffect(() => {
    setChecked(false)
    setText('')
  }, [state])

  if (!state) return null
  const danger = state.tone === 'danger'
  const blocked = (!!state.requireCheck && !checked) || (!!state.requireText && text.trim() !== state.requireText)
  return (
    <Modal
      open
      onClose={() => resolve(false)}
      width={460}
      title={
        <span className="flex items-center gap-2">
          {danger && <AlertTriangle size={16} className="text-destructive" />}
          {state.title}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" size="md" onClick={() => resolve(false)}>
            {state.cancelLabel || uiText('Common.Cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} size="md" disabled={blocked} onClick={() => resolve(true)}>
            {state.confirmLabel || uiText('ui.Confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px] leading-relaxed">
        {state.message && <div className="whitespace-pre-wrap text-foreground/90">{state.message}</div>}
        {state.details && state.details.length > 0 && (
          <ul className="list-disc space-y-1 rounded-lg bg-muted/60 p-3 pl-6 text-[12.5px] text-foreground/85">
            {state.details.map((d, i) => (
              <li key={i} className="whitespace-pre-wrap break-all">
                {d}
              </li>
            ))}
          </ul>
        )}
        {danger && <div className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">{uiText('ui.HighRiskActionVerifyTheTarget')}</div>}
        {state.requireCheck && <Checkbox checked={checked} onChange={setChecked} label={state.requireCheck} />}
        {state.requireText && (
          <div>
            <div className="mb-1 text-[12px] text-muted-foreground">
              {uiText('ui.Type')} <span className="font-mono font-semibold text-destructive">{state.requireText}</span>  {uiText('ui.ToConfirm')}</div>
            <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} className="field-mono" placeholder={state.requireText} />
          </div>
        )}
      </div>
    </Modal>
  )
}

// -------------------------------- Toast host --------------------------------

export function ToastHost(): React.JSX.Element {
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  return createPortal(
    <div className="pointer-events-none fixed bottom-9 right-4 z-[200] flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12.5px] shadow-lg animate-slide-up backdrop-blur',
            t.kind === 'error'
              ? 'border-destructive/35 bg-red-50/95 text-red-800 dark:bg-red-950/90 dark:text-red-200'
              : t.kind === 'success'
                ? 'border-emerald-500/35 bg-emerald-50/95 text-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200'
                : t.kind === 'warning'
                  ? 'border-amber-500/35 bg-amber-50/95 text-amber-800 dark:bg-amber-950/90 dark:text-amber-200'
                  : 'border-border bg-card/95 text-foreground'
          )}
        >
          <span className="mt-[1px] shrink-0">
            {t.kind === 'error' ? <XCircle size={14} /> : t.kind === 'success' ? <CheckCircle2 size={14} /> : t.kind === 'warning' ? <AlertTriangle size={14} /> : <Info size={14} />}
          </span>
          <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{t.message}</div>
          <button className="shrink-0 opacity-60 hover:opacity-100" onClick={() => dismiss(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>,
    document.body
  )
}

// ------------------------------ Dropdown menu -------------------------------

export function Menu({ open, onClose, children, className, style }: { open: boolean; onClose: () => void; children: React.ReactNode; className?: string; style?: React.CSSProperties }): React.JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement
      if (el.closest('[data-menu-root]')) return
      onClose()
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, onClose])
  if (!open) return null
  return (
    <div data-menu-root className={cn('menu-pop fixed', className)} style={style}>
      {children}
    </div>
  )
}

export function useMenuState(): { open: boolean; pos: { x: number; y: number }; toggle: (e: React.MouseEvent) => void; close: () => void } {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const toggle = (e: React.MouseEvent): void => {
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setPos({ x: Math.min(rect.left, window.innerWidth - 200), y: Math.min(rect.bottom + 4, window.innerHeight - 260) })
    setOpen((v) => !v)
  }
  return useMemo(() => ({ open, pos, toggle, close: () => setOpen(false) }), [open, pos])
}