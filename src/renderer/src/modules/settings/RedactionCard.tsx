import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Plus, RotateCcw, Save, ShieldCheck, Trash2 } from 'lucide-react'
import { DEFAULT_REDACTION_RULES, type RedactionRule } from '@shared/types'
import { useApp } from '../../store/appStore'
import { Button, IconButton, Toggle } from '../../components/ui'
import { Card } from './shared'

// ------------------------------ AI 脱敏规则 ------------------------------

export function RedactionCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [rules, setRules] = useState<RedactionRule[]>(settings.aiRedaction?.rules ?? DEFAULT_REDACTION_RULES)
  const [enabled, setEnabled] = useState(settings.aiRedaction?.enabled ?? true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setRules(settings.aiRedaction?.rules ?? DEFAULT_REDACTION_RULES)
    setEnabled(settings.aiRedaction?.enabled ?? true)
  }, [settings.aiRedaction])

  const save = async (nextRules = rules, nextEnabled = enabled): Promise<void> => {
    for (const r of nextRules) {
      if (!r.pattern.trim()) return toast('warning', uiText('Settings.EnterAPatternFor', r.name))
      try {
        new RegExp(r.pattern, 'g')
      } catch (e) {
        return toast('error', uiText('Settings.InvalidRegexIn', r.name, (e as Error).message))
      }
    }
    setSaving(true)
    try {
      await updateSettings({ aiRedaction: { enabled: nextEnabled, rules: nextRules } })
      toast('success', uiText('Settings.RedactionRulesSaved'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-emerald-600" />  {uiText('Settings.RedactBeforeSending')}</div>
        <Toggle
          checked={enabled}
          onChange={(v) => {
            setEnabled(v)
            void save(rules, v)
          }}
        />
      </div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
        {uiText('Settings.RedactMatchesInChatsContextSkills')}</p>
      <div className="mb-2 overflow-hidden rounded-lg border border-border">
        <table className="w-full text-[11.5px]">
          <thead className="bg-panel text-muted-foreground">
            <tr>
              <th className="w-[42px] px-2 py-1.5 text-left font-medium">{uiText('Settings.Enable')}</th>
              <th className="w-[110px] px-2 py-1.5 text-left font-medium">{uiText('Common.Name')}</th>
              <th className="px-2 py-1.5 text-left font-medium">{uiText('Settings.RegexJs')}</th>
              <th className="w-[110px] px-2 py-1.5 text-left font-medium">{uiText('Settings.ReplaceWith')}</th>
              <th className="w-[36px] px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-2 py-1.5">
                  <input type="checkbox" className="accent-[var(--primary)]" checked={r.enabled} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))} />
                </td>
                <td className="px-2 py-1.5">
                  <input className="field-sm w-full" value={r.name} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} />
                </td>
                <td className="px-2 py-1.5">
                  <input className="field-sm w-full font-mono text-[11px]" value={r.pattern} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, pattern: e.target.value } : x)))} />
                </td>
                <td className="px-2 py-1.5">
                  <input className="field-sm w-full" value={r.replacement} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, replacement: e.target.value } : x)))} />
                </td>
                <td className="px-1 py-1.5">
                  <IconButton size="sm" title={uiText('Settings.DeleteRule')} onClick={() => setRules(rules.filter((_, idx) => idx !== i))}>
                    <Trash2 size={12} className="text-destructive" />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="xs"
          icon={<Plus size={12} />}
          onClick={() => setRules([...rules, { id: `rule_${Date.now()}`, name: uiText('Settings.CustomRule'), pattern: '', replacement: uiText('Settings.Redacted'), enabled: true }])}
        >
          {uiText('Settings.AddRule')}</Button>
        <Button variant="primary" size="xs" icon={<Save size={12} />} loading={saving} onClick={() => void save()}>
          {uiText('Settings.SaveRules')}</Button>
        <Button
          variant="ghost"
          size="xs"
          icon={<RotateCcw size={12} />}
          onClick={() => {
            setRules(DEFAULT_REDACTION_RULES)
            setEnabled(true)
            void save(DEFAULT_REDACTION_RULES, true)
          }}
        >
          {uiText('Settings.RestoreDefaults')}</Button>
      </div>
    </Card>
  )
}
