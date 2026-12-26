import { FontSettingsCard } from '../FontSettingsCard'
import { LOCALE_OPTIONS, uiText } from '../../lib/i18n'
import { CheckCircle2 } from 'lucide-react'
import { type AppSettings } from '@shared/types'
import { useApp } from '../../store/appStore'
import { cn } from '../../lib/utils'
import { Select, Toggle } from '../../components/ui'
import { SectionTitle, Card } from './shared'

// ------------------------------ 通用与外观 ------------------------------

export function GeneralSection(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)

  return (
    <div>
      <SectionTitle title={uiText('Common.GeneralAppearance')} desc={uiText('Settings.ThemeEditorFontAndScaleAre')} />
      <div className="space-y-4">
        <Card>
          <div className="mb-2 text-[13px] font-semibold">{uiText('Settings.Theme')}</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['light', uiText('Settings.Light'), '#ffffff', '#f6f7f9'],
                ['dark', uiText('Settings.Dark'), '#1e293b', '#0f172a'],
                ['system', uiText('Settings.System'), '#94a3b8', '#475569']
              ] as [AppSettings['theme'], string, string, string][]
            ).map(([k, label, c1, c2]) => (
              <button
                key={k}
                onClick={() => void updateSettings({ theme: k })}
                className={cn('rounded-lg border p-2 text-left transition-colors', settings.theme === k ? 'border-primary ring-2 ring-primary/25' : 'border-border hover:border-primary/40')}
              >
                <div className="mb-1.5 flex h-[42px] overflow-hidden rounded-md border border-border">
                  <div className="w-1/3" style={{ background: c2 }} />
                  <div className="flex-1" style={{ background: c1 }} />
                </div>
                <div className="flex items-center justify-between text-[12.5px] font-medium">
                  {label}
                  {settings.theme === k && <CheckCircle2 size={13} className="text-primary" />}
                </div>
              </button>
            ))}
          </div>
        </Card>

        <FontSettingsCard />

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold">{uiText('Settings.Language')}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{uiText('Settings.ChooseTheInterfaceLanguage')}</div>
            </div>
            <Select className="w-[160px]" value={settings.locale ?? 'zh-CN'} onChange={(e) => void updateSettings({ locale: e.target.value as AppSettings['locale'] })}>
              {LOCALE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold">{uiText('Settings.Animations')}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{uiText('Settings.DisableTransitionsAndAnimationsForA')}</div>
            </div>
            <Toggle checked={settings.animations} onChange={(v) => void updateSettings({ animations: v })} />
          </div>
        </Card>
      </div>
    </div>
  )
}
