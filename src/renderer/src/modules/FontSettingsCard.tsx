import { useState } from 'react'
import { Braces, Database, FileCode2, Minus, Plus, RotateCcw, SquareTerminal, Table2, Terminal, Type, Zap } from 'lucide-react'
import { DEFAULT_SETTINGS } from '@shared/types'
import {
  FONT_SCOPES, MAX_SIZE, MIN_SIZE, clampFontSize, resolveFont,
  type FontProfile, type FontProfiles, type FontScope
} from '@shared/fonts'
import { useApp } from '../store/appStore'
import { api, cn, errMsg } from '../lib/utils'
import { uiText } from '../lib/i18n'
import { Button, Checkbox, Input, Select, Toggle } from '../components/ui'
import './FontSettingsCard.css'

type Section = 'default' | FontScope
const icons = { default: Type, sql: Database, redis: Zap, es: Braces, ssh: Terminal, local: SquareTerminal, file: FileCode2, kafka: Braces, grid: Table2 }
const sections: Section[] = ['default', ...FONT_SCOPES]
const weights = [300, 400, 500, 600, 700]
const weightLabels = ['Fonts.light', 'Fonts.regular', 'Fonts.medium', 'Fonts.semibold', 'Fonts.bold'] as const
const families = ['JetBrains Mono', 'SF Mono', 'Menlo', 'Consolas', 'Fira Code', 'Cascadia Code', 'Monaco', 'monospace']
const initial = resolveFont(DEFAULT_SETTINGS)
const inherit = { size: undefined, family: undefined, weight: undefined, lineHeight: undefined, ligatures: undefined }

function SizeStepper({ size, change }: { size: number; change: (value: number) => void }) {
  const [input, setInput] = useState<string>()
  return (
    <div className="font-stepper">
      <button aria-label={uiText('Fonts.smaller')} disabled={size <= MIN_SIZE} onClick={() => change(size - 1)}><Minus size={14} /></button>
      <input type="number" aria-label={uiText('Settings.FontSizePx')} min={MIN_SIZE} max={MAX_SIZE}
        value={input ?? size}
        onChange={event => {
          const value = event.target.value
          setInput(value)
          if (value) change(clampFontSize(Number(value)))
        }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={() => setInput(undefined)} />
      <button aria-label={uiText('Fonts.larger')} disabled={size >= MAX_SIZE} onClick={() => change(size + 1)}><Plus size={14} /></button>
    </div>
  )
}

function Sample({ section }: { section: Section }) {
  switch (section) {
    case 'local':
    case 'ssh':
      return <><b>{section === 'ssh' ? 'ops@server' : 'dev@local'}</b> ~/app $ git status{'\n'}On branch <em>main</em>{'\n'}Working tree clean</>
    case 'redis':
      return <><b>redis&gt;</b> SET user:42 <em>"Ada"</em>{'\n'}OK{'\n'}<b>redis&gt;</b> GET user:42{'\n'}<em>"Ada"</em></>
    case 'kafka':
      return <>{'{\n  '}<b>"topic"</b>{': '}<em>"order-paid"</em>{',\n  '}<b>"limit"</b>{': 100\n}'}</>
    case 'es':
      return <>{'{\n  '}<b>"query"</b>{': {\n    '}<b>"match"</b>{': { "status": '}<em>"active"</em>{' }\n  }\n}'}</>
    case 'file':
      return <><b>const</b> active = users{'\n  '}.filter(user =&gt; user.id <em>!==</em> 0){'\n  '}.map(user =&gt; user.name)</>
    case 'grid':
      return <><b>id    name     status</b>{'\n42    Ada      '}<em>active</em>{'\n81    Lin      active'}</>
    default:
      return <><b>SELECT</b> id, name{'\n'}<b>FROM</b> users{'\n'}<b>WHERE</b> status != <em>'inactive'</em>{'\n  '}<b>AND</b> id &gt;= 42;</>
  }
}

export function FontSettingsCard(): React.JSX.Element {
  const settings = useApp(s => s.settings)
  const [section, setSection] = useState<Section>('default')
  // Keep only edited fields in the draft. Other windows can change unrelated settings while this is open.
  const [draft, setDraft] = useState<FontProfiles & { default?: Partial<FontProfile> }>({})
  const [scale, setScale] = useState<number>()
  const [saving, setSaving] = useState(false)
  const global = section === 'default'
  const base = { ...resolveFont({ ...settings, presentationMode: false }), ...draft.default }
  const profiles: FontProfiles = {}
  for (const key of FONT_SCOPES) {
    const merged = { ...settings.fontProfiles?.[key], ...draft[key] }
    const fields = Object.entries(merged).filter(([, value]) => value !== undefined)
    if (fields.length) profiles[key] = Object.fromEntries(fields)
  }
  const config = {
    editorFontSize: base.size, editorFontFamily: base.family.trim() || initial.family,
    editorFontWeight: base.weight, editorLineHeight: base.lineHeight, editorLigatures: base.ligatures,
    fontProfiles: profiles
  }
  const fontFor = (key: Section, presentationMode = false) =>
    resolveFont({ ...config, presentationMode }, key === 'default' ? undefined : key)
  const font = fontFor(section)
  const preview = fontFor(section, settings.presentationMode)
  const fields = global ? base : profiles[section] ?? {}
  const dirty = Object.keys(draft).length > 0 || scale !== undefined
  const change = (values: Partial<FontProfile>) => {
    setDraft(old => ({ ...old, [section]: { ...old[section], ...values } }))
  }
  const save = async () => {
    setSaving(true)
    try {
      const saved = await api.settings.update({ ...config, ...(scale === undefined ? {} : { uiScale: scale }) })
      useApp.getState().applyExternalSettings(saved)
      setDraft({})
      setScale(undefined)
      useApp.getState().toast('success', uiText('Settings.AppearanceSaved'))
    } catch (e) {
      useApp.getState().toast('error', uiText('Feedback.SaveSettings') + errMsg(e))
    } finally {
      setSaving(false)
    }
  }
  const mod = useApp(s => s.info?.platform) === 'darwin' ? '⌘' : 'Ctrl'
  return (
    <section className="font-settings overflow-hidden rounded-xl border border-border bg-card" aria-label={uiText('Fonts.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h3 className="text-[13px] font-semibold">{uiText('Fonts.title')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{uiText('Fonts.desc')}</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {uiText('Settings.UiScale')}
          <Select className="!w-auto" value={scale ?? settings.uiScale} onChange={e => setScale(Number(e.target.value))}>
            {[0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.25, 1.3].map(v => <option key={v} value={v}>{Math.round(v * 100)}%</option>)}
          </Select>
        </label>
      </div>
      <div className="font-layout">
        <div className="font-sections">
          {sections.map(key => {
            const Icon = icons[key]
            const custom = key !== 'default' && !!profiles[key]
            return (
              <button key={key} data-font-section={key} aria-pressed={section === key}
                className={cn('flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted',
                  section === key && 'bg-primary/10 font-medium text-primary hover:bg-primary/10')}
                onClick={() => setSection(key)}>
                <Icon size={14} className="shrink-0" />
                <span className="flex-1">{uiText(`Fonts.${key}`)}</span>
                {custom && <span className="h-1.5 w-1.5 rounded-full bg-primary" title={uiText('Fonts.custom')} />}
                <span className="tabular-nums opacity-80">{fontFor(key).size} px</span>
              </button>
            )
          })}
        </div>
        <div className="min-w-0 space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-[13px]">{uiText(`Fonts.${section}`)}</strong>
            <Button data-font-reset size="xs" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => change(global ? initial : inherit)}>
              {global ? uiText('Fonts.resetBase') : uiText('Fonts.resetModule')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>{uiText('Settings.FontSizePx')}</span>
            <SizeStepper key={section} size={font.size} change={size => change({ size })} />
            {!global && <Checkbox label={uiText('Fonts.followSize')} checked={fields.size === undefined}
              onChange={checked => change({ size: checked ? undefined : font.size })} />}
          </div>
          <label className="block space-y-1 text-xs">
            <span>{uiText('Fonts.family')}</span>
            <Input mono list="font-families" title={uiText('Fonts.familyHelp')} value={fields.family ?? ''}
              placeholder={global ? initial.family : uiText('Fonts.follow') + ' · ' + config.editorFontFamily}
              onChange={e => change({ family: e.target.value || (global ? '' : undefined) })} />
          </label>
          <datalist id="font-families">{families.map(name => <option key={name} value={name} />)}</datalist>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1">
              <span>{uiText('Fonts.weight')}</span>
              <Select value={fields.weight ?? ''} onChange={e => change({ weight: Number(e.target.value) || undefined })}>
                {!global && <option value="">{uiText('Fonts.follow')}</option>}
                {weights.map((weight, i) => <option key={weight} value={weight}>{weight} · {uiText(weightLabels[i])}</option>)}
              </Select>
            </label>
            <label className="space-y-1">
              <span>{uiText('Fonts.lineHeight')}</span>
              <Select value={fields.lineHeight ?? ''} onChange={e => change({ lineHeight: e.target.value ? Number(e.target.value) : undefined })}>
                {!global && <option value="">{uiText('Fonts.follow')}</option>}
                <option value={0}>{uiText('Fonts.auto')}</option>
                {[1, 1.2, 1.4, 1.5, 1.6, 1.8, 2].map(h => <option key={h} value={h}>{h} ×</option>)}
              </Select>
            </label>
            {section !== 'grid' && section !== 'ssh' && section !== 'local' ? (
              <label className="space-y-1" title={uiText('Fonts.ligaturesHelp')}>
                <span>{uiText('Fonts.ligatures')}</span>
                <Select value={fields.ligatures === undefined ? '' : String(fields.ligatures)}
                  onChange={e => change({ ligatures: e.target.value ? e.target.value === 'true' : undefined })}>
                  {!global && <option value="">{uiText('Fonts.follow')}</option>}
                  <option value="true">{uiText('Fonts.enabled')}</option>
                  <option value="false">{uiText('Fonts.disabled')}</option>
                </Select>
              </label>
            ) : <span className="self-end text-[11px] leading-snug text-muted-foreground">{uiText('Fonts.notSupported')}</span>}
          </div>
          <div className="rounded-lg border border-border bg-panel">
            <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-muted-foreground">
              <span>{uiText('Fonts.preview')}</span>
              <span>{settings.presentationMode && uiText('Fonts.presentation') + ' · '}{preview.size} px</span>
            </div>
            <pre className="font-sample selectable h-[126px] overflow-auto px-3 py-2" style={{
              fontSize: preview.size, fontFamily: preview.family, fontWeight: preview.weight,
              lineHeight: preview.lineHeight || (section === 'local' || section === 'ssh' ? 1 : section === 'grid' ? 1.4 : 1.5),
              fontFeatureSettings: preview.ligatures ? '"liga", "calt"' : '"liga" 0, "calt" 0'
            }}><Sample section={section} /></pre>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
        <div title={uiText('Fonts.fontHelp')}>
          <Toggle checked={settings.presentationMode} label={uiText('Fonts.presentation') + '  +4 px'}
            onChange={presentationMode => void useApp.getState().updateSettings({ presentationMode })} />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" data-font-reset-all onClick={() => {
            setDraft({ default: initial, ...Object.fromEntries(FONT_SCOPES.map(key => [key, inherit])) })
          }}>{uiText('Fonts.resetAll')}</Button>
          <Button variant="primary" data-font-save loading={saving} disabled={!dirty} onClick={() => void save()}>{uiText('Fonts.save')}</Button>
        </div>
      </div>
      <p className="px-4 pb-3 text-[11px] text-muted-foreground">{uiText('Fonts.keys', mod)}</p>
    </section>
  )
}
