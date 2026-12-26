import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Bot, CheckCircle2, Pencil, Plus, Trash2, XCircle } from 'lucide-react'
import { type AiProvider, type AiProviderInput, type AiProviderType } from '@shared/types'
import { useApp } from '../../store/appStore'
import { useAiStore } from '../../store/aiStore'
import { api, cn, errMsg, fmtTime } from '../../lib/utils'
import { Badge, Button, Field, IconButton, Input, Modal, Select, Spinner } from '../../components/ui'
import { SectionTitle, Card } from './shared'
import { AiUsageCard } from './AiUsageCard'
import { RedactionCard } from './RedactionCard'
import { McpCard } from './McpCard'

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

export function AiSection(): React.JSX.Element {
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
