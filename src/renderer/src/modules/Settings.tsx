import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Keyboard,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle
} from 'lucide-react'
import { DEFAULT_SHORTCUTS, type AiProvider, type AiProviderInput, type AiProviderType, type AppSettings, type SqlExecutionMode } from '@shared/types'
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
}

const emptyProviderForm: ProviderForm = { name: '', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '', hasKey: false, removeApiKey: false, temperature: '0.2', maxTokens: '4096', timeoutMs: '30000' }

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
    setForm({ id: p.id, name: p.name, type: p.type, baseUrl: p.baseUrl, model: p.model, apiKey: '', hasKey: p.secretKeys.includes('apiKey'), removeApiKey: false, temperature: String(p.temperature), maxTokens: String(p.maxTokens), timeoutMs: String(p.timeoutMs) })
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
            {testResult && (
              <div className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]', testResult.ok ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400' : 'border-destructive/30 bg-destructive/8 text-destructive')}>
                {testResult.ok ? <CheckCircle2 size={14} className="mt-[2px] shrink-0" /> : <XCircle size={14} className="mt-[2px] shrink-0" />}
                <span className="break-all">{testResult.message}</span>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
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
    </div>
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

      <div className="mt-4 flex justify-end">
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