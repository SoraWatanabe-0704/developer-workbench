import { uiText } from '../../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { DEFAULT_SHORTCUTS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { cn, shortcutLabel } from '../../lib/utils'
import { Button, IconButton } from '../../components/ui'
import { SectionTitle, Card } from './shared'

// ------------------------------ 快捷键 ------------------------------

const SHORTCUT_META: { key: string; label: string; desc: string }[] = [
  { key: 'globalSearch', get label() { return uiText('Settings.GlobalSearch') }, get desc() { return uiText('Settings.FindConnectionsTablesAndApiRequests') } },
  { key: 'commandPalette', get label() { return uiText('Settings.CommandPalette') }, get desc() { return uiText('Settings.RunCommandsOpenModulesAndChange') } },
  { key: 'newTab', get label() { return uiText('Settings.NewTab') }, get desc() { return uiText('Settings.NewSqlEditorTab') } },
  { key: 'newWindow', get label() { return uiText('Common.NewWindow') }, get desc() { return uiText('Settings.OpenASeparateWindowWithShared') } },
  { key: 'closeTab', get label() { return uiText('Settings.CloseTab') }, get desc() { return uiText('Settings.CloseActiveTab') } },
  { key: 'executeSql', get label() { return uiText('Settings.ExecuteSqlInTheEditor') }, get desc() { return uiText('Settings.RunCurrentOrSelectedStatement') } },
  { key: 'toggleAi', get label() { return uiText('Settings.ToggleAiAssistant') }, get desc() { return uiText('Settings.ToggleAiPanel') } },
  {key:'studio',label:'开发工具箱 / Toolbox',desc:'打开开发工具'},
  {key:'inspect',label:'JSON Inspector',desc:'将选中内容送到 JSON 工具'},
  {key:'reopen',label:'恢复标签 / Reopen',desc:'重新打开上次关闭的标签'},
  { key: 'openSettings', get label() { return uiText('Settings.OpenSettings') }, get desc() { return uiText('Settings.GoToSettings') } }
]

function comboFromEvent(e: KeyboardEvent): string | null {
  const k = e.key
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(k)) return null
  const parts: string[] = []
  if (e.metaKey || e.ctrlKey) parts.push('Mod')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')
  let key = k.length === 1 ? k.toUpperCase() : k
  if (key === ' ') key = 'Space'
  parts.push(key)
  return parts.join('+')
}

export function ShortcutsSection(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [recording, setRecording] = useState<string | null>(null)
  const recRef = useRef<string | null>(null)
  recRef.current = recording

  useEffect(() => {
    if (!recording) return
    const handler = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(null)
        return
      }
      const cur = recRef.current
      if (!cur) return
      const combo = comboFromEvent(e)
      if (!combo) return
      const conflict = Object.entries(settings.shortcuts).find(([k, v]) => k !== cur && v === combo)
      if (conflict) {
        const label = SHORTCUT_META.find((m) => m.key === conflict[0])?.label ?? conflict[0]
        toast('warning', uiText('Settings.IsAssignedToChooseAnotherShortcut', shortcutLabel(combo), label))
        return
      }
      void updateSettings({ shortcuts: { ...settings.shortcuts, [cur]: combo } }).then(() => toast('success', uiText('Settings.ShortcutUpdatedTo', shortcutLabel(combo))))
      setRecording(null)
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [recording, settings.shortcuts, updateSettings, toast])

  return (
    <div>
      <label className="mb-4 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={!!settings.studioGlobal} onChange={e=>void updateSettings({studioGlobal:e.target.checked}).catch(e=>toast('error',String(e)))}/>
        {uiText('Settings.AllowToolboxShortcutInBackground')} · {shortcutLabel(settings.shortcuts.studio)}
      </label>
      <SectionTitle title={uiText('Common.Shortcuts')} desc={uiText('Settings.ClickAShortcutAndPressThe')} />
      <Card className="!p-0">
        <table className="w-full text-[12.5px]">
          <thead className="bg-panel text-[11.5px] text-muted-foreground"><tr><th className="px-4 py-2 text-left font-medium">{uiText('Settings.Action')}</th><th className="px-4 py-2 text-left font-medium">{uiText('Common.Description')}</th><th className="w-[180px] px-4 py-2 text-left font-medium">{uiText('Common.Shortcuts')}</th></tr></thead>
          <tbody>
            {SHORTCUT_META.map((m) => {
              const combo = settings.shortcuts[m.key] ?? DEFAULT_SHORTCUTS[m.key] ?? ''
              const isRec = recording === m.key
              const isDefault = combo === (DEFAULT_SHORTCUTS[m.key] ?? '')
              return (
                <tr key={m.key} className="border-t border-border">
                  <td className="px-4 py-2.5 font-medium">{m.label}</td>
                  <td className="px-4 py-2.5 text-[12px] text-muted-foreground">{m.desc}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        className={cn('min-w-[110px] rounded-md border px-2 py-1 font-mono text-[12px] transition-colors', isRec ? 'animate-pulse border-primary bg-primary/10 text-primary' : 'border-border bg-panel hover:border-primary/50')}
                        onClick={() => setRecording(isRec ? null : m.key)}
                        title={uiText('Settings.ClickAndPressNewKeys')}
                      >
                        {isRec ? uiText('Settings.PressKeys') : shortcutLabel(combo)}
                      </button>
                      {!isDefault && (
                        <IconButton size="sm" title={uiText('Settings.Reset')} onClick={() => void updateSettings({ shortcuts: { ...settings.shortcuts, [m.key]: DEFAULT_SHORTCUTS[m.key] } })}>
                          <RotateCcw size={12} />
                        </IconButton>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[11.5px] text-muted-foreground">{uiText('Settings.ModUsesCommandOnMacosOr')}</span>
        <Button
          variant="outline"
          size="sm"
          icon={<RotateCcw size={13} />}
          onClick={async () => {
            await updateSettings({ shortcuts: { ...DEFAULT_SHORTCUTS } })
            toast('success', uiText('Settings.DefaultShortcutsRestored'))
          }}
        >
          {uiText('Settings.ResetAll')}</Button>
      </div>
    </div>
  )
}
