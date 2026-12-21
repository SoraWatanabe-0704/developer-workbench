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
        <div className="mx-auto max-w-[880px] px-6 py-5">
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
    toast('success', '外观设置已保存')
  }

  return (
    <div>
      <SectionTitle title="通用与外观" desc="主题、编辑器字体与界面缩放。设置会自动保存到本机。" />
      <div className="space-y-4">
        <Card>
          <div className="mb-2 text-[13px] font-semibold">主题</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['light', '浅色', '#ffffff', '#f6f7f9'],
                ['dark', '深色', '#1e293b', '#0f172a'],
                ['system', '跟随系统', '#94a3b8', '#475569']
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
          <div className="mb-3 text-[13px] font-semibold">编辑器</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="字体（CSS font-family）">
              <Input mono value={draft.editorFontFamily} onChange={(e) => setDraft({ ...draft, editorFontFamily: e.target.value })} placeholder={'"JetBrains Mono", Menlo, Consolas, monospace'} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="字号（px）">
                <Input type="number" min={10} max={24} value={draft.editorFontSize} onChange={(e) => setDraft({ ...draft, editorFontSize: Number(e.target.value) })} />
              </Field>
              <Field label="界面缩放">
                <Select value={String(draft.uiScale)} onChange={(e) => setDraft({ ...draft, uiScale: Number(e.target.value) })}>
                  {[0.85, 0.9, 1, 1.1, 1.2, 1.25].map((v) => (
                    <option key={v} value={v}>{Math.round(v * 100)}%</option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-border bg-panel p-3 font-mono text-[13px] leading-relaxed" style={{ fontFamily: draft.editorFontFamily, fontSize: draft.editorFontSize }}>
            <span className="text-muted-foreground">-- 预览：</span> SELECT id, name FROM users WHERE status = 'active' LIMIT 20;
          </div>
          <div className="mt-3 flex justify-end">
            <Button variant="primary" size="sm" icon={<Save size={13} />} onClick={() => void saveDraft()}>保存编辑器设置</Button>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold">界面语言</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">切换界面语言（核心导航与首页已支持中 / 英，其余模块将逐步补齐翻译）。</div>
            </div>
            <Select className="w-[160px]" value={settings.locale ?? 'zh-CN'} onChange={(e) => void updateSettings({ locale: e.target.value as AppSettings['locale'] })}>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </Select>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[13px] font-semibold">界面动画</div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">关闭后禁用过渡与动效，适合追求极致响应或远程桌面环境。</div>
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
    if (!form.baseUrl.trim() || !form.model.trim()) return toast('warning', '请先填写 Base URL 与模型名称')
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
    if (!form.name.trim()) return toast('warning', '请输入配置名称')
    if (!form.baseUrl.trim()) return toast('warning', '请输入 Base URL')
    if (!form.model.trim()) return toast('warning', '请输入模型名称')
    setSaving(true)
    try {
      if (form.id) await api.ai.updateProvider({ ...toInput(form), id: form.id })
      else await api.ai.createProvider(toInput(form))
      toast('success', form.id ? '模型配置已更新' : '模型配置已添加')
      setForm(null)
      await refresh()
    } catch (e) {
      toast('error', '保存失败：' + errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const testRow = async (p: AiProvider): Promise<void> => {
    setRowTesting((t) => ({ ...t, [p.id]: true }))
    try {
      const res = await api.ai.testProvider({ id: p.id, name: p.name, type: p.type, baseUrl: p.baseUrl, model: p.model, temperature: p.temperature, maxTokens: p.maxTokens, timeoutMs: p.timeoutMs })
      if (res.ok) toast('success', `「${p.name}」可用：${res.message}`)
      else toast('error', `「${p.name}」不可用：${res.message}`)
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setRowTesting((t) => ({ ...t, [p.id]: false }))
    }
  }

  const removeRow = async (p: AiProvider): Promise<void> => {
    const ok = await confirm({ title: '删除模型配置', message: `确定删除「${p.name}」吗？保存的 API Key 会一并从安全存储中删除。`, tone: 'danger', confirmLabel: '删除', requireCheck: '我确认删除该模型配置' })
    if (!ok) return
    try {
      await api.ai.removeProvider(p.id)
      toast('success', '已删除')
      await refresh()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  return (
    <div>
      <SectionTitle title="AI 模型" desc="配置 OpenAI 兼容接口、Ollama 本地模型或任意自定义端点。API Key 通过系统安全存储（Keychain / libsecret）加密保存，不会写入配置文件或日志。未配置模型时，Text2SQL、SQL 优化、AI 助手等能力不可用。" />
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => { setTestResult(null); setForm({ ...emptyProviderForm }) }}>
          添加模型配置
        </Button>
      </div>
      {providers === null ? (
        <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner /> 加载中…</div>
      ) : providers.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-10 text-center">
          <Bot size={28} className="text-muted-foreground" />
          <div className="text-[13px] font-medium">尚未配置 AI 模型</div>
          <div className="max-w-[460px] text-[12px] leading-relaxed text-muted-foreground">支持：OpenAI 兼容（DeepSeek / 通义千问 / Moonshot / 智谱 / OpenAI 等，填写 Base URL + 模型名即可）、Ollama（如 http://localhost:11434/v1，模型如 qwen2.5-coder）。</div>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {providers.map((p, idx) => (
            <Card key={p.id} className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Bot size={18} /></div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold">{p.name}</span>
                  <Badge color="blue">{p.type === 'openai' ? 'OpenAI 兼容' : p.type === 'ollama' ? 'Ollama' : '自定义'}</Badge>
                  {idx === 0 && <Badge color="green">默认</Badge>}
                  {p.secretKeys.includes('apiKey') ? <Badge color="gray">已保存 API Key</Badge> : <Badge color="amber">未设置 API Key</Badge>}
                </div>
                <div className="mt-1 break-all font-mono text-[11.5px] text-muted-foreground">{p.baseUrl} · 模型 {p.model}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">温度 {p.temperature} · 最大输出 {p.maxTokens} tokens · 超时 {p.timeoutMs}ms · 更新于 {fmtTime(p.updatedAt)}</div>
                {(p.inputPricePer1M > 0 || p.outputPricePer1M > 0) && (
                  <div className="mt-0.5 text-[11px] text-muted-foreground">计费：输入 ${p.inputPricePer1M}/1M · 输出 ${p.outputPricePer1M}/1M Token</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="outline" size="xs" loading={!!rowTesting[p.id]} onClick={() => void testRow(p)}>测试</Button>
                <IconButton size="sm" title="编辑" onClick={() => openEdit(p)}><Pencil size={13} /></IconButton>
                <IconButton size="sm" title="删除" onClick={() => void removeRow(p)}><Trash2 size={13} className="text-destructive" /></IconButton>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? '编辑模型配置' : '添加模型配置'}
        width={560}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setForm(null)}>取消</Button>
            <Button variant="outline" size="md" loading={testing} onClick={() => void testForm()}>测试连接</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void saveForm()}>保存</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="配置名称" required>
                <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="如：DeepSeek / 本地 Qwen" />
              </Field>
              <Field label="接口类型">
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
                  <option value="openai">OpenAI 兼容（OpenAI / DeepSeek / 通义 / Moonshot…）</option>
                  <option value="ollama">Ollama（本地模型）</option>
                  <option value="custom">自定义</option>
                </Select>
              </Field>
            </div>
            <Field label="Base URL（含 /v1）" required hint={form.type === 'ollama' ? 'Ollama 默认：http://localhost:11434/v1' : '如 https://api.deepseek.com/v1 或 https://dashscope.aliyuncs.com/compatible-mode/v1'}>
              <Input mono value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="模型名称" required hint={form.type === 'ollama' ? '如 qwen2.5-coder:7b' : '如 deepseek-chat / gpt-4o-mini / qwen-plus'}>
                <Input mono value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
              </Field>
              <Field label="API Key" hint={form.id ? (form.hasKey ? '已安全保存；留空保持不变，勾选下方可清除' : '尚未设置') : '将写入系统安全存储'}>
                <Input mono type="password" value={form.apiKey} disabled={form.removeApiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={form.id && form.hasKey ? '••••••••（留空不修改）' : 'sk-...'} />
              </Field>
            </div>
            {form.id && form.hasKey && (
              <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                <input type="checkbox" className="accent-[var(--primary)]" checked={form.removeApiKey} onChange={(e) => setForm({ ...form, removeApiKey: e.target.checked, apiKey: e.target.checked ? '' : form.apiKey })} />
                清除已保存的 API Key
              </label>
            )}
            <div className="grid grid-cols-3 gap-3">
              <Field label="Temperature"><Input mono value={form.temperature} onChange={(e) => setForm({ ...form, temperature: e.target.value })} /></Field>
              <Field label="Max Tokens"><Input mono value={form.maxTokens} onChange={(e) => setForm({ ...form, maxTokens: e.target.value })} /></Field>
              <Field label="超时（ms）"><Input mono value={form.timeoutMs} onChange={(e) => setForm({ ...form, timeoutMs: e.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="输入单价（美元 / 百万 Token）" hint="可选，用于费用估算；0 表示不计算费用">
                <Input mono value={form.inputPricePer1M} onChange={(e) => setForm({ ...form, inputPricePer1M: e.target.value })} placeholder="0" />
              </Field>
              <Field label="输出单价（美元 / 百万 Token）" hint="例如 DeepSeek：输入 0.27 / 输出 1.10">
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
    toast('success', n > 0 ? `月度 Token 预算已设置为 ${n.toLocaleString()}` : '已取消月度预算限制')
    void refresh()
  }

  const pct = usage && usage.budgetTokens > 0 ? Math.min(100, Math.round((usage.monthTokens / usage.budgetTokens) * 100)) : 0
  const maxDay = usage ? Math.max(1, ...usage.days.map((d) => d.tokens)) : 1

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" /> Token 用量与月度预算</div>
        <Button variant="ghost" size="xs" icon={<RefreshCw size={12} />} onClick={() => void refresh()}>刷新</Button>
      </div>
      {!usage ? (
        <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">本月 Token</div>
              <div className="mt-0.5 text-[18px] font-semibold">{usage.monthTokens.toLocaleString()}</div>
              <div className="text-[10.5px] text-muted-foreground">输入 {usage.monthPromptTokens.toLocaleString()} · 输出 {usage.monthCompletionTokens.toLocaleString()}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">本月估算费用</div>
              <div className="mt-0.5 text-[18px] font-semibold">${usage.monthCostUsd.toFixed(4)}</div>
              <div className="text-[10.5px] text-muted-foreground">{usage.monthRequests} 次请求 · 累计 ${usage.totalCostUsd.toFixed(4)}</div>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="text-[11px] text-muted-foreground">月度预算（Token）</div>
              <div className="mt-1 flex items-center gap-1.5">
                <Input className="h-7 w-[110px] text-[12px]" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} />
                <Button variant="outline" size="xs" icon={<Save size={11} />} onClick={() => void saveBudget()}>保存</Button>
              </div>
              <div className="text-[10.5px] text-muted-foreground">0 = 不限制；超出预算后 AI 调用会被阻止</div>
            </div>
          </div>
          {usage.budgetTokens > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>本月预算使用进度</span>
                <span className={pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-amber-600' : ''}>{pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={cn('h-full rounded-full transition-all', pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
          {usage.days.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[11.5px] text-muted-foreground">近 30 天每日 Token</div>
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
                <thead className="bg-panel text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">模型</th><th className="px-2.5 py-1.5 text-right font-medium">请求</th><th className="px-2.5 py-1.5 text-right font-medium">输入</th><th className="px-2.5 py-1.5 text-right font-medium">输出</th><th className="px-2.5 py-1.5 text-right font-medium">费用（$）</th></tr></thead>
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
            <span className="text-[11px] text-muted-foreground">费用按各模型配置的「美元 / 百万 Token」单价估算；未配置单价的模型费用记为 0。</span>
            <Button
              variant="ghost"
              size="xs"
              icon={<Trash2 size={11} />}
              onClick={async () => {
                const ok = await confirm({ title: '清空 AI 用量统计', message: '将删除所有历史 Token 用量与费用记录（不影响对话记录与模型配置）。', tone: 'danger', confirmLabel: '清空' })
                if (!ok) return
                await api.ai.clearUsage()
                toast('success', '用量统计已清空')
                void refresh()
              }}
            >
              清空统计
            </Button>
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
      if (!r.pattern.trim()) return toast('warning', `规则「${r.name}」的正则表达式不能为空`)
      try {
        new RegExp(r.pattern, 'g')
      } catch (e) {
        return toast('error', `规则「${r.name}」的正则无效：${(e as Error).message}`)
      }
    }
    setSaving(true)
    try {
      await updateSettings({ aiRedaction: { enabled: nextEnabled, rules: nextRules } })
      toast('success', 'AI 脱敏规则已保存')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-emerald-600" /> AI 发送前脱敏</div>
        <Toggle
          checked={enabled}
          onChange={(v) => {
            setEnabled(v)
            void save(rules, v)
          }}
        />
      </div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
        开启后，所有发给 AI 模型的内容（对话、授权上下文、SQL / Redis / ES / API 等 AI 技能）在发送前都会按下方规则自动遮盖敏感信息；AI 面板的上下文卡片会显示「脱敏 N 处」并支持预览原文与遮盖效果。
      </p>
      <div className="mb-2 overflow-hidden rounded-lg border border-border">
        <table className="w-full text-[11.5px]">
          <thead className="bg-panel text-muted-foreground">
            <tr>
              <th className="w-[42px] px-2 py-1.5 text-left font-medium">启用</th>
              <th className="w-[110px] px-2 py-1.5 text-left font-medium">名称</th>
              <th className="px-2 py-1.5 text-left font-medium">正则表达式（JS）</th>
              <th className="w-[110px] px-2 py-1.5 text-left font-medium">替换为</th>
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
                  <IconButton size="sm" title="删除规则" onClick={() => setRules(rules.filter((_, idx) => idx !== i))}>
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
          onClick={() => setRules([...rules, { id: `rule_${Date.now()}`, name: '自定义规则', pattern: '', replacement: '[已脱敏]', enabled: true }])}
        >
          添加规则
        </Button>
        <Button variant="primary" size="xs" icon={<Save size={12} />} loading={saving} onClick={() => void save()}>
          保存脱敏规则
        </Button>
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
          恢复默认规则
        </Button>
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
    if (!form.name.trim()) return toast('warning', '请输入服务器名称')
    let env: Record<string, string> = {}
    let headers: Record<string, string> = {}
    try {
      if (form.envText.trim()) env = JSON.parse(form.envText) as Record<string, string>
    } catch (e) {
      return toast('error', '环境变量不是合法 JSON：' + (e as Error).message)
    }
    try {
      if (form.headersText.trim()) headers = JSON.parse(form.headersText) as Record<string, string>
    } catch (e) {
      return toast('error', 'Headers 不是合法 JSON：' + (e as Error).message)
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
      toast('success', form.id ? 'MCP 服务器已更新' : 'MCP 服务器已添加')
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
      else toast('error', `「${srv.name}」连接失败：${res.message}`)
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
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" /> MCP 集成（Client / Server）</div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
        MCP（Model Context Protocol）让工作台与外部 AI 工具互通：作为 <b>Client</b> 连接外部 MCP Server 并把工具提供给全局 Agent；作为 <b>Server</b> 把工作台的只读查询能力暴露给 Claude Code / Cursor 等支持 MCP 的工具。
      </p>

      {/* 内置 MCP Server */}
      <div className="mb-4 rounded-lg border border-border bg-panel p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold">
            内置 MCP Server
            <Badge color={status?.running ? 'green' : 'gray'}>{status?.running ? `运行中 · 127.0.0.1:${status.port}` : '未启动'}</Badge>
            {status?.error && <span className="text-[11px] text-destructive">{status.error}</span>}
          </div>
          <Toggle checked={settings.mcpServerEnabled} onChange={(v) => void updateSettings({ mcpServerEnabled: v })} />
        </div>
        {settings.mcpServerEnabled && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">监听端口</span>
              <Input className="h-7 w-[90px] text-[12px]" value={portDraft} onChange={(e) => setPortDraft(e.target.value)} />
              <Button
                variant="outline"
                size="xs"
                icon={<Save size={11} />}
                onClick={async () => {
                  const n = Number(portDraft)
                  if (!Number.isInteger(n) || n < 1024 || n > 65535) return toast('warning', '端口需在 1024-65535 之间')
                  await updateSettings({ mcpServerPort: n })
                  setTimeout(() => void refresh(), 400)
                  toast('success', 'MCP Server 端口已更新并重新应用')
                }}
              >
                保存端口
              </Button>
              <span className="text-muted-foreground">访问 Token（Bearer）</span>
              <code className="max-w-[220px] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{status?.token || '（自动生成中…）'}</code>
              <Button variant="ghost" size="xs" onClick={() => { if (status?.token) { void navigator.clipboard.writeText(status.token); toast('success', '已复制 Token') } }}>复制 Token</Button>
              <Button variant="ghost" size="xs" onClick={() => { void updateSettings({ mcpServerToken: '' }).then(() => setTimeout(() => void refresh(), 400)); toast('info', '将重新生成 Token') }}>重置 Token</Button>
            </div>
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              提供只读工具：db_list_connections / db_schema / db_query / redis_command（仅安全命令）/ es_search / recent_logs / http_get。仅监听本机 127.0.0.1，并通过 Bearer Token 鉴权。
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => { void navigator.clipboard.writeText(serverConfigSnippet()); toast('success', '已复制 MCP 客户端配置 JSON') }}>复制 MCP 配置 JSON</Button>
              <span className="font-mono text-[10.5px] text-muted-foreground">{status?.url || `http://127.0.0.1:${settings.mcpServerPort}/mcp`}</span>
            </div>
            <pre className="selectable max-h-[130px] overflow-auto rounded-md border border-border bg-card p-2 font-mono text-[10.5px] leading-relaxed">{serverConfigSnippet()}</pre>
          </div>
        )}
      </div>

      {/* 外部 MCP Servers */}
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[12.5px] font-semibold">外部 MCP Server（Client，{servers.length}）</div>
        <Button
          variant="outline"
          size="xs"
          icon={<Plus size={12} />}
          onClick={() => setForm({ name: '', transport: 'stdio', command: '', argsText: '', envText: '', url: '', headersText: '', enabled: true })}
        >
          添加 MCP Server
        </Button>
      </div>
      {servers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">还没有外部 MCP Server。添加后，其工具会在「Agent 模式」中可用（每次调用仍需确认）。</div>
      ) : (
        <div className="space-y-1.5">
          {servers.map((srv) => (
            <div key={srv.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-[12px]">
              <Badge color={srv.transport === 'http' ? 'purple' : 'blue'}>{srv.transport}</Badge>
              <span className="min-w-0 shrink-0 max-w-[160px] truncate font-medium">{srv.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{srv.transport === 'http' ? srv.url : [srv.command, ...(srv.args ?? [])].join(' ')}</span>
              <Badge color={srv.enabled ? 'green' : 'gray'}>{srv.enabled ? '已启用' : '已停用'}</Badge>
              <Button variant="ghost" size="xs" loading={!!testing[srv.id]} onClick={() => void testServer(srv)}>测试</Button>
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
                {srv.enabled ? '停用' : '启用'}
              </Button>
              <IconButton size="sm" title="编辑" onClick={() => openEdit(srv)}><Pencil size={12} /></IconButton>
              <IconButton
                size="sm"
                title="删除"
                onClick={async () => {
                  const ok = await confirm({ title: '删除 MCP Server', message: `确定删除「${srv.name}」的 MCP 配置吗？`, tone: 'danger', confirmLabel: '删除' })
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
        title={form?.id ? '编辑 MCP Server' : '添加 MCP Server'}
        width={600}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setForm(null)}>取消</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void saveForm()}>保存</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[12px] font-medium">名称</div>
                <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="如 filesystem / github" />
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium">传输方式</div>
                <Select value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value as 'stdio' | 'http' })}>
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="http">Streamable HTTP</option>
                </Select>
              </div>
            </div>
            {form.transport === 'stdio' ? (
              <>
                <div>
                  <div className="mb-1 text-[12px] font-medium">启动命令</div>
                  <Input mono value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="如 npx" />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">参数（每行一个）</div>
                  <textarea className="field h-[84px] resize-none py-2 font-mono text-[11.5px]" value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/tmp'} />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">环境变量（JSON，可选）</div>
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
                  <div className="mb-1 text-[12px] font-medium">Headers（JSON，可选）</div>
                  <textarea className="field h-[64px] resize-none py-2 font-mono text-[11.5px]" value={form.headersText} onChange={(e) => setForm({ ...form, headersText: e.target.value })} placeholder={'{ "Authorization": "Bearer ..." }'} />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <input type="checkbox" className="accent-[var(--primary)]" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              启用（工具会提供给全局 Agent）
            </label>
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
    { key: 'auto', title: '自动模式（auto）', desc: '只读语句（SELECT / SHOW / EXPLAIN / DESCRIBE）自动执行；写操作（INSERT / UPDATE / DELETE）与 DDL、危险语句执行前要求确认。' },
    { key: 'mixed', title: '混合模式（mixed，默认）', desc: '逐条分类判断：手写只读安全语句自动执行；写操作、DDL、无 WHERE 的 DELETE/UPDATE、跨库语句、生产环境下的语句逐条确认；AI 生成的 SQL 不论读写一律确认；DROP / TRUNCATE 等需要勾选+输入确认词的双重确认。' },
    { key: 'manual', title: '手动模式（manual）', desc: '任何 SQL 语句（包括 SELECT）执行前都需要确认，适合生产环境或审慎操作习惯。' }
  ]

  const setMode = async (m: SqlExecutionMode): Promise<void> => {
    await updateSettings({ sqlExecutionMode: m })
    toast('success', `SQL 执行模式已切换为：${modes.find((x) => x.key === m)?.title}`)
  }

  return (
    <div>
      <SectionTitle title="SQL 执行与安全" desc="控制 SQL 编辑器中语句执行前的确认策略；生产环境的连接始终比普通环境更严格。" />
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
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-emerald-600" /> 安全策略说明（始终生效）</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>AI 生成的 SQL 永远不能绕过确认：在 SQL 编辑器中标记为「AI 生成」的语句（无论 SELECT 还是写操作）执行前一律弹窗人工确认；内部 AI 只读查询工具经主进程独立只读校验后执行；所有 AI 生成并执行的操作都会在日志中标记「AI 生成」。</li>
          <li>生产环境（环境管理中标记为生产、类型为 production 或名称含 prod 的环境）默认关闭 AI 自动执行，写操作一律确认。</li>
          <li>危险语句（DROP / TRUNCATE / 无 WHERE 的 UPDATE/DELETE、EXPLAIN ANALYZE 写语句、数据修改 CTE、SELECT INTO 建表等）按高危处理，需要额外勾选，必要时输入确认词。</li>
          <li>每个 SQL 执行在提交前都会先做静态分类（类型、风险等级、目标表、是否跨库），并写入操作日志。</li>
        </ul>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-primary" /> 已信任的 SSH 主机指纹（known_hosts）</div>
          <Badge color="gray">{knownHosts ? Object.keys(knownHosts).length : 0} 个</Badge>
        </div>
        <div className="mb-2 text-[12px] text-muted-foreground">首次连接 SSH 服务器时会展示指纹并要求信任（TOFU）。如果服务器重装或指纹变化，连接会被拒绝，需要先在此删除旧指纹后重新信任。</div>
        {knownHosts === null ? (
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
        ) : Object.keys(knownHosts).length === 0 ? (
          <div className="text-[12px] text-muted-foreground">暂无已信任主机</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-[12px]">
              <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">host:port</th><th className="px-2.5 py-1.5 text-left font-medium">指纹</th><th className="w-[70px] px-2 py-1.5"></th></tr></thead>
              <tbody>
                {Object.entries(knownHosts).map(([k, v]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="px-2.5 py-1.5 font-mono">{k}</td>
                    <td className="break-all px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">{v}</td>
                    <td className="px-2 py-1.5 text-right">
                      <IconButton
                        size="sm"
                        title="删除该指纹"
                        onClick={async () => {
                          const ok = await useApp.getState().confirm({ title: '删除已信任指纹', message: `确定删除 ${k} 的主机指纹吗？下次连接时会重新要求信任新指纹。`, tone: 'danger', confirmLabel: '删除' })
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
      if (!r.pattern.trim()) return toast('warning', `规则「${r.name}」的正则不能为空`)
      try {
        new RegExp(r.pattern, 'i')
      } catch (e) {
        return toast('error', `规则「${r.name}」的正则无效：${(e as Error).message}`)
      }
    }
    setSaving(true)
    try {
      await updateSettings({ shellDangerRules: next })
      toast('success', 'Shell 危险命令规则已保存')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-amber-600" /> Shell 危险命令规则</div>
        <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
          生产环境拒绝执行高危命令
          <Toggle checked={settings.shellDenyHighRiskInProduction} onChange={(v) => void updateSettings({ shellDenyHighRiskInProduction: v })} />
        </label>
      </div>
      <p className="mb-2 text-[12px] leading-relaxed text-muted-foreground">
        用于 AI 生成的 Shell 命令与 SSH 运维 Agent 的风险识别。可添加自定义正则规则（名称包含「高危」时按高危处理）；开启「生产环境拒绝执行高危命令」后，生产环境连接上的高危命令会被直接拦截。
      </p>
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-[11.5px]">
          <thead className="bg-panel text-muted-foreground">
            <tr>
              <th className="w-[42px] px-2 py-1.5 text-left font-medium">启用</th>
              <th className="w-[170px] px-2 py-1.5 text-left font-medium">规则名称</th>
              <th className="px-2 py-1.5 text-left font-medium">正则表达式（不区分大小写）</th>
              <th className="w-[36px] px-2 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => (
              <tr key={r.id} className="border-t border-border">
                <td className="px-2 py-1.5"><input type="checkbox" className="accent-[var(--primary)]" checked={r.enabled} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, enabled: e.target.checked } : x)))} /></td>
                <td className="px-2 py-1.5"><input className="field-sm w-full" value={r.name} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)))} /></td>
                <td className="px-2 py-1.5"><input className="field-sm w-full font-mono text-[11px]" value={r.pattern} onChange={(e) => setRules(rules.map((x, idx) => (idx === i ? { ...x, pattern: e.target.value } : x)))} /></td>
                <td className="px-1 py-1.5"><IconButton size="sm" title="删除规则" onClick={() => setRules(rules.filter((_, idx) => idx !== i))}><Trash2 size={12} className="text-destructive" /></IconButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button variant="outline" size="xs" icon={<Plus size={12} />} onClick={() => setRules([...rules, { id: `shell_${Date.now()}`, name: '自定义危险规则', pattern: '', enabled: true }])}>添加规则</Button>
        <Button variant="primary" size="xs" icon={<Save size={12} />} loading={saving} onClick={() => void save()}>保存规则</Button>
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
  const [cookies, setCookies] = useState<{ domain: string; name: string; value: string }[]>([])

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
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Globe size={15} className="text-primary" /> API 调试网络</div>
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[12px] font-medium text-foreground/80">HTTP / HTTPS 代理</div>
          <div className="flex items-center gap-2">
            <Input mono className="max-w-[360px]" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="如 http://127.0.0.1:7890，留空使用系统网络设置" />
            <Button
              variant="primary"
              size="sm"
              icon={<Save size={12} />}
              onClick={async () => {
                await updateSettings({ apiProxyUrl: proxy.trim() })
                toast('success', proxy.trim() ? 'API 代理已设置（对 API Client 请求生效）' : '已恢复为系统网络设置')
              }}
            >
              保存代理
            </Button>
          </div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">配置后，API Client 的 HTTP 请求与 SSE / WebSocket 连接会走该代理。</div>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-3">
          <div>
            <div className="text-[12.5px] font-medium">自动保存并发送 Cookie</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">开启后，响应中的 Set-Cookie 会按域名保存，后续请求自动附带 Cookie Header（会话级，重启清空）。</div>
          </div>
          <Toggle checked={settings.apiUseCookies} onChange={(v) => void updateSettings({ apiUseCookies: v })} />
        </div>

        <div className="border-t border-border pt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12px] font-medium text-foreground/80">已保存 Cookie（{cookies.length}）</div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="xs" icon={<RefreshCw size={11} />} onClick={() => void loadCookies()}>刷新</Button>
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
                清空 Cookie
              </Button>
            </div>
          </div>
          {cookies.length === 0 ? (
            <div className="text-[11.5px] text-muted-foreground">暂无 Cookie</div>
          ) : (
            <div className="max-h-[160px] overflow-auto rounded-lg border border-border">
              <table className="w-full text-[11.5px]">
                <thead className="bg-panel text-muted-foreground"><tr><th className="px-2 py-1 text-left font-medium">域名</th><th className="px-2 py-1 text-left font-medium">名称</th><th className="px-2 py-1 text-left font-medium">值</th></tr></thead>
                <tbody>
                  {cookies.map((c, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-2 py-1 font-mono">{c.domain}</td>
                      <td className="px-2 py-1 font-mono">{c.name}</td>
                      <td className="max-w-[280px] truncate px-2 py-1 font-mono text-muted-foreground" title={c.value}>{c.value}</td>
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
  { key: 'globalSearch', label: '全局搜索', desc: '快速搜索连接、数据库表、API 请求并打开' },
  { key: 'commandPalette', label: '命令面板', desc: '执行任意命令（打开模块、新建终端、切换主题等）' },
  { key: 'newTab', label: '新建标签页', desc: '打开 SQL 编辑器 / 终端等新标签页的选择器' },
  { key: 'newWindow', label: '新建窗口', desc: '打开一个独立的新窗口（共享连接与数据，可把标签页拖到不同窗口并行工作）' },
  { key: 'closeTab', label: '关闭当前标签页', desc: '关闭当前激活的标签页' },
  { key: 'executeSql', label: '执行 SQL（SQL 编辑器内）', desc: '执行当前语句 / 选中语句' },
  { key: 'toggleAi', label: '显示 / 隐藏 AI 助手面板', desc: '切换右侧统一 AI 助手' },
  { key: 'openSettings', label: '打开设置', desc: '跳转到设置模块' }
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
        toast('warning', `组合键 ${shortcutLabel(combo)} 已被「${label}」占用，请换一个`)
        return
      }
      void updateSettings({ shortcuts: { ...settings.shortcuts, [cur]: combo } }).then(() => toast('success', `快捷键已更新为 ${shortcutLabel(combo)}`))
      setRecording(null)
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [recording, settings.shortcuts, updateSettings, toast])

  return (
    <div>
      <SectionTitle title="快捷键" desc="点击右侧组合键后按下新的按键组合即可修改（Esc 取消）。快捷键在全局生效（输入框内打字时不会触发单键或普通组合键，带 Mod 的组合键除外）。" />
      <Card className="!p-0">
        <table className="w-full text-[12.5px]">
          <thead className="bg-panel text-[11.5px] text-muted-foreground"><tr><th className="px-4 py-2 text-left font-medium">功能</th><th className="px-4 py-2 text-left font-medium">说明</th><th className="w-[180px] px-4 py-2 text-left font-medium">快捷键</th></tr></thead>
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
                        title="点击后按下新的组合键"
                      >
                        {isRec ? '请按下组合键…' : shortcutLabel(combo)}
                      </button>
                      {!isDefault && (
                        <IconButton size="sm" title="恢复默认" onClick={() => void updateSettings({ shortcuts: { ...settings.shortcuts, [m.key]: DEFAULT_SHORTCUTS[m.key] } })}>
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
        <span className="text-[11.5px] text-muted-foreground">组合键写法：Mod = macOS 的 ⌘ / Windows/Linux 的 Ctrl；可叠加 Shift、Alt。</span>
        <Button
          variant="outline"
          size="sm"
          icon={<RotateCcw size={13} />}
          onClick={async () => {
            await updateSettings({ shortcuts: { ...DEFAULT_SHORTCUTS } })
            toast('success', '已恢复全部默认快捷键')
          }}
        >
          全部恢复默认
        </Button>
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
      if (res) toast('success', `已导出（${fmtBytes(res.size)}）：${res.path}`)
    } catch (e) {
      toast('error', '导出失败：' + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doExportText = async (): Promise<void> => {
    setBusy('text')
    try {
      const text = await api.backup.exportAll(includeSecrets)
      setExported(text)
      toast('success', `已生成完整备份（${fmtBytes(new Blob([text]).size)}），可复制保存`)
    } catch (e) {
      toast('error', '导出失败：' + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const confirmRestore = async (): Promise<boolean> => {
    return confirm({
      title: '恢复备份',
      message: '恢复会按所选范围导入备份中的配置，同 ID 的现有连接/环境/集合等会被覆盖或合并。',
      details: ['AES 加密保存的凭据（密码、私钥、API Key）不会包含在导出文件中，恢复后需要重新填写。', '建议恢复前先导出一份当前配置作为备份。'],
      tone: 'danger',
      confirmLabel: '确认恢复',
      requireCheck: '我已知晓恢复会覆盖同 ID 的现有配置'
    })
  }

  const describe = (r: RestoreResult): string => `恢复完成：连接 ${r.connections} 个、环境 ${r.environments} 个、AI 模型 ${r.aiProviders} 个、API 集合 ${r.collections} 个 / 请求 ${r.items} 条、API 环境 ${r.apiEnvironments} 个${r.settings ? '、设置已恢复' : ''}。`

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
      toast('error', '恢复失败：' + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doRestoreText = async (): Promise<void> => {
    if (!restoreText.trim()) return toast('warning', '请先粘贴备份 JSON')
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
      toast('error', '恢复失败：' + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SectionTitle title="数据与备份" desc="导出/恢复工作台的连接、环境、AI 模型配置、API 集合与环境变量、界面布局与设置。导出文件为 JSON 格式。" />

      <Card>
        <div className="mb-3 text-[13px] font-semibold">导出</div>
        <label className="mb-3 flex items-start gap-2 rounded-lg border border-border bg-panel p-3 text-[12px] leading-relaxed text-muted-foreground">
          <input type="checkbox" className="mt-[3px] accent-[var(--primary)]" checked={includeSecrets} onChange={(e) => setIncludeSecrets(e.target.checked)} />
          <span>
            <b className={includeSecrets ? 'text-destructive' : ''}>包含敏感凭据（不推荐）</b>：勾选后导出的 JSON 中会包含连接密码 / 私钥 / API Key 的加密密文（不导出明文），恢复时需在同一台设备 / 同一数据目录下才能解密使用；请妥善保管文件，不要上传到公共位置或提交到代码仓库。
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Download size={13} />} loading={busy === 'all'} onClick={() => void doExportFile('all')}>导出全部到文件…</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'connections'} onClick={() => void doExportFile('connections')}>仅连接</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'collections'} onClick={() => void doExportFile('collections')}>仅 API 集合</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'envvars'} onClick={() => void doExportFile('envvars')}>仅 API 环境变量</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'layout'} onClick={() => void doExportFile('layout')}>仅界面布局</Button>
          <Button variant="ghost" size="sm" loading={busy === 'text'} onClick={() => void doExportText()}>生成 JSON 文本</Button>
        </div>
        {exported && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>完整备份 JSON（{fmtBytes(new Blob([exported]).size)}）</span>
              <div className="flex gap-1">
                <Button variant="ghost" size="xs" onClick={() => { void navigator.clipboard.writeText(exported).then(() => toast('success', '已复制到剪贴板')).catch(() => toast('error', '复制失败')) }}>复制</Button>
                <Button variant="ghost" size="xs" onClick={() => setExported('')}>隐藏</Button>
              </div>
            </div>
            <Textarea readOnly className="field-mono h-[120px] text-[11px]" value={exported} />
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">恢复</div>
        <div className="mb-3 grid grid-cols-2 gap-2 text-[12.5px] md:grid-cols-3">
          {(
            [
              ['connections', '连接'],
              ['environments', '环境'],
              ['aiProviders', 'AI 模型配置'],
              ['api', 'API 集合 / 环境 / 历史'],
              ['settings', '设置与布局']
            ] as [keyof RestoreOpts, string][]
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" className="accent-[var(--primary)]" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Upload size={13} />} loading={busy === 'restore-file'} onClick={() => void doRestoreFile()}>从备份文件恢复…</Button>
        </div>
        <div className="mb-1 text-[11.5px] text-muted-foreground">或粘贴备份 JSON 内容：</div>
        <Textarea className="field-mono h-[100px] text-[11px]" placeholder='{"version":1,"exportedAt":...,"connections":[...]}' value={restoreText} onChange={(e) => setRestoreText(e.target.value)} />
        <div className="mt-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><AlertTriangle size={12} /> 恢复前请确认备份来源可信；凭据（密码/密钥）不包含在备份中。</div>
          <Button variant="outline" size="sm" loading={busy === 'restore-text'} disabled={!restoreText.trim()} onClick={() => void doRestoreText()}>从文本恢复</Button>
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
        ['版本', `v${info.version}`],
        ['平台', info.platform],
        ['数据目录', info.userData],
        ['日志文件', info.logFile],
        ['凭据存储', info.usingSystemKeychain ? '系统安全存储（Keychain / libsecret / DPAPI）' : '本地加密存储（未检测到系统 Keychain，降级方案）']
      ]
    : []

  return (
    <div>
      <SectionTitle title="关于 Developer Workbench" desc="AI 驱动的一体化程序员开发与运维工作台 —— 把数据库、服务器、Redis、Elasticsearch、API 调试与 AI 助手放进同一个桌面应用。" />
      <Card>
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-[18px] font-bold text-primary-foreground">DW</div>
          <div>
            <div className="text-[15px] font-semibold">Developer Workbench</div>
            <div className="text-[12px] text-muted-foreground">Electron + React + TypeScript · 跨平台桌面端（macOS / Windows / Linux）</div>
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
            当前环境未检测到系统 Keychain 服务，密码 / 密钥使用本地加密文件保存（密钥位于数据目录，权限 0600）。在 macOS / Windows 桌面端运行时将自动使用系统安全存储。
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">功能模块</div>
        <div className="grid grid-cols-1 gap-2 text-[12.5px] md:grid-cols-2">
          {[
            ['数据库管理', 'MySQL / PostgreSQL / Oracle / SQL Server / SQLite：SQL 编辑器、表结构、数据浏览编辑、ER 关系、EXPLAIN、导入导出'],
            ['AI SQL 助手', 'Text2SQL（自然语言转 SQL）、SQL 解释 / 优化 / 错误修复，结果需人工确认后执行'],
            ['SSH 终端与 SFTP', '交互式终端、多标签、跳板机、SFTP 双栏文件管理、远端文件编辑与冲突检测'],
            ['Redis 管理', 'SCAN Key 浏览、String / Hash / List / Set / ZSet / Stream 可视化编辑、TTL、命令控制台'],
            ['Elasticsearch', '集群概览、索引管理、文档搜索与编辑、Query DSL 控制台与聚合'],
            ['API Client', 'HTTP 请求构建、环境变量、脚本（前置/测试）、集合管理、Postman / OpenAPI 导入导出'],
            ['统一 AI 助手', '对话式助手 + 上下文授权 + 工具调用（经权限与确认）、多模型提供商'],
            ['安全与审计', '凭据加密存储、SSH 主机指纹校验、危险操作双重确认、全量操作日志与导出']
          ].map(([t, d]) => (
            <div key={t} className="rounded-lg border border-border bg-panel p-2.5">
              <div className="font-medium">{t}</div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">兼容性与说明</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>Oracle 使用 oracledb thin 模式（无需安装 Instant Client）；SQL Server 需在连接配置中启用加密选项；两者适配器已完成类型检查，需在具备真实数据库的环境中联调。</li>
          <li>Elasticsearch 客户端为 v8，兼容 ES 7.14 及以上版本（7.x 集群请确保服务端兼容请求头，必要时使用兼容模式）。</li>
          <li>AI 功能需要可访问的 OpenAI 兼容接口或本地 Ollama；所有 AI 生成的写操作默认不会自动执行。</li>
          <li>本地文件存储保存在数据目录：settings / connections（加密）/ environments / api / ai / logs 等 JSON 文件，删除数据目录即恢复出厂状态。</li>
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
          重新查看新手引导
        </button>
        <button
          className="text-[11.5px] text-muted-foreground underline hover:text-foreground"
          onClick={async () => {
            const ok = await useApp.getState().confirm({ title: '恢复默认设置', message: '将主题、字体、SQL 执行模式、快捷键、界面布局恢复为默认值（不会删除连接、环境、API 集合、AI 模型配置和日志）。', tone: 'danger', confirmLabel: '恢复默认', requireCheck: '我确认恢复默认设置' })
            if (!ok) return
            await updateSettings({ ...settings, theme: 'light', editorFontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace', editorFontSize: 13, uiScale: 1, animations: true, sqlExecutionMode: 'mixed', shortcuts: { ...DEFAULT_SHORTCUTS } })
            useApp.getState().toast('success', '已恢复默认设置')
          }}
        >
          恢复默认设置
        </button>
      </div>
    </div>
  )
}