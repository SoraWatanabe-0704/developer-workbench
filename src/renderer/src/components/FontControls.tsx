import { useEffect, useLayoutEffect, useState } from 'react'
import { FONT_SCOPES, PRESENTATION_BOOST, resolveFont, type FontScope } from '@shared/fonts'
import { uiText } from '../lib/i18n'
import { api, errMsg } from '../lib/utils'
import { useApp } from '../store/appStore'

function targetScope(target: EventTarget | null): FontScope | undefined {
  const scope = target instanceof Element ? target.closest<HTMLElement>('[data-font-scope]')?.dataset.fontScope : null
  return FONT_SCOPES.find(key => key === scope)
}

export function FontControls(): React.JSX.Element | null {
  const settings = useApp(s => s.settings)
  const [notice, setNotice] = useState<{ scope: FontScope; size: number } | null>(null)

  useLayoutEffect(() => {
    // Plain text views share their module's editor preferences without styling toolbar controls.
    const root = document.documentElement.style
    for (const scope of ['default', 'sql', 'redis', 'es'] as const) {
      const font = resolveFont(settings, scope === 'default' ? undefined : scope)
      root.setProperty('--' + scope + '-font', [font.weight, font.size + 'px/' + (font.lineHeight || 1.5), font.family].join(' '))
      root.setProperty('--' + scope + '-liga', font.ligatures ? '"liga", "calt"' : '"liga" 0, "calt" 0')
    }
  }, [settings])

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>
    let disposed = false
    let lastWheel = -Infinity
    const adjust = (event: KeyboardEvent | WheelEvent, delta: -1 | 0 | 1) => {
      const scope = targetScope(event.target)
      if (!scope) return
      event.preventDefault()
      event.stopPropagation()
      if (event.type === 'wheel') {
        if (event.timeStamp - lastWheel < 75) return
        lastWheel = event.timeStamp
      }
      void api.settings.adjustFont(scope, delta).then(size => {
        if (disposed) return
        setNotice({ scope, size })
        clearTimeout(timeout)
        timeout = setTimeout(() => setNotice(null), 1250)
      }).catch(error => useApp.getState().toast('error', errMsg(error)))
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return
      if (event.key === '+' || event.key === '=') adjust(event, 1)
      else if (event.key === '-') adjust(event, -1)
      else if (event.key === '0') adjust(event, 0)
    }
    const wheel = (event: WheelEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.deltaY) adjust(event, event.deltaY < 0 ? 1 : -1)
    }
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => {
      disposed = true
      clearTimeout(timeout)
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('wheel', wheel, true)
    }
  }, [])

  if (!notice) return null
  return (
    <div role="status" className="pointer-events-none fixed right-5 top-14 z-[120] flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <span className="font-semibold text-primary">Aa</span>
      {uiText(('Fonts.' + notice.scope) as `Fonts.${FontScope}`)}
      <strong className="tabular-nums">{notice.size + (settings.presentationMode ? PRESENTATION_BOOST : 0)} px</strong>
    </div>
  )
}
