import { uiText } from '../lib/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/utils'

interface ExpandableTextareaProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows' | 'className'> {
  className?: string
  /** 悬浮编辑区高度（px） */
  expandedHeight?: number
  /** 悬浮编辑区最小宽度（px）；默认与收起态同宽 */
  expandedWidth?: number
}

/**
 * 收起态为单行摘要，点击/聚焦后在原位置弹出悬浮多行编辑区，失焦或 Esc 后回退为单行。
 * 适用于连接配置等短输入场景；长文本编辑区请继续使用普通 Textarea。
 */
export function ExpandableTextarea({
  value,
  onChange,
  placeholder,
  className,
  expandedHeight = 180,
  expandedWidth,
  disabled,
  readOnly,
  onKeyDown,
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  ...rest
}: ExpandableTextareaProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)

  const text = value == null ? '' : String(value)
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const firstLine = nonEmptyLines[0] ?? ''
  const lineCount = nonEmptyLines.length
  const hasText = lineCount > 0

  const close = useCallback((refocus = false) => {
    setOpen(false)
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }, [])

  const openPanel = (): void => {
    if (disabled) return
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    setRect({ left: r.left, top: r.top, width: r.width })
    setOpen(true)
  }

  // 打开后自动聚焦并把光标放到末尾
  useEffect(() => {
    if (!open) return
    const el = areaRef.current
    if (!el) return
    el.focus()
    const len = el.value.length
    el.setSelectionRange(len, len)
  }, [open])

  // 跟随弹窗滚动/窗口缩放更新悬浮位置
  useLayoutEffect(() => {
    if (!open) return
    const update = (): void => {
      const r = triggerRef.current?.getBoundingClientRect()
      if (!r) return
      setRect((prev) =>
        prev && Math.abs(prev.left - r.left) < 0.5 && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.width - r.width) < 0.5
          ? prev
          : { left: r.left, top: r.top, width: r.width }
      )
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  // 点击悬浮区之外时收起
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node | null
      if (!target) return
      if (overlayRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  const overlayWidth = rect ? Math.min(expandedWidth ? Math.max(rect.width, expandedWidth) : rect.width, window.innerWidth - 16) : 0
  const overlayHeight = Math.min(expandedHeight, window.innerHeight - 16)
  const overlayLeft = rect ? Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - overlayWidth - 8)) : 0
  const overlayTop = rect ? Math.min(Math.max(8, rect.top), Math.max(8, window.innerHeight - overlayHeight - 8)) : 0

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={readOnly ? firstLine || undefined : uiText('ExpandableTextarea.ExpandEditor')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={openPanel}
        className={cn('field flex h-8 cursor-text items-center gap-2 overflow-hidden text-left', className)}
      >
        {hasText ? (
          <>
            <span className="min-w-0 flex-1 truncate">{firstLine}</span>
            {lineCount > 1 && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-4 text-muted-foreground">{lineCount}  {uiText('Common.Rows')}</span>
            )}
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-muted-foreground/70">{placeholder ?? ''}</span>
        )}
      </button>
      {open &&
        rect &&
        createPortal(
          <div
            ref={overlayRef}
            data-expandable-textarea="expanded"
            className="fixed z-[150] rounded-xl border border-primary/70 bg-card p-1.5 shadow-2xl ring-2 ring-ring/25 animate-fade-in"
            style={{ left: overlayLeft, top: overlayTop, width: overlayWidth, height: overlayHeight }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <textarea
              {...rest}
              ref={areaRef}
              value={value}
              onChange={onChange}
              placeholder={placeholder}
              disabled={disabled}
              readOnly={readOnly}
              spellCheck={rest.spellCheck ?? false}
              onCompositionStart={(e) => {
                composingRef.current = true
                onCompositionStart?.(e)
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false
                onCompositionEnd?.(e)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !composingRef.current) {
                  e.preventDefault()
                  e.stopPropagation()
                  close(true)
                  return
                }
                onKeyDown?.(e)
              }}
              onBlur={(e) => {
                onBlur?.(e)
                if (composingRef.current) return
                const next = e.relatedTarget as Node | null
                if (next && overlayRef.current?.contains(next)) return
                setOpen(false)
              }}
              className={cn('field h-full w-full resize-none overflow-auto py-2 leading-relaxed', className)}
            />
          </div>,
          document.body
        )}
    </>
  )
}