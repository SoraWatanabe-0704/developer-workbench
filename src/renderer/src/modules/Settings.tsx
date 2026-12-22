import { uiText } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Globe,
  Keyboard,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle
} from 'lucide-react'
import { DEFAULT_REDACTION_RULES, DEFAULT_SHORTCUTS, type AiProvider, type AiProviderInput, type AiProviderType, type AiUsageStats, type AppSettings, type McpServerConfig, type RedactionRule, type ShellDangerRule, type SqlExecutionMode } from '@shared/types'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { useApiTree } from '../store/apiTreeStore'
import { api, cn, errMsg, fmtBytes, fmtTime, providerSubtitle, shortcutLabel } from '../lib/utils'
import { Badge, Button, Field, IconButton, Input, Modal, Select, Spinner, Textarea, Toggle } from '../components/ui'

export function Settings(): React.JSX.Element {
  // 设置是整页模块（不占标签页）；分区导航由左侧 Sidebar（SettingsSidebar）承担，页面内不再重复渲染第二套菜单
  const section = useApp((s) => s.settingsPath) || 'general'
  return (
    <div className="flex h-full min-h-0 bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="settings-content mx-auto max-w-[880px] px-6 py-5">
          {section === 'general' && <GeneralSection />}
          {section === 'ai' && <AiSection />}
          {section === 'sql' && <SqlSection />}
          {section === 'shortcuts' && <ShortcutsSection />}
          {section === 'backup' && <BackupSection />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  )
}

function SectionTitle({ title, desc }: { title: string; desc?: string }): React.JSX.Element {
  return (
    <div className="mb-4">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      {desc && <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{desc}</p>}
    </div>
  )
}

function Card({ children, className }: { children: React.ReactNode; className?: string }): React.JSX.Element {
  return <div className={cn('rounded-xl border border-border bg-card p-4', className)}>{children}</div>
}

// ------------------------------ 通用与外观 ------------------------------

function GeneralSection(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [draft, setDraft] = useState<Pick<AppSettings, 'editorFontFamily' | 'editorFontSize' | 'uiScale'>>({
    editorFontFamily: settings.editorFontFamily,
    editorFontSize: settings.editorFontSize,
    uiScale: settings.uiScale
  })

  useEffect(() => {
    setDraft({ editorFontFamily: settings.editorFontFamily, editorFontSize: settings.editorFontSize, uiScale: settings.uiScale })
  }, [settings.editorFontFamily, settings.editorFontSize, settings.uiScale])

  const saveDraft = async (): Promise<void> => {
    const size = Math.max(10, Math.min(24, Number(draft.editorFontSize) || 13))
    const scale = Math.max(0.8, Math.min(1.3, Number(draft.uiScale) || 1))
    await updateSettings({ editorFontFamily: draft.editorFontFamily.trim() || 'monospace', editorFontSize: size, uiScale: scale })
    toast('success', uiText('Settings.AppearanceSaved'))
  }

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

        <Card>
          <div className="mb-3 text-[13px] font-semibold">{uiText('Settings.Editor')}</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label={uiText('Settings.FontFamilyCss')}>
              <Input mono value={draft.editorFontFamily} onChange={(e) => setDraft({ ...draft, editorFontFamily: e.target.value })} placeholder={'"JetBrains Mono", Menlo, Consolas, monospace'} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('Settings.FontSizePx')}>
                <Input type="number" min={10} max={24} value={draft.editorFontSize} onChange={(e) => setDraft({ ...draft, editorFontSize: Number(e.target.value) })} />
              </Field>
              <Field label={uiText('Settings.UiScale')}>
                <Select value={String(draft.uiScale)} onChange={(e) => setDraft({ ...draft, uiScale: Number(e.target.value) })}>
                  {[0.85, 0.9, 1, 1.1, 1.2, 1.25].map((v) => (
                    <option key={v} value={v}>{Math.round(v * 100)}%</option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-border bg-panel p-3 font-mono text-[13px] leading-relaxed" style={{ fontFamily: draft.editorFontFamily, fontSize: draft.editorFontSize }}>
            <span className="text-muted-foreground">{uiText('Settings.Preview')}</span> SELECT id, name FROM users WHERE status = 'active' LIMIT 20;
          </div>
          <div className="mt-3 flex justify-end">
            <Button variant="primary" size="sm" icon={<Save size={13} />} onClick={() => void saveDraft()}>{uiText('Settings.SaveEditorSettings')}</Button>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold">{uiText('Settings.Language')}</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{uiText('Settings.ChooseTheInterfaceLanguage')}</div>
            </div>
            <Select className="w-[160px]" value={settings.locale ?? 'zh-CN'} onChange={(e) => void updateSettings({ locale: e.target.value as AppSettings['locale'] })}>
              <option value="zh-CN">{uiText('Settings.Label')}</option>
              <option value="en-US">English</option>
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

// ------------------------------ AI 模型 ------------------------------

interface ProviderForm {
  id?: string
  name: string
  type: AiProviderType
  baseUrl: string
  model: string
  apiKey: string
  hasKey: boolean
  removeApiKey: boolean
  temperature: string
  maxTokens: string
  timeoutMs: string
  inputPricePer1M: string
  outputPricePer1M: string
}

const emptyProviderForm: ProviderForm = { name: '', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '', hasKey: false, removeApiKey: false, temperature: '0.2', maxTokens: '4096', timeoutMs: '30000', inputPricePer1M: '0', outputPricePer1M: '0' }

function AiSection(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const [providers, setProviders] = useState<AiProvider[] | null>(null)
  const [form, setForm] = useState<ProviderForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [rowTesting, setRowTesting] = useState<Record<string, boolean>>({})

  const refresh = async (): Promise<void> => {
    try {
      const list = await api.ai.listProviders()
      setProviders(list)
      void useAiStore.getState().refreshProviders()
    } catch (e) {
      toast('error', errMsg(e))
      setProviders([])
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openEdit = (p: AiProvider): void => {
    setTestResult(null)
    setForm({ id: p.id, name: p.name, type: p.type, baseUrl: p.baseUrl, model: p.model, apiKey: '', hasKey: p.secretKeys.includes('apiKey'), removeApiKey: false, temperature: String(p.temperature), maxTokens: String(p.maxTokens), timeoutMs: String(p.timeoutMs), inputPricePer1M: String(p.inputPricePer1M ?? 0), outputPricePer1M: String(p.outputPricePer1M ?? 0) })
  }

  const toInput = (f: ProviderForm): AiProviderInput & { id?: string } => ({
    ...(f.id ? { id: f.id } : {}),
    name: f.name.trim(),
    type: f.type,
    baseUrl: f.baseUrl.trim(),
    model: f.model.trim(),
    temperature: Number(f.temperature) || 0.2,
    maxTokens: Number(f.maxTokens) || 4096,
    timeoutMs: Number(f.timeoutMs) || 30000,
    inputPricePer1M: Math.max(0, Number(f.inputPricePer1M) || 0),
    outputPricePer1M: Math.max(0, Number(f.outputPricePer1M) || 0),
    ...(f.apiKey.trim() && !f.removeApiKey ? { apiKey: f.apiKey.trim() } : {}),
    ...(f.removeApiKey ? { removeApiKey: true } : {})
  })

  const testForm = async (): Promise<void> => {
    if (!form) return
    if (!form.baseUrl.trim() || !form.model.trim()) return toast('warning', uiText('Settings.EnterTheBaseUrlAndModel'))
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api.ai.testProvider(toInput(form))
      setTestResult(res)
    } catch (e) {
      setTestResult({ ok: false, message: errMsg(e) })
    } finally {
      setTesting(false)
    }
  }

  const saveForm = async (): Promise<void> => {
    if (!form) return
    if (!form.name.trim()) return toast('warning', uiText('Settings.EnterAName'))
    if (!form.baseUrl.trim()) return toast('warning', uiText('Settings.EnterTheBaseUrl'))
    if (!form.model.trim()) return toast('warning', uiText('Settings.EnterAModelName'))
    setSaving(true)
    try {
      if (form.id) await api.ai.updateProvider({ ...toInput(form), id: form.id })
      else await api.ai.createProvider(toInput(form))
      toast('success', form.id ? uiText('Settings.ModelUpdated') : uiText('Settings.ModelAdded'))
      setForm(null)
      await refresh()
    } catch (e) {
      toast('error', uiText('Common.SaveFailed') + errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const testRow = async (p: AiProvider): Promise<void> => {
    setRowTesting((t) => ({ ...t, [p.id]: true }))
    try {
      const res = await api.ai.testProvider({ id: p.id, name: p.name, type: p.type, baseUrl: p.baseUrl, model: p.model, temperature: p.temperature, maxTokens: p.maxTokens, timeoutMs: p.timeoutMs })
      if (res.ok) toast('success', uiText('Settings.Available', p.name, res.message))
      else toast('error', uiText('Settings.Unavailable', p.name, res.message))
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setRowTesting((t) => ({ ...t, [p.id]: false }))
    }
  }

  const removeRow = async (p: AiProvider): Promise<void> => {
    const ok = await confirm({ title: uiText('Settings.DeleteModel'), message: uiText('Settings.RemoveAndDeleteItsApiKey', p.name), tone: 'danger', confirmLabel: uiText('Common.Delete'), requireCheck: uiText('Settings.IConfirmDeletionOfThisModel') })
    if (!ok) return
    try {
      await api.ai.removeProvider(p.id)
      toast('success', uiText('Settings.Deleted'))
      await refresh()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  return (
    <div>
      <SectionTitle title={uiText('Common.AiModels')} desc={uiText('Settings.ConfigureAnOpenaiCompatibleEndpointOr')} />
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => { setTestResult(null); setForm({ ...emptyProviderForm }) }}>
          {uiText('Settings.AddModel')}</Button>
      </div>
      {providers === null ? (
        <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner />  {uiText('Common.Loading')}</div>
      ) : providers.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-10 text-center">
          <Bot size={28} className="text-muted-foreground" />
          <div className="text-[13px] font-medium">{uiText('Settings.NoModelsConfigured')}</div>
          <div className="max-w-[460px] text-[12px] leading-relaxed text-muted-foreground">{uiText('Settings.AddABaseUrlAndModel')}</div>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {providers.map((p, idx) => (
            <Card key={p.id} className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Bot size={18} /></div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold">{p.name}</span>
                  <Badge color="blue">{p.type === 'openai' ? uiText('Settings.OpenaiCompatible') : p.type === 'ollama' ? 'Ollama' : uiText('Settings.Custom')}</Badge>
                  {idx === 0 && <Badge color="green">{uiText('Settings.Default')}</Badge>}
                  {p.secretKeys.includes('apiKey') ? <Badge color="gray">{uiText('Settings.ApiKeySaved')}</Badge> : <Badge color="amber">{uiText('Settings.NoApiKey')}</Badge>}
                </div>
                <div className="mt-1 break-all font-mono text-[11.5px] text-muted-foreground">{p.baseUrl}  {uiText('Settings.Model')} {p.model}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{uiText('Settings.Temperature')} {p.temperature}  {uiText('Settings.MaxOutput')} {p.maxTokens}  {uiText('Settings.TokensTimeout')} {p.timeoutMs}{uiText('Settings.MsUpdated')} {fmtTime(p.updatedAt)}</div>
                {(p.inputPricePer1M > 0 || p.outputPricePer1M > 0) && (
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{uiText('Settings.Input')}{p.inputPricePer1M}{uiText('Settings.MOutput')}{p.outputPricePer1M}/1M Token</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="outline" size="xs" loading={!!rowTesting[p.id]} onClick={() => void testRow(p)}>{uiText('Common.Test')}</Button>
                <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => openEdit(p)}><Pencil size={13} /></IconButton>
                <IconButton size="sm" title={uiText('Common.Delete')} onClick={() => void removeRow(p)}><Trash2 size={13} className="text-destructive" /></IconButton>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? uiText('Settings.EditModel') : uiText('Settings.AddModel')}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setForm(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="outline" size="md" loading={testing} onClick={() => void testForm()}>{uiText('Common.TestConnection')}</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void saveForm()}>{uiText('Common.Save')}</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('Settings.ConfigurationName')} required>
                <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={uiText('Settings.EGDeepseekOrLocalQwen')} />
              </Field>
              <Field label={uiText('Settings.ApiType')}>
                <Select
                  value={form.type}
                  onChange={(e) => {
                    const t = e.target.value as AiProviderType
                    let baseUrl = form.baseUrl
                    if (t === 'ollama' && (!baseUrl || baseUrl.includes('api.openai.com'))) baseUrl = 'http://localhost:11434/v1'
                    if (t === 'openai' && !baseUrl) baseUrl = 'https://api.openai.com/v1'
                    setForm({ ...form, type: t, baseUrl })
                  }}
                >
                  <option value="openai">{uiText('Settings.OpenaiCompatible2')}</option>
                  <option value="ollama">{uiText('Settings.OllamaLocal')}</option>
                  <option value="custom">{uiText('Settings.Custom')}</option>
                </Select>
              </Field>
            </div>
            <Field label={uiText('Settings.BaseUrlIncludeV')} required hint={form.type === 'ollama' ? uiText('Settings.OllamaDefaultHttpLocalhostV') : uiText('Settings.EGHttpsApiDeepseekCom')}>
              <Input mono value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('Settings.ModelName')} required hint={form.type === 'ollama' ? uiText('Settings.QwenCoderB') : uiText('Settings.EGDeepseekChatOrGpt')}>
                <Input mono value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
              </Field>
              <Field label="API Key" hint={form.id ? (form.hasKey ? uiText('Settings.LeaveBlankToKeepTheSaved') : uiText('Settings.NotSet')) : uiText('Settings.StoredInTheSystemKeychain')}>
                <Input mono type="password" value={form.apiKey} disabled={form.removeApiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={form.id && form.hasKey ? uiText('Settings.LeaveBlankToKeep') : 'sk-...'} />
              </Field>
            </div>
            {form.id && form.hasKey && (
              <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                <input type="checkbox" className="accent-[var(--primary)]" checked={form.removeApiKey} onChange={(e) => setForm({ ...form, removeApiKey: e.target.checked, apiKey: e.target.checked ? '' : form.apiKey })} />
                {uiText('Settings.ClearStoredApiKey')}</label>
            )}
            <div className="grid grid-cols-3 gap-3">
              <Field label="Temperature"><Input mono value={form.temperature} onChange={(e) => setForm({ ...form, temperature: e.target.value })} /></Field>
              <Field label="Max Tokens"><Input mono value={form.maxTokens} onChange={(e) => setForm({ ...form, maxTokens: e.target.value })} /></Field>
              <Field label={uiText('Settings.TimeoutMs')}><Input mono value={form.timeoutMs} onChange={(e) => setForm({ ...form, timeoutMs: e.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={uiText('Settings.InputPriceUsdPerMillionTokens')} hint={uiText('Settings.OptionalSetToToDisableCost')}>
                <Input mono value={form.inputPricePer1M} onChange={(e) => setForm({ ...form, inputPricePer1M: e.target.value })} placeholder="0" />
              </Field>
              <Field label={uiText('Settings.OutputPriceUsdPerMillionTokens')} hint={uiText('Settings.ExampleInputOutput')}>
                <Input mono value={form.outputPricePer1M} onChange={(e) => setForm({ ...form, outputPricePer1M: e.target.value })} placeholder="0" />
              </Field>
            </div>
            {testResult && (
              <div className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]', testResult.ok ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400' : 'border-destructive/30 bg-destructive/8 text-destructive')}>
                {testResult.ok ? <CheckCircle2 size={14} className="mt-[2px] shrink-0" /> : <XCircle size={14} className="mt-[2px] shrink-0" />}
                <span className="break-all">{testResult.message}</span>
              </div>
            )}
          </div>
        )}
      </Modal>

      <div className="mt-6 space-y-4">
        <AiUsageCard />
        <RedactionCard />
        <McpCard />
      </div>
    </div>
  )
}

// ------------------------------ AI 用量与预算 ------------------------------

function AiUsageCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const confirm = useApp((s) => s.confirm)
  const toast = useApp((s) => s.toast)
  const [usage, setUsage] = useState<AiUsageStats | null>(null)
  const [budget, setBudget] = useState(String(settings.aiMonthlyTokenBudget || 0))

  const refresh = async (): Promise<void> => {
    try {
      setUsage(await api.ai.usage())
    } catch {
      setUsage(null)
    }
  }

  useEffect(() => {
    void refresh()
    setBudget(String(settings.aiMonthlyTokenBudget || 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.aiMonthlyTokenBudget])

  const saveBudget = async (): Promise<void> => {
    const n = Math.max(0, Math.round(Number(budget) || 0))
    await updateSettings({ aiMonthlyTokenBudget: n })
    toast('success', n > 0 ? uiText('Settings.MonthlyBudgetSetToTokens', n.toLocaleString()) : uiText('Settings.MonthlyLimitRemoved'))
    void refresh()
  }

  const pct = usage && usage.budgetTokens > 0 ? Math.min(100, Math.round((usage.monthTokens / usage.budgetTokens) * 100)) : 0
  const maxDay = usage ? Math.max(1, ...usage.days.map((d) => d.tokens)) : 1

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" />  {uiText('Settings.TokenUsageBudget')}</div>
        <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={() => void refresh()}>{uiText('Common.Refresh')}</Button>
      </div>
      {!usage ? (
        <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
      ) : (
        <>
          <div className="usage-summary grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.ThisMonth')}</div>
              <div className="mt-0.5 text-[18px] font-semibold">{usage.monthTokens.toLocaleString()}</div>
              <div className="text-[10.5px] text-muted-foreground">{uiText('Settings.Input2')} {usage.monthPromptTokens.toLocaleString()}  {uiText('Settings.Output')} {usage.monthCompletionTokens.toLocaleString()}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.EstimatedCost')}</div>
              <div className="mt-0.5 text-[18px] font-semibold">${usage.monthCostUsd.toFixed(4)}</div>
              <div className="text-[10.5px] text-muted-foreground">{usage.monthRequests}  {uiText('Settings.RequestsTotal')}{usage.totalCostUsd.toFixed(4)}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">{uiText('Settings.MonthlyBudgetTokens')}</div>
              <div className="mt-1 flex items-center gap-1.5">
                <Input className="h-7 min-w-0 flex-1 text-[12px]" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} />
                <Button variant="outline" size="xs" icon={<Save size={11} />} onClick={() => void saveBudget()}>{uiText('Common.Save')}</Button>
              </div>
              <div className="text-[10.5px] text-muted-foreground">{uiText('Settings.UnlimitedRequestsStopAtTheLimit')}</div>
            </div>
          </div>
          {usage.budgetTokens > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>{uiText('Settings.BudgetUsed')}</span>
                <span className={pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-amber-600' : ''}>{pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn('h-full rounded-full transition-all', pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
          {usage.days.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('Settings.DailyTokensOverTheLastDays')}</div>
              <div className="flex h-12 items-end gap-[3px]">
                {usage.days.map((d) => (
                  <div key={d.date} title={`${d.date}：${d.tokens.toLocaleString()} tokens · $${d.costUsd.toFixed(4)}`} className="min-w-[4px] flex-1 rounded-t bg-primary/50 hover:bg-primary" style={{ height: `${Math.max(2, Math.round((d.tokens / maxDay) * 100))}%` }} />
                ))}
              </div>
            </div>
          )}
          {usage.byModel.length > 0 && (
            <div className="mt-3 overflow-hidden rounded-lg border border-border">
              <table className="w-full text-[11.5px]">
                <thead className="bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Settings.Model2')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Requests')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Input2')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Common.Output')}</th><th className="px-2.5 py-1.5 text-right font-medium">{uiText('Settings.Cost')}</th></tr></thead>
                <tbody>
                  {usage.byModel.map((m) => (
                    <tr key={m.providerName + m.model} className="border-t border-border">
                      <td className="px-2.5 py-1.5">{m.providerName ? `${m.providerName} · ` : ''}{m.model || '—'}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.requests}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.promptTokens.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.completionTokens.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 text-right">{m.costUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">{uiText('Settings.EstimatesUseTheConfiguredInputAnd')}</span>
            <Button
              variant="ghost"
              size="xs"
              icon={<Trash2 size={11} />}
              onClick={async () => {
                const ok = await confirm({ title: uiText('Settings.ClearAiUsage'), message: uiText('Settings.DeleteAllUsageAndCostRecords'), tone: 'danger', confirmLabel: uiText('Common.Clear') })
                if (!ok) return
                await api.ai.clearUsage()
                toast('success', uiText('Settings.UsageCleared'))
                void refresh()
              }}
            >
              {uiText('Settings.ClearUsage')}</Button>
          </div>
        </>
      )}
    </Card>
  )
}

// ------------------------------ AI 脱敏规则 ------------------------------

function RedactionCard(): React.JSX.Element {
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


// ------------------------------ MCP Client / Server ------------------------------

interface McpFormState {
  id?: string
  name: string
  transport: 'stdio' | 'http'
  command: string
  argsText: string
  envText: string
  url: string
  headersText: string
  enabled: boolean
}

function McpCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const confirm = useApp((s) => s.confirm)
  const toast = useApp((s) => s.toast)
  const [servers, setServers] = useState<McpServerConfig[]>([])
  const [status, setStatus] = useState<{ running: boolean; port: number; url: string; token: string; error?: string } | null>(null)
  const [form, setForm] = useState<McpFormState | null>(null)
  const [portDraft, setPortDraft] = useState(String(settings.mcpServerPort || 3927))
  const [testing, setTesting] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)

  const refresh = async (): Promise<void> => {
    try {
      const [list, st] = await Promise.all([api.ai.listMcpServers(), api.ai.mcpServerStatus()])
      setServers(list)
      setStatus(st)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void refresh()
    setPortDraft(String(settings.mcpServerPort || 3927))
  }, [settings.mcpServerPort, settings.mcpServerEnabled])

  const openEdit = (srv: McpServerConfig): void => {
    setForm({
      id: srv.id,
      name: srv.name,
      transport: srv.transport,
      command: srv.command ?? '',
      argsText: (srv.args ?? []).join('\n'),
      envText: Object.keys(srv.env ?? {}).length ? JSON.stringify(srv.env, null, 2) : '',
      url: srv.url ?? '',
      headersText: Object.keys(srv.headers ?? {}).length ? JSON.stringify(srv.headers, null, 2) : '',
      enabled: srv.enabled
    })
  }

  const saveForm = async (): Promise<void> => {
    if (!form) return
    if (!form.name.trim()) return toast('warning', uiText('Settings.EnterServerName'))
    let env: Record<string, string> = {}
    let headers: Record<string, string> = {}
    try {
      if (form.envText.trim()) env = JSON.parse(form.envText) as Record<string, string>
    } catch (e) {
      return toast('error', uiText('Settings.InvalidEnvironmentVariablesJson') + (e as Error).message)
    }
    try {
      if (form.headersText.trim()) headers = JSON.parse(form.headersText) as Record<string, string>
    } catch (e) {
      return toast('error', uiText('Settings.InvalidHeadersJson') + (e as Error).message)
    }
    setSaving(true)
    try {
      await api.ai.saveMcpServer({
        id: form.id,
        name: form.name.trim(),
        transport: form.transport,
        command: form.transport === 'stdio' ? form.command.trim() : undefined,
        args: form.transport === 'stdio' ? form.argsText.split(/\r?\n/).map((a) => a.trim()).filter(Boolean) : undefined,
        env: form.transport === 'stdio' && Object.keys(env).length ? env : undefined,
        url: form.transport === 'http' ? form.url.trim() : undefined,
        headers: form.transport === 'http' && Object.keys(headers).length ? headers : undefined,
        enabled: form.enabled
      })
      toast('success', form.id ? uiText('Settings.McpServerUpdated') : uiText('Settings.McpServerAdded'))
      setForm(null)
      void refresh()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const testServer = async (srv: McpServerConfig): Promise<void> => {
    setTesting((t) => ({ ...t, [srv.id]: true }))
    try {
      const res = await api.ai.testMcpServer(srv.id)
      if (res.ok) toast('success', `「${srv.name}」${res.message}`)
      else toast('error', uiText('Connections.Failed', srv.name, res.message))
    } finally {
      setTesting((t) => ({ ...t, [srv.id]: false }))
    }
  }

  const serverConfigSnippet = (): string => {
    const url = status?.url || `http://127.0.0.1:${settings.mcpServerPort || 3927}/mcp`
    return JSON.stringify(
      {
        mcpServers: {
          'developer-workbench': {
            type: 'http',
            url,
            headers: status?.token ? { Authorization: `Bearer ${status.token}` } : {}
          }
        }
      },
      null,
      2
    )
  }

  return (
    <Card>
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" />  {uiText('Settings.McpIntegration')}</div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
        {uiText('Settings.UseModelContextProtocolToConnect')} <b>Client</b>  {uiText('Settings.ConnectExternalServersToAgentMode')} <b>Server</b>  {uiText('Settings.ProvideReadOnlyQueriesToClients')}</p>

      {/* 内置 MCP Server */}
      <div className="mb-4 rounded-lg border border-border bg-panel p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold">
            {uiText('Settings.BuiltInMcpServer')} <Badge color={status?.running ? 'green' : 'gray'}>{status?.running ? uiText('Settings.ListeningOn', status.port) : uiText('Settings.Stopped')}</Badge>
            {status?.error && <span className="text-[11px] text-destructive">{status.error}</span>}
          </div>
          <Toggle checked={settings.mcpServerEnabled} onChange={(v) => void updateSettings({ mcpServerEnabled: v })} />
        </div>
        {settings.mcpServerEnabled && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">{uiText('Settings.ListeningPort')}</span>
              <Input className="h-7 w-[90px] text-[12px]" value={portDraft} onChange={(e) => setPortDraft(e.target.value)} />
              <Button
                variant="outline"
                size="xs"
                icon={<Save size={11} />}
                onClick={async () => {
                  const n = Number(portDraft)
                  if (!Number.isInteger(n) || n < 1024 || n > 65535) return toast('warning', uiText('Settings.ChooseAPortFromTo'))
                  await updateSettings({ mcpServerPort: n })
                  setTimeout(() => void refresh(), 400)
                  toast('success', uiText('Settings.McpServerPortUpdated'))
                }}
              >
                {uiText('Settings.SavePort')}</Button>
              <span className="text-muted-foreground">{uiText('Settings.AccessTokenBearer')}</span>
              <code className="max-w-[220px] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{status?.token || uiText('Settings.Generating')}</code>
              <Button variant="ghost" size="xs" onClick={() => { if (status?.token) { void navigator.clipboard.writeText(status.token); toast('success', uiText('Settings.TokenCopied')) } }}>{uiText('Settings.CopyToken')}</Button>
              <Button variant="ghost" size="xs" onClick={() => { void updateSettings({ mcpServerToken: '' }).then(() => setTimeout(() => void refresh(), 400)); toast('info', uiText('Settings.GenerateANewToken')) }}>{uiText('Settings.ResetToken')}</Button>
            </div>
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              {uiText('Settings.ReadOnlyToolsForDatabaseMetadata')}</div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => { void navigator.clipboard.writeText(serverConfigSnippet()); toast('success', uiText('Settings.McpConfigurationCopied')) }}>{uiText('Settings.CopyMcpConfiguration')}</Button>
              <span className="font-mono text-[10.5px] text-muted-foreground">{status?.url || `http://127.0.0.1:${settings.mcpServerPort}/mcp`}</span>
            </div>
            <pre className="selectable max-h-[130px] overflow-auto rounded-md border border-border bg-card p-2 font-mono text-[10.5px] leading-relaxed">{serverConfigSnippet()}</pre>
          </div>
        )}
      </div>

      {/* 外部 MCP Servers */}
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[12.5px] font-semibold">{uiText('Settings.ExternalMcpServers')}{servers.length}）</div>
        <Button
          variant="outline"
          size="xs"
          icon={<Plus size={12} />}
          onClick={() => setForm({ name: '', transport: 'stdio', command: '', argsText: '', envText: '', url: '', headersText: '', enabled: true })}
        >
          {uiText('Settings.AddMcpServer')}</Button>
      </div>
      {servers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('Settings.AddAnExternalServerToMake')}</div>
      ) : (
        <div className="space-y-1.5">
          {servers.map((srv) => (
            <div key={srv.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-[12px]">
              <Badge color={srv.transport === 'http' ? 'purple' : 'blue'}>{srv.transport}</Badge>
              <span className="min-w-0 shrink-0 max-w-[160px] truncate font-medium">{srv.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{srv.transport === 'http' ? srv.url : [srv.command, ...(srv.args ?? [])].join(' ')}</span>
              <Badge color={srv.enabled ? 'green' : 'gray'}>{srv.enabled ? uiText('Common.Enabled') : uiText('Settings.Disabled')}</Badge>
              <Button variant="ghost" size="xs" loading={!!testing[srv.id]} onClick={() => void testServer(srv)}>{uiText('Common.Test')}</Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={async () => {
                  try {
                    await api.ai.saveMcpServer({ id: srv.id, name: srv.name, transport: srv.transport, command: srv.command, args: srv.args, env: srv.env, url: srv.url, headers: srv.headers, enabled: !srv.enabled })
                    void refresh()
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                {srv.enabled ? uiText('Settings.Disable') : uiText('Settings.Enable')}
              </Button>
              <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => openEdit(srv)}><Pencil size={12} /></IconButton>
              <IconButton
                size="sm"
                title={uiText('Common.Delete')}
                onClick={async () => {
                  const ok = await confirm({ title: uiText('Settings.DeleteMcpServer'), message: uiText('Settings.RemoveMcpConfiguration', srv.name), tone: 'danger', confirmLabel: uiText('Common.Delete') })
                  if (!ok) return
                  await api.ai.deleteMcpServer(srv.id).catch(() => undefined)
                  void refresh()
                }}
              >
                <Trash2 size={12} className="text-destructive" />
              </IconButton>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? uiText('Settings.EditMcpServer') : uiText('Settings.AddMcpServer')}
        width={600}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setForm(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void saveForm()}>{uiText('Common.Save')}</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[12px] font-medium">{uiText('Common.Name')}</div>
                <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={uiText('Settings.EGFilesystemOrGithub')} />
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium">{uiText('Settings.Transport')}</div>
                <Select value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value as 'stdio' | 'http' })}>
                  <option value="stdio">{uiText('Settings.StdioLocalCommand')}</option>
                  <option value="http">Streamable HTTP</option>
                </Select>
              </div>
            </div>
            {form.transport === 'stdio' ? (
              <>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.Command')}</div>
                  <Input mono value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder={uiText('Settings.EGNpx')} />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.ArgumentsOnePerLine')}</div>
                  <textarea className="field h-[84px] resize-none py-2 font-mono text-[11.5px]" value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/tmp'} />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.EnvironmentVariablesJsonOptional')}</div>
                  <textarea className="field h-[64px] resize-none py-2 font-mono text-[11.5px]" value={form.envText} onChange={(e) => setForm({ ...form, envText: e.target.value })} placeholder={'{ "GITHUB_TOKEN": "..." }'} />
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="mb-1 text-[12px] font-medium">URL</div>
                  <Input mono value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="http://127.0.0.1:3000/mcp" />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.HeadersOptionalJson')}</div>
                  <textarea className="field h-[64px] resize-none py-2 font-mono text-[11.5px]" value={form.headersText} onChange={(e) => setForm({ ...form, headersText: e.target.value })} placeholder={'{ "Authorization": "Bearer ..." }'} />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <input type="checkbox" className="accent-[var(--primary)]" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              {uiText('Settings.EnableToolsInAgentMode')}</label>
          </div>
        )}
      </Modal>
    </Card>
  )
}

// ------------------------------ SQL 执行与安全 ------------------------------

function SqlSection(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [knownHosts, setKnownHosts] = useState<Record<string, string> | null>(null)

  useEffect(() => {
    void api.connections.knownHosts().then(setKnownHosts).catch(() => setKnownHosts({}))
  }, [])

  const modes: { key: SqlExecutionMode; title: string; desc: string }[] = [
    { key: 'auto', title: uiText('Settings.Automatic'), desc: uiText('Settings.RunReadOnlyStatementsAutomaticallyConfirm') },
    { key: 'mixed', title: uiText('Settings.MixedDefault'), desc: uiText('Settings.AssessEachStatementRunSafeReads') },
    { key: 'manual', title: uiText('Settings.Manual'), desc: uiText('Settings.ConfirmEveryStatementIncludingSelect') }
  ]

  const setMode = async (m: SqlExecutionMode): Promise<void> => {
    await updateSettings({ sqlExecutionMode: m })
    toast('success', uiText('Settings.SqlModeChangedTo', modes.find((x) => x.key === m)?.title))
  }

  return (
    <div>
      <SectionTitle title={uiText('Common.SqlSafety')} desc={uiText('Settings.ChooseWhenToConfirmSqlStatements')} />
      <div className="space-y-2.5">
        {modes.map((m) => (
          <button key={m.key} className={cn('flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors', settings.sqlExecutionMode === m.key ? 'border-primary bg-primary/5 ring-1 ring-primary/25' : 'border-border bg-card hover:border-primary/40')} onClick={() => void setMode(m.key)}>
            <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border', settings.sqlExecutionMode === m.key ? 'border-primary' : 'border-muted-foreground/40')}>
              {settings.sqlExecutionMode === m.key && <span className="h-2 w-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">{m.title}</span>
              <span className="mt-1 block text-[12px] leading-relaxed text-muted-foreground">{m.desc}</span>
            </span>
          </button>
        ))}
      </div>

      <Card className="mt-4">
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-emerald-600" />  {uiText('Settings.AlwaysOnSafeguards')}</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>{uiText('Settings.AiGeneratedSqlRequiresConfirmationEven')}</li>
          <li>{uiText('Settings.CheckTheTargetEnvironmentCarefullyBefore')}</li>
          <li>{uiText('Settings.DestructiveOperationsAndUnfilteredUpdatesOr')}</li>
          <li>{uiText('Settings.EachStatementIsClassifiedByType')}</li>
        </ul>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-primary" />  {uiText('Settings.TrustedSshHostKeys')}</div>
          <Badge color="gray">{knownHosts ? Object.keys(knownHosts).length : 0}  {uiText('Common.Items')}</Badge>
        </div>
        <div className="mb-2 text-[12px] text-muted-foreground">{uiText('Settings.VerifyTheFingerprintOnFirstConnection')}</div>
        {knownHosts === null ? (
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
        ) : Object.keys(knownHosts).length === 0 ? (
          <div className="text-[12px] text-muted-foreground">{uiText('Settings.NoTrustedHosts')}</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-[12px]">
              <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">host:port</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Settings.Fingerprint')}</th><th className="w-[70px] px-2 py-1.5"></th></tr></thead>
              <tbody>
                {Object.entries(knownHosts).map(([k, v]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="px-2.5 py-1.5 font-mono">{k}</td>
                    <td className="break-all px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">{v}</td>
                    <td className="px-2 py-1.5 text-right">
                      <IconButton
                        size="sm"
                        title={uiText('Settings.RemoveFingerprint')}
                        onClick={async () => {
                          const ok = await useApp.getState().confirm({ title: uiText('Settings.RemoveTrustedFingerprint'), message: uiText('Settings.RemoveTheFingerprintForYouWill', k), tone: 'danger', confirmLabel: uiText('Common.Delete') })
                          if (!ok) return
                          await api.connections.removeKnownHost(k)
                          setKnownHosts(await api.connections.knownHosts())
                        }}
                      >
                        <Trash2 size={13} className="text-destructive" />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ShellRulesCard />
      <NetworkApiCard />
    </div>
  )
}

// ------------------------------ Shell 危险命令规则 ------------------------------

function ShellRulesCard(): React.JSX.Element {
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

// ------------------------------ 网络代理与 API Cookie ------------------------------

function NetworkApiCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [proxy, setProxy] = useState(settings.apiProxyUrl ?? '')
  const [cookies, setCookies] = useState<Awaited<ReturnType<typeof api.api.listCookies>>>([])

  const loadCookies = async (): Promise<void> => {
    try {
      setCookies(await api.api.listCookies())
    } catch {
      setCookies([])
    }
  }

  useEffect(() => {
    setProxy(settings.apiProxyUrl ?? '')
  }, [settings.apiProxyUrl])

  useEffect(() => {
    void loadCookies()
  }, [])

  return (
    <Card className="mt-4">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Globe size={15} className="text-primary" />  {uiText('Settings.ApiNetworkSettings')}</div>
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('Settings.HttpHttpsProxy')}</div>
          <div className="flex items-center gap-2">
            <Input mono className="max-w-[360px]" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder={uiText('Settings.EGHttpBlankForSystem')} />
            <Button
              variant="primary"
              size="sm"
              icon={<Save size={12} />}
              onClick={async () => {
                await updateSettings({ apiProxyUrl: proxy.trim() })
                toast('success', proxy.trim() ? uiText('Settings.ApiProxySaved') : uiText('Settings.SystemNetworkRestored'))
              }}
            >
              {uiText('Settings.SaveProxy')}</Button>
          </div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{uiText('Settings.ConfigureTheHttpProxyForApi')}</div>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-3">
          <div>
            <div className="text-[12.5px] font-medium">{uiText('Settings.SaveAndSendCookies')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">{uiText('Settings.ApplyDomainPathExpiryAndSecure')}</div>
          </div>
          <Toggle checked={settings.apiUseCookies} onChange={(v) => void updateSettings({ apiUseCookies: v })} />
        </div>

        <div className="border-t border-border pt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12px] font-medium text-foreground/80">{uiText('Settings.Cookies')}{cookies.length}）</div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="xs" icon={<RefreshCw size={11} />} onClick={() => void loadCookies()}>{uiText('Common.Refresh')}</Button>
              <Button
                variant="ghost"
                size="xs"
                icon={<Trash2 size={11} />}
                disabled={cookies.length === 0}
                onClick={async () => {
                  await api.api.clearCookies()
                  setCookies([])
                }}
              >
                {uiText('Settings.ClearCookies')}</Button>
            </div>
          </div>
          {cookies.length === 0 ? (
            <div className="text-[11.5px] text-muted-foreground">{uiText('Settings.NoCookies')}</div>
          ) : (
            <div className="max-h-[160px] overflow-auto rounded-lg border border-border">
              <table className="w-full text-[11.5px]">
                <thead className="bg-panel text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Settings.Domain')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Common.Name')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Common.Value')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Settings.CookieExpires')}</th>
                  </tr>
                </thead>
                <tbody>
                  {cookies.map((c, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-2 py-1 font-mono">
                        {c.domain}{c.path}
                        <div className="text-muted-foreground">{[c.secure && 'Secure', c.httpOnly && 'HttpOnly'].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="px-2 py-1 font-mono">{c.name}</td>
                      <td className="max-w-[280px] truncate px-2 py-1 font-mono text-muted-foreground" title={c.value}>{c.value}</td>
                      <td className="whitespace-nowrap px-2 py-1">{c.expires ? fmtTime(c.expires) : uiText('Settings.CookieSession')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

// ------------------------------ 快捷键 ------------------------------

const SHORTCUT_META: { key: string; label: string; desc: string }[] = [
  { key: 'globalSearch', get label() { return uiText('Settings.GlobalSearch') }, get desc() { return uiText('Settings.FindConnectionsTablesAndApiRequests') } },
  { key: 'commandPalette', get label() { return uiText('Settings.CommandPalette') }, get desc() { return uiText('Settings.RunCommandsOpenModulesAndChange') } },
  { key: 'newTab', get label() { return uiText('Settings.NewTab') }, get desc() { return uiText('Settings.NewSqlEditorTab') } },
  { key: 'newWindow', get label() { return uiText('Common.NewWindow') }, get desc() { return uiText('Settings.OpenASeparateWindowWithShared') } },
  { key: 'closeTab', get label() { return uiText('Settings.CloseTab') }, get desc() { return uiText('Settings.CloseActiveTab') } },
  { key: 'executeSql', get label() { return uiText('Settings.ExecuteSqlInTheEditor') }, get desc() { return uiText('Settings.RunCurrentOrSelectedStatement') } },
  { key: 'toggleAi', get label() { return uiText('Settings.ToggleAiAssistant') }, get desc() { return uiText('Settings.ToggleAiPanel') } },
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

function ShortcutsSection(): React.JSX.Element {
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

// ------------------------------ 数据与备份 ------------------------------

type RestoreOpts = { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }

interface RestoreResult {
  connections: number
  environments: number
  aiProviders: number
  collections: number
  items: number
  apiEnvironments: number
  settings: boolean
}

function BackupSection(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const [includeSecrets, setIncludeSecrets] = useState(false)
  const [exported, setExported] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [restoreText, setRestoreText] = useState('')
  const [opts, setOpts] = useState<Required<RestoreOpts>>({ connections: true, environments: true, aiProviders: true, api: true, settings: true })
  const [lastResult, setLastResult] = useState<RestoreResult | null>(null)

  const afterRestore = async (): Promise<void> => {
    const st = useApp.getState()
    await st.init()
    await st.refreshConnections()
    await st.refreshEnvironments()
    void useAiStore.getState().refreshProviders()
    useApiTree.getState().bump()
  }

  const doExportFile = async (kind: 'all' | 'connections' | 'collections' | 'envvars' | 'layout'): Promise<void> => {
    setBusy(kind)
    try {
      const res = await api.backup.exportToFile(kind, includeSecrets)
      if (res) toast('success', uiText('Settings.ExportedTo', fmtBytes(res.size), res.path))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doExportText = async (): Promise<void> => {
    setBusy('text')
    try {
      const text = await api.backup.exportAll(includeSecrets)
      setExported(text)
      toast('success', uiText('Settings.BackupGeneratedCopyAndSaveIt', fmtBytes(new Blob([text]).size)))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const confirmRestore = async (): Promise<boolean> => {
    return confirm({
      title: uiText('Settings.RestoreBackup'),
      message: uiText('Settings.RestoreTheSelectedDataExistingConfiguration'),
      details: [uiText('Settings.ReEnterAnyCredentialsOmittedFrom'), uiText('Settings.BackUpTheCurrentConfigurationFirst')],
      tone: 'danger',
      confirmLabel: uiText('Settings.ConfirmRestore'),
      requireCheck: uiText('Settings.IUnderstandThatMatchingIdsWill')
    })
  }

  const describe = (r: RestoreResult): string => uiText('Settings.RestoredConnectionsEnvironmentsModelsCollectionsRequests', r.connections, r.environments, r.aiProviders, r.collections, r.items, r.apiEnvironments, r.settings ? uiText('Settings.SettingsRestored') : '')

  const doRestoreFile = async (): Promise<void> => {
    setBusy('restore-file')
    try {
      const ok = await confirmRestore()
      if (!ok) return
      const res = await api.backup.restoreFromFile(opts)
      if (res) {
        setLastResult(res)
        toast('success', describe(res))
        await afterRestore()
      }
    } catch (e) {
      toast('error', uiText('Common.RestoreFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doRestoreText = async (): Promise<void> => {
    if (!restoreText.trim()) return toast('warning', uiText('Settings.PasteBackupJsonFirst'))
    setBusy('restore-text')
    try {
      const ok = await confirmRestore()
      if (!ok) return
      const res = await api.backup.restoreText(restoreText, opts)
      setLastResult(res)
      toast('success', describe(res))
      setRestoreText('')
      await afterRestore()
    } catch (e) {
      toast('error', uiText('Common.RestoreFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SectionTitle title={uiText('Common.DataBackup')} desc={uiText('Settings.BackUpOrRestoreConnectionsEnvironments')} />

      <Card>
        <div className="mb-3 text-[13px] font-semibold">{uiText('Common.Export')}</div>
        <label className="mb-3 flex items-start gap-2 rounded-lg border border-border bg-panel p-3 text-[12px] leading-relaxed text-muted-foreground">
          <input type="checkbox" className="mt-[3px] accent-[var(--primary)]" checked={includeSecrets} onChange={(e) => setIncludeSecrets(e.target.checked)} />
          <span>
            <b className={includeSecrets ? 'text-destructive' : ''}>{uiText('Settings.IncludeSecretsNotRecommended')}</b>{uiText('Settings.IncludesEncryptedSecretsProtectExportedFiles')}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Download size={13} />} loading={busy === 'all'} onClick={() => void doExportFile('all')}>{uiText('Settings.ExportAllToFile')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'connections'} onClick={() => void doExportFile('connections')}>{uiText('Settings.ConnectionsOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'collections'} onClick={() => void doExportFile('collections')}>{uiText('Settings.ApiCollectionsOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'envvars'} onClick={() => void doExportFile('envvars')}>{uiText('Settings.ApiVariablesOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'layout'} onClick={() => void doExportFile('layout')}>{uiText('Settings.LayoutOnly')}</Button>
          <Button variant="ghost" size="sm" loading={busy === 'text'} onClick={() => void doExportText()}>{uiText('Settings.GenerateJson')}</Button>
        </div>
        {exported && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('Settings.FullBackup')}{fmtBytes(new Blob([exported]).size)}）</span>
              <div className="flex gap-1">
                <Button variant="ghost" size="xs" onClick={() => { void navigator.clipboard.writeText(exported).then(() => toast('success', uiText('ApiClient.Copied'))).catch(() => toast('error', uiText('Common.CopyFailed'))) }}>{uiText('Common.Copy')}</Button>
                <Button variant="ghost" size="xs" onClick={() => setExported('')}>{uiText('Common.Hide')}</Button>
              </div>
            </div>
            <Textarea readOnly className="field-mono h-[120px] text-[11px]" value={exported} />
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Common.Restore')}</div>
        <div className="mb-3 grid grid-cols-2 gap-2 text-[12.5px] md:grid-cols-3">
          {(
            [
              ['connections', uiText('Common.Connections')],
              ['environments', uiText('Common.Environments')],
              ['aiProviders', uiText('Settings.AiModelSettings')],
              ['api', uiText('Settings.ApiCollectionsEnvironmentsAndHistory')],
              ['settings', uiText('Settings.SettingsAndLayout')]
            ] as [keyof RestoreOpts, string][]
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" className="accent-[var(--primary)]" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Upload size={13} />} loading={busy === 'restore-file'} onClick={() => void doRestoreFile()}>{uiText('Settings.RestoreFromFile')}</Button>
        </div>
        <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('Settings.OrPasteBackupJson')}</div>
        <Textarea className="field-mono h-[100px] text-[11px]" placeholder='{"version":1,"exportedAt":...,"connections":[...]}' value={restoreText} onChange={(e) => setRestoreText(e.target.value)} />
        <div className="mt-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><AlertTriangle size={12} />  {uiText('Settings.OnlyRestoreTrustedBackupsEncryptedCredentials')}</div>
          <Button variant="outline" size="sm" loading={busy === 'restore-text'} disabled={!restoreText.trim()} onClick={() => void doRestoreText()}>{uiText('Settings.RestoreFromText')}</Button>
        </div>
        {lastResult && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 size={14} className="mt-[2px] shrink-0" />
            {describe(lastResult)}
          </div>
        )}
      </Card>
    </div>
  )
}

// ------------------------------ 关于 ------------------------------

function AboutSection(): React.JSX.Element {
  const info = useApp((s) => s.info)
  const updateSettings = useApp((s) => s.updateSettings)
  const settings = useApp((s) => s.settings)
  const rows: [string, string][] = info
    ? [
        [uiText('Settings.Version'), `v${info.version}`],
        [uiText('Settings.Platform'), info.platform],
        [uiText('Settings.DataDirectory'), info.userData],
        [uiText('Settings.LogFile'), info.logFile],
        [uiText('Settings.Credentials'), info.usingSystemKeychain ? uiText('Settings.SystemKeychainKeychainLibsecretDpapi') : uiText('Settings.LocalEncryptionSystemKeychainUnavailable')]
      ]
    : []

  return (
    <div>
      <SectionTitle title={uiText('Settings.AboutDeveloperWorkbench')} desc={uiText('Settings.DatabasesRemoteServersApisAndAi')} />
      <Card>
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-[18px] font-bold text-primary-foreground">DW</div>
          <div>
            <div className="text-[15px] font-semibold">Developer Workbench</div>
            <div className="text-[12px] text-muted-foreground">{uiText('Settings.ElectronReactTypescriptMacosWindowsAnd')}</div>
          </div>
        </div>
        <table className="w-full text-[12.5px]">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-t border-border">
                <td className="w-[120px] py-2 text-muted-foreground">{k}</td>
                <td className="selectable break-all py-2 font-mono text-[11.5px]">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {info && !info.usingSystemKeychain && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-[12px] leading-relaxed text-amber-700 dark:text-amber-400">
            {uiText('Settings.NoSystemKeychainDetectedCredentialsUse')}</div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Settings.Features')}</div>
        <div className="grid grid-cols-1 gap-2 text-[12.5px] md:grid-cols-2">
          {[
            [uiText('Settings.Databases'), uiText('Settings.SqlEditingSchemasDataErDiagrams')],
            [uiText('Settings.AiSqlAssistant'), uiText('Settings.GenerateExplainOptimizeAndFixSql')],
            [uiText('Settings.SshAndSftp'), uiText('Settings.InteractiveShellsJumpHostsFileTransfer')],
            [uiText('Settings.Redis'), uiText('Settings.BrowseAndEditKeysManageTtl')],
            ['Elasticsearch', uiText('Settings.ClustersIndexesDocumentsDslAndAggregations')],
            ['API Client', uiText('Settings.RequestsVariablesScriptsCollectionsAndPostman')],
            [uiText('Settings.AiAssistant'), uiText('Settings.ShareContextAndApproveToolsAcross')],
            [uiText('Settings.SecurityAndAudit'), uiText('Settings.EncryptedCredentialsSshFingerprintsConfirmationsAnd')]
          ].map(([t, d]) => (
            <div key={t} className="rounded-lg border border-border bg-panel p-2.5">
              <div className="font-medium">{t}</div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Settings.Compatibility')}</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>{uiText('Settings.OracleUsesThinModeEnableTcp')}</li>
          <li>{uiText('Settings.TheElasticsearchVClientMayRequire')}</li>
          <li>{uiText('Settings.UseAnOpenaiCompatibleApiOr')}</li>
          <li>{uiText('Settings.SettingsConnectionsAndLogsAreStored')}</li>
        </ul>
      </Card>

      <div className="mt-4 flex items-center justify-end gap-4">
        <button
          className="text-[11.5px] text-primary underline hover:text-primary/80"
          onClick={async () => {
            await updateSettings({ onboardingDone: false })
            useApp.getState().setActiveModule('dashboard')
          }}
        >
          {uiText('Settings.ShowWelcomeGuide')}</button>
        <button
          className="text-[11.5px] text-muted-foreground underline hover:text-foreground"
          onClick={async () => {
            const ok = await useApp.getState().confirm({ title: uiText('Settings.ResetSettings'), message: uiText('Settings.ResetAppearanceSqlModeShortcutsAnd'), tone: 'danger', confirmLabel: uiText('Settings.Reset'), requireCheck: uiText('Settings.IConfirmRestoringDefaults') })
            if (!ok) return
            await updateSettings({ ...settings, theme: 'light', editorFontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace', editorFontSize: 13, uiScale: 1, animations: true, sqlExecutionMode: 'mixed', shortcuts: { ...DEFAULT_SHORTCUTS } })
            useApp.getState().toast('success', uiText('Settings.DefaultsRestored'))
          }}
        >
          {uiText('Settings.ResetSettings')}</button>
      </div>
    </div>
  )
}