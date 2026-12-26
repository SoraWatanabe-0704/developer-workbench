import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Plus, Save, ShieldCheck, Trash2 } from 'lucide-react'
import { type ShellDangerRule } from '@shared/types'
import { useApp } from '../../store/appStore'
import { Button, IconButton, Toggle } from '../../components/ui'
import { Card } from './shared'

// ------------------------------ Shell 危险命令规则 ------------------------------

export function ShellRulesCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [rules, setRules] = useState<ShellDangerRule[]>(settings.shellDangerRules ?? [])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setRules(settings.shellDangerRules ?? [])
  }, [settings.shellDangerRules])

  const save = async (next = rules): Promise<void> => {
    for (const r of next) {
      if (!r.pattern.trim()) return toast('warning', uiText('Settings.EnterAPatternFor2', r.name))
      try {
        new RegExp(r.pattern, 'i')
      } catch (e) {
        return toast('error', uiText('Settings.InvalidRegexIn', r.name, (e as Error).message))
      }
    }
    setSaving(true)
    try {
      await updateSettings({ shellDangerRules: next })
      toast('success', uiText('Settings.ShellRulesSaved'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-amber-600" />  {uiText('Settings.ShellCommandRules')}</div>
        <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
          {uiText('Settings.BlockHighRiskCommandsInProduction')} <Toggle checked={settings.shellDenyHighRiskInProduction} onChange={(v) => void updateSettings({ shellDenyHighRiskInProduction: v })} />
        </label>
      </div>
      <p className="mb-2 text-[12px] leading-relaxed text-muted-foreground">
        {uiText('Settings.RulesHelpDetectRiskyCommandsIn')}</p>
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-[11.5px]">
          <thead className="bg-panel text-muted-foreground">
            <tr>
              <th className="w-[42px] px-2 py-1.5 text-left font-medium">{uiText('Settings.Enable')}</th>
              <th className="w-[170px] px-2 py-1.5 text-left font-medium">{uiText('Settings.RuleName')}</th>
              <th className="px-2 py-1.5 text-left font-medium">{uiText('Settings.RegexCaseInsensitive')}</th>
              <th className="w-[36px] px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-2 py-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={r.enabled} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))} /></td>
                <td className="px-2 py-1.5"><input className="field-sm w-full" value={r.name} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} /></td>
                <td className="px-2 py-1.5"><input className="field-sm w-full font-mono text-[11px]" value={r.pattern} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, pattern: e.target.value } : x)))} /></td>
                <td className="px-1 py-1.5"><IconButton size="sm" title={uiText('Settings.DeleteRule')} onClick={() => setRules(rules.filter((_, idx) => idx !== i))}><Trash2 size={12} className="text-destructive" /></IconButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button variant="outline" size="xs" icon={<Plus size={12} />} onClick={() => setRules([...rules, { id: `shell_${Date.now()}`, name: uiText('Settings.CustomHighRiskRule'), pattern: '', enabled: true }])}>{uiText('Settings.AddRule')}</Button>
        <Button variant="primary" size="xs" icon={<Save size={12} />} loading={saving} onClick={() => void save()}>{uiText('Settings.SaveRules2')}</Button>
      </div>
    </Card>
  )
}
