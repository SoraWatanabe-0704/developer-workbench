import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Check,
  Clock,
  Copy,
  FileUp,
  Globe,
  Loader2,
  Play,
  Plus,
  Radio,
  Save,
  Send,
  Terminal,
  Trash2,
  X
} from 'lucide-react'
import type {
  ApiAuth,
  ApiBodyType,
  ApiFolderData,
  ApiFormField,
  ApiHistoryEntry,
  ApiRequestConfig,
  ApiSendResult,
  ApiVarEnvironment,
  HttpMethod,
  KeyValueItem,
  WorkspaceTab
} from '@shared/types'
import { useApp } from '../store/appStore'
import { useApiTree } from '../store/apiTreeStore'
import { api, cn, errMsg, fmtBytes, fmtDuration, fmtTime, uid } from '../lib/utils'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Spinner } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'
import { SimpleMarkdown } from '../components/AiPanel'
import { ApiRunnerModal, ApiStreamPanel, CurlImportModal } from '../components/ApiExtras'

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

function methodColor(method: string): string {
  switch (method) {
    case 'GET': return '#16a34a'
    case 'POST': return '#d97706'
    case 'PUT': return '#2563eb'
    case 'PATCH': return '#7c3aed'
    case 'DELETE': return '#dc2626'
    case 'HEAD': return '#0891b2'
    default: return '#64748b'
  }
}
function newKV(key = '', value = ''): KeyValueItem {
  return { id: uid('kv_'), key, value, enabled: true }
}
function emptyConfig(): ApiRequestConfig {
  return {
    method: 'GET',
    url: '',
    params: [newKV()],
    headers: [newKV()],
    auth: { type: 'inherit' },
    body: { type: 'none', raw: '', formData: [], urlencoded: [] },
    scripts: { preRequest: '', test: '' }
  }
}
function normalizeConfig(raw: unknown): ApiRequestConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ApiRequestConfig>
  const base = emptyConfig()
  const fixKv = (arr: unknown): KeyValueItem[] => (Array.isArray(arr) ? (arr as KeyValueItem[]).map((x) => ({ ...x, id: x.id || uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false })) : [newKV()])
  return {
    method: (r.method && METHODS.includes(r.method) ? r.method : 'GET') as HttpMethod,
    url: r.url ?? '',
    params: fixKv(r.params),
    headers: fixKv(r.headers),
    auth: { ...base.auth, ...(r.auth ?? {}) },
    body: { ...base.body, ...(r.body ?? {}) },
    scripts: { ...base.scripts, ...(r.scripts ?? {}) },
    timeoutMs: r.timeoutMs,
    followRedirects: r.followRedirects
  }
}
const isSecretName = (k: string): boolean => /token|secret|password|key|authorization|cookie/i.test(k)

// ------------------------------ KeyValue 表格 ------------------------------

interface KVEditorProps {
  items: KeyValueItem[]
  onChange: (items: KeyValueItem[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
  maskSecret?: boolean
}
function KVEditor({ items, onChange, keyPlaceholder = 'Key', valuePlaceholder = 'Value', maskSecret = false }: KVEditorProps): React.JSX.Element {
  const update = (id: string, patch: Partial<KeyValueItem>): void => {
    const next = items.map((it) => (it.id === id ? { ...it, ...patch } : it))
    // 末行有输入时自动追加空行
    const last = next[next.length - 1]
    if (last && (last.key || last.value)) next.push(newKV())
    onChange(next)
  }
  const remove = (id: string): void => {
    const next = items.filter((it) => it.id !== id)
    onChange(next.length ? next : [newKV()])
  }
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <table className="w-full table-fixed text-[12.5px]">
        <thead className="bg-panel text-[11px] text-muted-foreground">
          <tr>
            <th className="w-[34px] px-2 py-1.5"></th>
            <th className="w-[32%] px-2 py-1.5 text-left font-medium">{keyPlaceholder}</th>
            <th className="px-2 py-1.5 text-left font-medium">{valuePlaceholder}</th>
            <th className="w-[34px] px-1 py-1.5"></th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id} className="border-t border-border">
              <td className="px-2 py-1 text-center">
                <input type="checkbox" checked={it.enabled} onChange={(e) => update(it.id, { enabled: e.target.checked })} className="accent-[var(--primary)]" />
              </td>
              <td className="px-1 py-1">
                <input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder={keyPlaceholder} value={it.key} onChange={(e) => update(it.id, { key: e.target.value })} />
              </td>
              <td className="px-1 py-1">
                <input
                  type={maskSecret && isSecretName(it.key) && !it.secret ? 'password' : 'text'}
                  className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60"
                  placeholder={valuePlaceholder}
                  value={it.value}
                  onChange={(e) => update(it.id, { value: e.target.value })}
                />
              </td>
              <td className="px-1 py-1 text-center">
                <button className="text-muted-foreground hover:text-destructive" title="删除该行" onClick={() => remove(it.id)}>
                  <X size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ------------------------------ 主体 ------------------------------

type ReqTab = 'params' | 'auth' | 'headers' | 'body' | 'scripts'
type RespTab = 'body' | 'headers' | 'tests' | 'logs'

interface AiModalState {
  title: string
  loading: boolean
  text?: string
  error?: string
  actionLabel?: string
  onAction?: () => void
}

export function ApiClient({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  const requestId = tab.params.requestId ?? ''
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const openTab = useApp((s) => s.openTab)
  const closeTab = useApp((s) => s.closeTab)
  const updateTab = useApp((s) => s.updateTab)
  const bump = useApiTree((s) => s.bump)
  const treeVersion = useApiTree((s) => s.version)

  const [reqId, setReqId] = useState(requestId)
  const [collectionId, setCollectionId] = useState(tab.params.collectionId ?? '')
  const [name, setName] = useState(tab.title)
  const [cfg, setCfg] = useState<ApiRequestConfig | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reqTab, setReqTab] = useState<ReqTab>('params')
  const [respTab, setRespTab] = useState<RespTab>('body')
  const [sending, setSending] = useState(false)
  const [response, setResponse] = useState<ApiSendResult | null>(null)
  const [envs, setEnvs] = useState<ApiVarEnvironment[]>([])
  const [activeEnv, setActiveEnv] = useState<string | null>(null)
  const [history, setHistory] = useState<ApiHistoryEntry[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [envMgrOpen, setEnvMgrOpen] = useState(false)
  const [envEdit, setEnvEdit] = useState<ApiVarEnvironment | null>(null)
  const [envSaving, setEnvSaving] = useState(false)
  const [aiModal, setAiModal] = useState<AiModalState | null>(null)
  const [genOpen, setGenOpen] = useState<{ desc: string; loading: boolean } | null>(null)
  const [bodyView, setBodyView] = useState<'pretty' | 'raw'>('pretty')
  const [apiMode, setApiMode] = useState<'http' | 'ws' | 'sse'>(tab.params.apiMode ?? 'http')
  const [runnerOpen, setRunnerOpen] = useState(false)
  const [curlOpen, setCurlOpen] = useState(false)

  const changeApiMode = (mode: 'http' | 'ws' | 'sse'): void => {
    setApiMode(mode)
    updateTab(tab.id, { params: { ...tab.params, apiMode: mode } })
  }

  const cfgRef = useRef(cfg)
  cfgRef.current = cfg
  const reqIdRef = useRef(reqId)
  reqIdRef.current = reqId
  const nameRef = useRef(name)
  nameRef.current = name
  const envRef = useRef(activeEnv)
  envRef.current = activeEnv
  const collRef = useRef(collectionId)
  collRef.current = collectionId
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const loadEnvAndHistory = useCallback(async (): Promise<void> => {
    try {
      const [es, act, hs] = await Promise.all([api.api.listEnvironments(), api.api.getActiveEnv(), api.api.history(60)])
      setEnvs(es)
      setActiveEnv(act)
      setHistory(hs)
    } catch {
      /* ignore */
    }
  }, [])

  // 首次加载 / requestId 变化：加载请求
  const loadRequest = useCallback(
    async (id: string): Promise<void> => {
      if (!id) return
      setLoadErr(null)
      try {
        const item = await api.api.getItem(id)
        if (!item) {
          setLoadErr('请求不存在，可能已被删除')
          setCfg(null)
          return
        }
        setCollectionId(item.collectionId)
        setName(item.name)
        setCfg(normalizeConfig(item.data))
        setDirty(false)
        setResponse(null)
        setReqId(id)
        setReqTab('params')
      } catch (e) {
        setLoadErr(errMsg(e))
      }
    },
    []
  )

  useEffect(() => {
    void loadRequest(requestId)
    void loadEnvAndHistory()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId])

  // 侧边栏重命名/移动后同步标题（不覆盖未保存的数据）
  useEffect(() => {
    if (!reqId) return
    void api.api.listItems().then((items) => {
      const it = items.find((x) => x.id === reqId)
      if (it) {
        setCollectionId(it.collectionId)
        if (!dirtyRef.current) setName(it.name)
      }
    }).catch(() => undefined)
  }, [treeVersion, reqId])

  const patch = (p: Partial<ApiRequestConfig>): void => {
    setCfg((c) => (c ? { ...c, ...p } : c))
    setDirty(true)
  }
  const patchAuth = (p: Partial<ApiAuth>): void => patch({ auth: { ...(cfgRef.current?.auth ?? { type: 'none' }), ...p } })
  const patchBody = (p: Partial<ApiRequestConfig['body']>): void => patch({ body: { ...(cfgRef.current?.body ?? { type: 'none' }), ...p } })
  const patchScripts = (p: Partial<ApiRequestConfig['scripts']>): void => patch({ scripts: { ...(cfgRef.current?.scripts ?? {}), ...p } })

  const save = useCallback(async (silent = false): Promise<boolean> => {
    const c = cfgRef.current
    const id = reqIdRef.current
    if (!c || !id) return false
    setSaving(true)
    try {
      const updated = await api.api.updateItem(id, { name: nameRef.current.trim() || '未命名请求', data: c })
      bump()
      updateTab(tab.id, { title: updated.name })
      setDirty(false)
      if (!silent) toast('success', '请求已保存')
      return true
    } catch (e) {
      toast('error', '保存失败：' + errMsg(e))
      return false
    } finally {
      setSaving(false)
    }
  }, [bump, toast, updateTab, tab.id])

  const resolveInherited = async (forCfg: ApiRequestConfig): Promise<{ inheritedAuth?: ApiAuth; collectionVariables?: KeyValueItem[] }> => {
    const collId = collRef.current
    try {
      const [cols, items] = await Promise.all([api.api.listCollections(), api.api.listItems(collId)])
      const col = cols.find((c) => c.id === collId)
      const collectionVariables = col?.variables ?? []
      if (forCfg.auth.type !== 'inherit') return { collectionVariables }
      let cur = items.find((i) => i.id === reqIdRef.current)
      let guard = 0
      let inheritedAuth: ApiAuth | undefined
      while (cur && guard++ < 50) {
        if (cur.type === 'folder') {
          const a = (cur.data as ApiFolderData).auth
          if (a && a.type !== 'inherit') {
            inheritedAuth = a
            break
          }
        }
        cur = cur.parentId ? items.find((i) => i.id === cur!.parentId) : undefined
      }
      if (!inheritedAuth && col?.auth && col.auth.type !== 'inherit') inheritedAuth = col.auth
      return { inheritedAuth, collectionVariables }
    } catch {
      return {}
    }
  }

  const send = useCallback(async (): Promise<void> => {
    const c = cfgRef.current
    const id = reqIdRef.current
    if (!c || !id) return
    if (!c.url.trim()) {
      toast('warning', '请输入请求 URL')
      return
    }
    setSending(true)
    setRespTab('body')
    try {
      if (dirtyRef.current) await save(true)
      const { inheritedAuth, collectionVariables } = await resolveInherited(c)
      const res = await api.api.send({
        request: c,
        inheritedAuth,
        environmentId: envRef.current,
        collectionId: collRef.current || null,
        collectionVariables,
        requestId: id,
        recipeName: nameRef.current
      })
      setResponse(res)
      if (res.variableChanges && res.variableChanges.length > 0) {
        toast('info', `脚本修改了 ${res.variableChanges.length} 个变量`)
      }
      void loadEnvAndHistory()
    } catch (e) {
      toast('error', '发送失败：' + errMsg(e))
    } finally {
      setSending(false)
    }
  }, [save, toast, loadEnvAndHistory])

  const sendRef = useRef(send)
  sendRef.current = send
  const saveRef = useRef(save)
  saveRef.current = save

  // 切换 API 环境
  const changeEnv = async (id: string): Promise<void> => {
    try {
      const next = await api.api.setActiveEnv(id || null)
      setActiveEnv(next)
      toast('success', next ? `当前环境：${envs.find((e) => e.id === next)?.name ?? next}` : '已切换为「无环境」')
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  // ---------------------------- API 环境变量管理 ----------------------------
  const openEnvMgr = (): void => {
    setEnvMgrOpen(true)
    setEnvEdit(null)
    void loadEnvAndHistory()
  }
  const startNewEnv = (): void => setEnvEdit({ id: '', name: '', vars: [newKV()], isProduction: false, createdAt: 0, updatedAt: 0 })
  const startEditEnv = (e: ApiVarEnvironment): void => setEnvEdit({ ...e, vars: e.vars.length ? e.vars.map((v) => ({ ...v })) : [newKV()] })

  const saveEnvDraft = async (): Promise<void> => {
    if (!envEdit) return
    if (!envEdit.name.trim()) return toast('warning', '请输入环境名称')
    setEnvSaving(true)
    try {
      const vars = envEdit.vars.filter((v) => v.key.trim())
      if (envEdit.id) await api.api.updateEnvironment(envEdit.id, { name: envEdit.name.trim(), vars, isProduction: envEdit.isProduction })
      else await api.api.createEnvironment({ name: envEdit.name.trim(), vars, isProduction: envEdit.isProduction })
      await loadEnvAndHistory()
      setEnvEdit(null)
      toast('success', envEdit.id ? 'API 环境已更新' : 'API 环境已创建')
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setEnvSaving(false)
    }
  }

  const removeEnvDraft = async (e: ApiVarEnvironment): Promise<void> => {
    const ok = await confirm({ title: '删除 API 环境', message: `确定删除环境「${e.name}」吗？该环境下的变量会一并删除。`, tone: 'danger', confirmLabel: '删除环境' })
    if (!ok) return
    try {
      await api.api.deleteEnvironment(e.id)
      if (activeEnv === e.id) await api.api.setActiveEnv(null)
      await loadEnvAndHistory()
      setEnvEdit(null)
      toast('success', 'API 环境已删除')
    } catch (err) {
      toast('error', errMsg(err))
    }
  }

  const loadHistoryEntry = async (h: ApiHistoryEntry): Promise<void> => {
    setHistoryOpen(false)
    const hasUnsaved = dirtyRef.current
    if (hasUnsaved) {
      const ok = await confirm({ title: '载入历史请求', message: '当前请求有未保存的修改，载入历史会覆盖编辑器内容，是否继续？', confirmLabel: '继续载入', tone: 'primary' })
      if (!ok) return
    }
    setCfg(normalizeConfig(h.request))
    setDirty(true)
    toast('info', '已载入历史请求（尚未保存）')
  }

  // ---------------------------- AI 辅助 ----------------------------
  const runGenerate = async (): Promise<void> => {
    if (!genOpen?.desc.trim()) return
    setGenOpen({ ...genOpen, loading: true })
    try {
      const res = await api.ai.skill({ skill: 'api-generate', messages: [], skillParams: { description: genOpen.desc.trim(), baseUrl: '' } })
      if (!res.ok) {
        setGenOpen({ ...genOpen, loading: false })
        toast('error', res.error || 'AI 生成失败')
        return
      }
      const raw = typeof res.data?.config === 'string' ? res.data.config : ''
      let parsed: Record<string, unknown> | null = null
      try {
        parsed = JSON.parse(raw)
      } catch {
        /* ignore */
      }
      if (!parsed) {
        setGenOpen({ ...genOpen, loading: false })
        setAiModal({ title: 'AI 生成请求', loading: false, text: res.text })
        return
      }
      const n: ApiRequestConfig = normalizeConfig(parsed)
      if (Array.isArray(parsed.params)) n.params = (parsed.params as KeyValueItem[]).map((x) => ({ id: uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false }))
      if (Array.isArray(parsed.headers)) n.headers = (parsed.headers as KeyValueItem[]).map((x) => ({ id: uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false }))
      if (n.params.length === 0) n.params = [newKV()]
      if (n.headers.length === 0) n.headers = [newKV()]
      setCfg(n)
      setDirty(true)
      setGenOpen(null)
      toast('success', 'AI 已生成请求配置，请检查后保存 / 发送')
    } catch (e) {
      setGenOpen({ ...genOpen, loading: false })
      toast('error', errMsg(e))
    }
  }

  const aiExplainResponse = async (): Promise<void> => {
    if (!response || !cfgRef.current) return toast('info', '请先发送请求获得响应')
    const c = cfgRef.current
    setAiModal({ title: 'AI 解释响应', loading: true })
    try {
      const res = await api.ai.skill({
        skill: 'api-explain-response',
        messages: [],
        skillParams: {
          requestSummary: `${c.method} ${response.finalUrl}\n请求头：${response.resolvedHeaders.map((h) => `${h.key}: ${h.value}`).join('\n')}\n请求体：${c.body.type === 'json' || c.body.type === 'raw' ? (c.body.raw || '').slice(0, 2000) : ''}`,
          responsePreview: `HTTP ${response.status} ${response.statusText}\nheaders: ${JSON.stringify(response.headers)}\n\n${response.bodyText}`
        }
      })
      setAiModal({ title: 'AI 解释响应', loading: false, text: res.ok ? res.text : `失败：${res.error || '未知错误'}` })
    } catch (e) {
      setAiModal({ title: 'AI 解释响应', loading: false, text: `失败：${errMsg(e)}` })
    }
  }

  const aiGenerateTests = async (): Promise<void> => {
    if (!response || !cfgRef.current) return toast('info', '请先发送请求获得响应')
    const c = cfgRef.current
    setAiModal({ title: 'AI 生成测试脚本', loading: true })
    try {
      const res = await api.ai.skill({
        skill: 'api-generate-tests',
        messages: [],
        skillParams: {
          requestSummary: `${c.method} ${response.finalUrl}`,
          status: `${response.status} ${response.statusText}`,
          responsePreview: response.bodyText.slice(0, 8000)
        }
      })
      const script = typeof res.data?.script === 'string' ? res.data.script : ''
      if (!res.ok || !script) {
        setAiModal({ title: 'AI 生成测试脚本', loading: false, text: res.ok ? res.text || 'AI 未返回可用脚本' : `失败：${res.error || '未知错误'}` })
        return
      }
      setAiModal({
        title: 'AI 生成测试脚本',
        loading: false,
        text: res.text,
        actionLabel: '追加到当前请求的 Tests 脚本',
        onAction: () => {
          const cur = cfgRef.current?.scripts.test || ''
          patchScripts({ test: cur ? `${cur}\n\n// ---- AI 生成的测试 ----\n${script}` : script })
          setAiModal(null)
          setReqTab('scripts')
          toast('success', '测试脚本已追加，记得保存')
        }
      })
    } catch (e) {
      setAiModal({ title: 'AI 生成测试脚本', loading: false, text: `失败：${errMsg(e)}` })
    }
  }

  const aiGenerateTypes = async (): Promise<void> => {
    if (!response) return toast('info', '请先发送请求获得响应')
    let json = response.bodyText
    try {
      json = JSON.stringify(JSON.parse(response.bodyText), null, 2)
    } catch {
      toast('warning', '响应体不是合法 JSON，无法生成类型定义')
      return
    }
    setAiModal({ title: 'AI 生成类型定义', loading: true })
    try {
      const res = await api.ai.skill({ skill: 'api-generate-types', messages: [], skillParams: { json, target: 'typescript' } })
      const code = typeof res.data?.code === 'string' ? res.data.code : ''
      setAiModal({
        title: 'AI 生成类型定义',
        loading: false,
        text: res.ok ? res.text : `失败：${res.error || '未知错误'}`,
        actionLabel: code ? '复制类型定义' : undefined,
        onAction: code
          ? () => {
              void navigator.clipboard.writeText(code).then(() => toast('success', '已复制到剪贴板')).catch(() => toast('error', '复制失败'))
            }
          : undefined
      })
    } catch (e) {
      setAiModal({ title: 'AI 生成类型定义', loading: false, text: `失败：${errMsg(e)}` })
    }
  }

  const copyResponseBody = (): void => {
    if (!response) return
    void navigator.clipboard.writeText(response.bodyText).then(() => toast('success', '已复制响应体')).catch(() => toast('error', '复制失败'))
  }

  const prettyBody = useMemo(() => {
    if (!response) return ''
    const ct = response.contentType || ''
    if (/json/i.test(ct) || /^\s*[[{]/.test(response.bodyText)) {
      try {
        return JSON.stringify(JSON.parse(response.bodyText), null, 2)
      } catch {
        /* ignore */
      }
    }
    return response.bodyText
  }, [response])

  const isImageResponse = !!response && /^image\//i.test(response.contentType || '')

  const removeRequest = async (): Promise<void> => {
    if (!reqId) return
    const ok = await confirm({ title: '删除请求', message: `确定删除请求「${name}」吗？删除后不可恢复。`, tone: 'danger', confirmLabel: '删除', requireCheck: '我确认删除该请求' })
    if (!ok) return
    try {
      await api.api.deleteItem(reqId)
      bump()
      closeTab(tab.id)
      toast('success', '请求已删除')
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  if (loadErr) {
    return <Empty title="无法打开请求" desc={loadErr} />
  }
  if (!cfg) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Spinner /> 加载请求…
      </div>
    )
  }

  const auth = cfg.auth
  const body = cfg.body
  const enabledParams = cfg.params.filter((p) => p.enabled && p.key).length

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 顶部：名称 + 环境 + 历史 + AI */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <span className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: methodColor(cfg.method) }} />
        <input
          className="min-w-[100px] max-w-[260px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] font-semibold outline-none hover:border-border focus:border-primary focus:bg-card"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setDirty(true)
          }}
          title="请求名称（点击可重命名）"
        />
        {dirty && <Badge color="amber">未保存</Badge>}
        <div className="ml-auto flex items-center gap-1.5">
          <Globe size={13} className="text-muted-foreground" />
          <div className="w-[160px] shrink-0">
            <Select
              className="h-7 w-full text-[12px]"
              value={activeEnv ?? ''}
              onChange={(e) => void changeEnv(e.target.value)}
              title="当前 API 环境（点击右侧「环境」维护环境与变量）"
            >
              <option value="">无环境</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.isProduction ? '（生产）' : ''}
                </option>
              ))}
            </Select>
          </div>
          <Button variant="ghost" size="sm" icon={<Globe size={13} />} onClick={openEnvMgr} title="管理 API 环境与变量（base_url、token 等）">
            环境
          </Button>
          <Button variant="ghost" size="sm" icon={<Clock size={13} />} onClick={() => { setHistoryOpen(true); void loadEnvAndHistory() }}>
            历史
          </Button>
          <Button variant="ghost" size="sm" icon={<Bot size={13} />} onClick={() => setGenOpen({ desc: '', loading: false })}>
            AI 生成请求
          </Button>
          <Button variant="ghost" size="sm" icon={<Terminal size={13} />} onClick={() => setCurlOpen(true)} title="从浏览器 Copy as cURL 粘贴导入">
            cURL 导入
          </Button>
          <Button variant="ghost" size="sm" icon={<Play size={13} />} disabled={!collectionId} onClick={() => setRunnerOpen(true)} title={collectionId ? '批量运行集合内全部请求并汇总断言结果' : '打开集合内的请求后可运行集合'}>
            运行集合
          </Button>
          <Button variant="outline" size="sm" icon={<Save size={13} />} loading={saving} onClick={() => void save()} title="Ctrl/⌘ + S">
            保存
          </Button>
          <IconButton size="sm" title="删除请求" onClick={() => void removeRequest()}>
            <Trash2 size={13} />
          </IconButton>
        </div>
      </div>
      {dirty && response && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11.5px] text-amber-700 dark:text-amber-400">有未保存的修改：发送时会自动保存当前请求。</div>
      )}

      {/* URL 栏 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-panel px-3 py-2">
        <Select className="h-8 w-[116px] shrink-0 text-[12px]" value={apiMode} onChange={(e) => changeApiMode(e.target.value as 'http' | 'ws' | 'sse')} title="调试模式：HTTP / WebSocket / SSE">
          <option value="http">HTTP</option>
          <option value="ws">WebSocket</option>
          <option value="sse">SSE 流</option>
        </Select>
        {apiMode === 'http' && (
          <select className="h-8 w-[100px] shrink-0 rounded-md border border-border bg-card px-2 font-mono text-[12.5px] font-bold outline-none focus:border-primary" style={{ color: methodColor(cfg.method) }} value={cfg.method} onChange={(e) => patch({ method: e.target.value as HttpMethod })}>
            {METHODS.map((m) => (
              <option key={m} value={m} style={{ color: methodColor(m) }}>{m}</option>
            ))}
          </select>
        )}
        <input
          className="field field-mono min-w-0 flex-1 text-[12.5px]"
          placeholder={apiMode === 'ws' ? 'ws://localhost:8080/ws' : apiMode === 'sse' ? 'http://localhost:8080/events' : 'https://api.example.com/users/{{userId}}?page=1'}
          value={cfg.url}
          spellCheck={false}
          onChange={(e) => patch({ url: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              if (apiMode === 'http') void send()
            }
          }}
        />
        {apiMode === 'http' ? (
          <Button variant="primary" size="md" icon={sending ? undefined : <Send size={13} />} loading={sending} onClick={() => void send()} title="Ctrl/⌘ + Enter 发送">
            {sending ? '发送中' : '发送'}
          </Button>
        ) : (
          <Badge color={apiMode === 'ws' ? 'blue' : 'purple'} className="shrink-0 gap-1"><Radio size={10} /> {apiMode === 'ws' ? 'WebSocket 模式' : 'SSE 模式'}</Badge>
        )}
      </div>

      {/* 请求区 */}
      <div className="flex min-h-0 flex-[1.05] flex-col border-b-2 border-border">
        <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border bg-panel/60 px-2">
          {(
            [
              ['params', `Params${enabledParams ? ` (${enabledParams})` : ''}`],
              ['auth', `Auth · ${auth.type}`],
              ['headers', `Headers${cfg.headers.filter((h) => h.enabled && h.key).length ? ` (${cfg.headers.filter((h) => h.enabled && h.key).length})` : ''}`],
              ['body', `Body · ${body.type}`],
              ['scripts', `Scripts${(cfg.scripts.preRequest || cfg.scripts.test) ? ' ●' : ''}`]
            ] as [ReqTab, string][]
          ).map(([k, label]) => (
            <button key={k} className={cn('h-6 rounded px-2.5 text-[12px] transition-colors', reqTab === k ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')} onClick={() => setReqTab(k)}>
              {label}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-2 pr-1 text-[11px] text-muted-foreground">
            <span>超时(ms)</span>
            <input className="h-5 w-[64px] rounded border border-border bg-card px-1 text-[11px] outline-none focus:border-primary" value={cfg.timeoutMs ?? ''} placeholder="30000" onChange={(e) => patch({ timeoutMs: e.target.value ? Number(e.target.value) || undefined : undefined })} />
            <label className="flex items-center gap-1"><input type="checkbox" className="accent-[var(--primary)]" checked={cfg.followRedirects !== false} onChange={(e) => patch({ followRedirects: e.target.checked })} />跟随重定向</label>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {reqTab === 'params' && (
            <div className="space-y-2">
              <div className="text-[11.5px] text-muted-foreground">查询参数会自动拼接到 URL；值支持 {'{{变量}}'}（环境变量 / 集合变量 / 全局变量）。</div>
              <KVEditor items={cfg.params} onChange={(items) => patch({ params: items })} keyPlaceholder="参数名" valuePlaceholder="参数值（如 {{token}}）" maskSecret />
            </div>
          )}

          {reqTab === 'auth' && (
            <div className="max-w-[640px] space-y-3">
              <Field label="认证方式" hint="inherit：沿用上级 Folder 或所属 Collection 的认证配置">
                <Select value={auth.type} onChange={(e) => patchAuth({ type: e.target.value as ApiAuth['type'] })}>
                  <option value="inherit">Inherit from parent（继承）</option>
                  <option value="none">No Auth（无认证）</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="apikey">API Key</option>
                  <option value="oauth2">OAuth 2.0</option>
                </Select>
              </Field>
              {auth.type === 'inherit' && <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">发送时会自动查找最近的上级 Folder / Collection 认证配置并继承。</div>}
              {auth.type === 'bearer' && (
                <Field label="Token" hint="支持 {{变量}}">
                  <Input mono type="password" value={auth.token ?? ''} onChange={(e) => patchAuth({ token: e.target.value })} placeholder="eyJhbGciOi..." />
                </Field>
              )}
              {auth.type === 'basic' && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Username"><Input mono value={auth.username ?? ''} onChange={(e) => patchAuth({ username: e.target.value })} /></Field>
                  <Field label="Password"><Input mono type="password" value={auth.password ?? ''} onChange={(e) => patchAuth({ password: e.target.value })} /></Field>
                </div>
              )}
              {auth.type === 'apikey' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Key 名称"><Input mono value={auth.apiKeyName ?? ''} onChange={(e) => patchAuth({ apiKeyName: e.target.value })} placeholder="X-API-Key" /></Field>
                    <Field label="Value"><Input mono type="password" value={auth.apiKeyValue ?? ''} onChange={(e) => patchAuth({ apiKeyValue: e.target.value })} /></Field>
                  </div>
                  <Field label="添加到">
                    <Select className="w-[200px]" value={auth.apiKeyIn ?? 'header'} onChange={(e) => patchAuth({ apiKeyIn: e.target.value as 'header' | 'query' })}>
                      <option value="header">Header 请求头</option>
                      <option value="query">Query 查询参数</option>
                    </Select>
                  </Field>
                </div>
              )}
              {auth.type === 'oauth2' && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Grant Type">
                    <Select value={auth.oauth2?.grantType ?? 'client_credentials'} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, grantType: e.target.value as 'client_credentials' | 'authorization_code' } })}>
                      <option value="client_credentials">client_credentials</option>
                      <option value="authorization_code">authorization_code</option>
                    </Select>
                  </Field>
                  <Field label="Token URL"><Input mono value={auth.oauth2?.tokenUrl ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, tokenUrl: e.target.value } })} /></Field>
                  <Field label="Client ID"><Input mono value={auth.oauth2?.clientId ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, clientId: e.target.value } })} /></Field>
                  <Field label="Client Secret"><Input mono type="password" value={auth.oauth2?.clientSecret ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, clientSecret: e.target.value } })} /></Field>
                  <Field label="Scope"><Input mono value={auth.oauth2?.scope ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, scope: e.target.value } })} /></Field>
                  <Field label="Access Token" hint="留空则发送时用 client_credentials 自动换取">
                    <Input mono type="password" value={auth.oauth2?.accessToken ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, accessToken: e.target.value } })} />
                  </Field>
                </div>
              )}
            </div>
          )}

          {reqTab === 'headers' && (
            <div className="space-y-2">
              <div className="text-[11.5px] text-muted-foreground">请求头值支持 {'{{变量}}'}；名称含 token / secret / key / cookie 等字样时会以密码形式遮蔽显示。</div>
              <KVEditor items={cfg.headers} onChange={(items) => patch({ headers: items })} keyPlaceholder="Header 名称" valuePlaceholder="Header 值" maskSecret />
            </div>
          )}

          {reqTab === 'body' && (
            <div className="flex h-full min-h-[220px] flex-col gap-2">
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-[11.5px] text-muted-foreground">Body 类型</span>
                <div className="flex gap-1">
                  {(['none', 'json', 'raw', 'form-data', 'urlencoded', 'binary'] as ApiBodyType[]).map((t) => (
                    <button key={t} className={cn('h-6 rounded px-2 text-[11.5px] font-mono', body.type === t ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')} onClick={() => patchBody({ type: t })}>
                      {t}
                    </button>
                  ))}
                </div>
                {(body.type === 'json' || body.type === 'raw') && (
                  <>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        try {
                          patchBody({ raw: JSON.stringify(JSON.parse(body.raw || ''), null, 2) })
                          toast('success', '已格式化 JSON')
                        } catch (e) {
                          toast('error', 'JSON 格式错误：' + errMsg(e))
                        }
                      }}
                    >
                      格式化 JSON
                    </Button>
                    <span className="ml-auto text-[11px] text-muted-foreground">支持 {'{{变量}}'} 替换</span>
                  </>
                )}
              </div>
              {body.type === 'none' && <div className="rounded-lg border border-dashed border-border p-4 text-[12px] text-muted-foreground">该请求不携带 Body。</div>}
              {(body.type === 'json' || body.type === 'raw') && (
                <div className="min-h-[180px] flex-1 overflow-hidden rounded-lg border border-border">
                  <CodeEditor
                    language={body.type === 'json' ? 'json' : 'plaintext'}
                    value={body.raw ?? ''}
                    onChange={(v) => patchBody({ raw: v })}
                    options={{ minimap: { enabled: false }, wordWrap: 'on' }}
                    onMount={(editor, monaco) => {
                      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current(true))
                    }}
                  />
                </div>
              )}
              {body.type === 'urlencoded' && (
                <KVEditor items={body.urlencoded?.length ? body.urlencoded : [newKV()]} onChange={(items) => patchBody({ urlencoded: items })} keyPlaceholder="字段名" valuePlaceholder="字段值" maskSecret />
              )}
              {body.type === 'form-data' && (
                <div className="overflow-hidden rounded-lg border border-border bg-card">
                  <table className="w-full table-fixed text-[12.5px]">
                    <thead className="bg-panel text-[11px] text-muted-foreground">
                      <tr>
                        <th className="w-[34px] px-2 py-1.5"></th>
                        <th className="w-[26%] px-2 py-1.5 text-left font-medium">字段名</th>
                        <th className="w-[86px] px-2 py-1.5 text-left font-medium">类型</th>
                        <th className="px-2 py-1.5 text-left font-medium">值 / 文件</th>
                        <th className="w-[34px] px-1 py-1.5"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(body.formData ?? []).map((f) => (
                        <tr key={f.id} className="border-t border-border">
                          <td className="px-2 py-1 text-center">
                            <input type="checkbox" className="accent-[var(--primary)]" checked={f.enabled} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, enabled: e.target.checked } : x)) })} />
                          </td>
                          <td className="px-1 py-1"><input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder="字段名" value={f.key} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, key: e.target.value } : x)) })} /></td>
                          <td className="px-1 py-1">
                            <Select className="h-6 py-0 text-[11.5px]" value={f.kind ?? 'text'} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, kind: e.target.value as 'text' | 'file' } : x)) })}>
                              <option value="text">text</option>
                              <option value="file">file</option>
                            </Select>
                          </td>
                          <td className="px-1 py-1">
                            {(f.kind ?? 'text') === 'file' ? (
                              <div className="flex items-center gap-1">
                                <input className="h-6 min-w-0 flex-1 rounded px-1.5 font-mono text-[11.5px] outline-none focus:bg-muted/60" placeholder="本地文件路径" value={f.filePath ?? ''} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: e.target.value } : x)) })} />
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={async () => {
                                    const p = await api.dialog.pickFile()
                                    if (p) patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: p } : x)) })
                                  }}
                                >
                                  <FileUp size={11} /> 选择
                                </Button>
                              </div>
                            ) : (
                              <input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder="值" value={f.value} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)) })} />
                            )}
                          </td>
                          <td className="px-1 py-1 text-center">
                            <button className="text-muted-foreground hover:text-destructive" onClick={() => patchBody({ formData: (body.formData ?? []).filter((x) => x.id !== f.id) })}><X size={12} /></button>
                          </td>
                        </tr>
                      ))}
                      {(body.formData ?? []).length === 0 && <tr><td colSpan={5} className="py-4 text-center text-[12px] text-muted-foreground">暂无字段，点击下方按钮添加</td></tr>}
                    </tbody>
                  </table>
                  <div className="border-t border-border p-1.5">
                    <Button size="xs" variant="ghost" icon={<Plus size={11} />} onClick={() => patchBody({ formData: [...(body.formData ?? []), { ...newKV(), kind: 'text' } as ApiFormField] })}>
                      添加字段
                    </Button>
                  </div>
                </div>
              )}
              {body.type === 'binary' && (
                <div className="flex items-center gap-2">
                  <Input mono className="flex-1" placeholder="二进制文件本地路径" value={body.binaryFilePath ?? ''} onChange={(e) => patchBody({ binaryFilePath: e.target.value })} />
                  <Button
                    variant="outline"
                    size="md"
                    icon={<FileUp size={13} />}
                    onClick={async () => {
                      const p = await api.dialog.pickFile()
                      if (p) patchBody({ binaryFilePath: p })
                    }}
                  >
                    选择文件
                  </Button>
                </div>
              )}
            </div>
          )}

          {reqTab === 'scripts' && (
            <div className="space-y-3">
              <div className="rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                在独立沙箱中执行 Postman 风格脚本（不提供 Node/Require，仅支持 pm.* 常用 API）：<code className="font-mono">pm.environment.set / get · pm.globals · pm.variables · pm.response.json() / .code / .status · pm.test / pm.expect · console.log</code>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                  <span>Pre-request Script（请求前脚本）</span>
                  <span className="text-[11px] font-normal text-muted-foreground">可调用 pm.environment.set 动态修改变量</span>
                </div>
                <div className="h-[150px] overflow-hidden rounded-lg border border-border">
                  <CodeEditor language="javascript" value={cfg.scripts.preRequest ?? ''} onChange={(v) => patchScripts({ preRequest: v })} options={{ minimap: { enabled: false }, lineNumbers: 'on' }} />
                </div>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                  <span>Tests（响应后测试脚本）</span>
                  <Button variant="ghost" size="xs" icon={<Bot size={11} />} onClick={() => void aiGenerateTests()}>AI 生成测试</Button>
                </div>
                <div className="h-[170px] overflow-hidden rounded-lg border border-border">
                  <CodeEditor language="javascript" value={cfg.scripts.test ?? ''} onChange={(v) => patchScripts({ test: v })} options={{ minimap: { enabled: false }, lineNumbers: 'on' }} />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 响应区 */}
      {apiMode !== 'http' ? (
        <div className="flex min-h-0 flex-1 flex-col border-b-2 border-border">
          <ApiStreamPanel tabId={tab.id} mode={apiMode} cfg={cfg} activeEnv={activeEnv} collectionId={collectionId} />
        </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-panel/60 px-2">
          <span className="text-[12px] font-semibold">Response</span>
          {response && (
            <>
              <Badge color={response.ok ? 'green' : response.status === 0 ? 'red' : response.status < 300 ? 'green' : response.status < 400 ? 'blue' : response.status < 500 ? 'amber' : 'red'}>
                {response.status === 0 ? 'ERROR' : `${response.status} ${response.statusText}`}
              </Badge>
              <span className="text-[11.5px] text-muted-foreground">{fmtDuration(response.durationMs)}</span>
              <span className="text-[11.5px] text-muted-foreground">{fmtBytes(response.size)}</span>
              {response.truncated && <Badge color="amber">响应过大已截断</Badge>}
              {response.tests.length > 0 && (
                <Badge color={response.tests.every((t) => t.passed) ? 'green' : 'red'}>
                  Tests {response.tests.filter((t) => t.passed).length}/{response.tests.length} 通过
                </Badge>
              )}
            </>
          )}
          <div className="mx-1 h-5 w-px bg-border" />
          {(
            [
              ['body', 'Body'],
              ['headers', `Headers${response ? ` (${response.headers.length})` : ''}`],
              ['tests', `Tests${response?.tests.length ? ` (${response.tests.length})` : ''}`],
              ['logs', 'Console']
            ] as [RespTab, string][]
          ).map(([k, label]) => (
            <button key={k} className={cn('h-6 rounded px-2 text-[12px]', respTab === k ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')} onClick={() => setRespTab(k)}>
              {label}
            </button>
          ))}
          {response && !response.error && (
            <div className="ml-auto flex items-center gap-0.5">
              {respTab === 'body' && (
                <>
                  <button className={cn('h-5 rounded px-1.5 text-[11px]', bodyView === 'pretty' ? 'bg-muted font-medium' : 'text-muted-foreground')} onClick={() => setBodyView('pretty')}>Pretty</button>
                  <button className={cn('h-5 rounded px-1.5 text-[11px]', bodyView === 'raw' ? 'bg-muted font-medium' : 'text-muted-foreground')} onClick={() => setBodyView('raw')}>Raw</button>
                  <IconButton size="sm" title="复制响应体" onClick={copyResponseBody}><Copy size={12} /></IconButton>
                </>
              )}
              <Button variant="ghost" size="xs" icon={<Bot size={11} />} onClick={() => void aiExplainResponse()}>AI 解释</Button>
              <Button variant="ghost" size="xs" icon={<Bot size={11} />} onClick={() => void aiGenerateTests()}>AI 测试</Button>
              <Button variant="ghost" size="xs" icon={<Bot size={11} />} onClick={() => void aiGenerateTypes()}>AI 类型</Button>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {sending && (
            <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-muted-foreground"><Loader2 size={14} className="animate-spin" /> 请求发送中…</div>
          )}
          {!sending && !response && (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
              <Send size={22} />
              点击「发送」或按 Ctrl/⌘ + Enter 查看响应
            </div>
          )}
          {!sending && response && respTab === 'body' && (
            <>
              {response.error && (
                <div className="mb-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-[12.5px] text-destructive">
                  <div className="font-semibold">{response.error}</div>
                  {response.errorStack && <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] opacity-80">{response.errorStack}</pre>}
                </div>
              )}
              {isImageResponse && response.bodyBase64 && (
                <div className="mb-2 rounded-lg border border-border bg-card p-2">
                  <img src={`data:${response.contentType};base64,${response.bodyBase64}`} alt="response" className="max-h-[300px] max-w-full rounded" />
                </div>
              )}
              {response.bodyText ? (
                bodyView === 'pretty' && !response.error ? (
                  <pre className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{prettyBody}</pre>
                ) : (
                  <pre className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{response.bodyText}</pre>
                )
              ) : (
                !isImageResponse && <div className="text-[12.5px] text-muted-foreground">（空响应体）</div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
                <span className="font-mono">{response.method} {response.finalUrl}</span>
                {response.contentType && <span>Content-Type: {response.contentType}</span>}
                {response.variableChanges && response.variableChanges.length > 0 && (
                  <span className="text-primary">变量变更：{response.variableChanges.map((v) => `${v.scope}.${v.key}${v.value === null ? '(删除)' : '=' + v.value}`).join('，')}</span>
                )}
              </div>
            </>
          )}
          {!sending && response && respTab === 'headers' && (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[12px]">
                <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="w-[34%] px-3 py-1.5 text-left font-medium">Header</th><th className="px-3 py-1.5 text-left font-medium">Value</th></tr></thead>
                <tbody>
                  {response.resolvedHeaders.map((h, i) => (
                    <tr key={`req_${i}`} className="border-t border-border bg-muted/30">
                      <td className="px-3 py-1.5 font-mono text-muted-foreground">{h.key}</td>
                      <td className="selectable break-all px-3 py-1.5 font-mono text-muted-foreground">{h.value}</td>
                    </tr>
                  ))}
                  {response.headers.map((h, i) => (
                    <tr key={`res_${i}`} className="border-t border-border">
                      <td className="px-3 py-1.5 font-mono">{h.key}</td>
                      <td className="selectable break-all px-3 py-1.5 font-mono">{h.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!sending && response && respTab === 'tests' && (
            <div className="space-y-1.5">
              {response.tests.length === 0 && <div className="text-[12.5px] text-muted-foreground">该请求没有测试结果。可在 Scripts → Tests 中编写 pm.test 断言，或使用「AI 生成测试」。</div>}
              {response.tests.map((t, i) => (
                <div key={i} className={cn('flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[12.5px]', t.passed ? 'border-emerald-500/30 bg-emerald-500/8' : 'border-destructive/30 bg-destructive/8')}>
                  {t.passed ? <Check size={14} className="mt-[2px] text-emerald-600" /> : <X size={14} className="mt-[2px] text-destructive" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{t.name}</div>
                    {t.error && <div className="mt-0.5 whitespace-pre-wrap break-all font-mono text-[11.5px] text-destructive">{t.error}</div>}
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{t.durationMs}ms</span>
                </div>
              ))}
            </div>
          )}
          {!sending && response && respTab === 'logs' && (
            <pre className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">
              {response.consoleLogs.length ? response.consoleLogs.join('\n') : '（脚本中没有 console.log 输出）'}
            </pre>
          )}
        </div>
      </div>
      )}

      {/* API 环境变量管理弹窗 */}
      <Modal
        open={envMgrOpen}
        onClose={() => setEnvMgrOpen(false)}
        title="API 环境与变量"
        width={760}
        footer={<Button variant="ghost" size="md" onClick={() => setEnvMgrOpen(false)}>关闭</Button>}
      >
        <div className="flex gap-3">
          <div className="w-[190px] shrink-0 space-y-1">
            <div className="mb-1 text-[11.5px] text-muted-foreground">环境列表（仅用于 API 请求变量）</div>
            {envs.map((e) => (
              <button
                key={e.id}
                className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-muted/70', envEdit?.id === e.id && 'bg-accent text-accent-foreground')}
                onClick={() => startEditEnv(e)}
              >
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                {e.isProduction && <Badge color="red">生产</Badge>}
              </button>
            ))}
            {envs.length === 0 && <div className="rounded-md border border-dashed border-border px-2 py-4 text-center text-[11.5px] text-muted-foreground">还没有 API 环境</div>}
            <Button variant="outline" size="sm" icon={<Plus size={12} />} className="mt-2 w-full" onClick={startNewEnv}>
              新建环境
            </Button>
          </div>
          <div className="min-w-0 flex-1">
            {envEdit ? (
              <div className="space-y-3">
                <Field label="环境名称" required>
                  <Input value={envEdit.name} placeholder="如：Development / Testing / Production" onChange={(e) => setEnvEdit({ ...envEdit, name: e.target.value })} />
                </Field>
                <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <input type="checkbox" className="accent-[var(--primary)]" checked={envEdit.isProduction} onChange={(e) => setEnvEdit({ ...envEdit, isProduction: e.target.checked })} />
                  标记为生产环境（切换该环境时显示明显标识，写操作需额外确认）
                </label>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <div className="text-[12px] font-medium">环境变量（请求中用 {'{{变量名}}'} 引用，如 {'{{base_url}}'}）</div>
                    <Button variant="outline" size="xs" icon={<Plus size={11} />} onClick={() => setEnvEdit({ ...envEdit, vars: [...envEdit.vars, newKV()] })}>添加变量</Button>
                  </div>
                  <div className="max-h-[240px] space-y-1 overflow-y-auto">
                    {envEdit.vars.map((v) => (
                      <div key={v.id} className="flex items-center gap-1.5">
                        <input type="checkbox" className="accent-[var(--primary)]" checked={v.enabled} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, enabled: e.target.checked } : x)) })} />
                        <input className="field-sm w-[140px] shrink-0 font-mono text-[12px]" placeholder="变量名" value={v.key} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, key: e.target.value } : x)) })} />
                        <input className="field-sm min-w-0 flex-1 font-mono text-[12px]" placeholder="变量值，如 http://localhost:8080" value={v.value} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, value: e.target.value } : x)) })} />
                        <IconButton size="sm" title="删除变量" onClick={() => setEnvEdit({ ...envEdit, vars: envEdit.vars.filter((x) => x.id !== v.id) })}>
                          <Trash2 size={12} className="text-destructive" />
                        </IconButton>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <Button variant="primary" size="sm" loading={envSaving} onClick={() => void saveEnvDraft()}>{envEdit.id ? '保存环境' : '创建环境'}</Button>
                  {envEdit.id && (
                    <Button variant="ghost" size="sm" icon={<Trash2 size={12} />} onClick={() => { const cur = envs.find((x) => x.id === envEdit.id); if (cur) void removeEnvDraft(cur) }}>删除环境</Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setEnvEdit(null)}>取消</Button>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
                <Globe size={26} />
                <div>从左侧选择一个环境进行编辑，或点击「新建环境」</div>
                <div className="text-[11.5px]">API 环境变量仅作用于 API 请求；连接管理里的「环境」用于给数据库 / SSH 等连接分组。</div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* 历史弹窗 */}
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="API 请求历史" width={860} footer={<Button variant="ghost" size="md" onClick={() => setHistoryOpen(false)}>关闭</Button>}>
        <div className="max-h-[56vh] overflow-y-auto">
          {history.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-muted-foreground">暂无发送记录</div>
          ) : (
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2 py-1.5 text-left font-medium">时间</th><th className="px-2 py-1.5 text-left font-medium">方法</th><th className="px-2 py-1.5 text-left font-medium">URL</th><th className="px-2 py-1.5 text-left font-medium">状态</th><th className="px-2 py-1.5 text-right font-medium">耗时</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className="cursor-pointer border-t border-border hover:bg-muted/60" onClick={() => void loadHistoryEntry(h)} title="点击载入该历史请求到编辑器">
                    <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{fmtTime(h.ts)}</td>
                    <td className="px-2 py-1.5 font-mono font-bold" style={{ color: methodColor(h.method) }}>{h.method}</td>
                    <td className="max-w-[380px] truncate px-2 py-1.5 font-mono" title={h.url}>{h.url}</td>
                    <td className="px-2 py-1.5">{h.status === null ? <Badge color="red">ERR</Badge> : <Badge color={h.ok ? 'green' : h.status < 500 ? 'amber' : 'red'}>{h.status}</Badge>}</td>
                    <td className="px-2 py-1.5 text-right text-muted-foreground">{h.durationMs !== null ? `${h.durationMs}ms` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="mt-2 flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              const ok = await confirm({ title: '清空历史', message: '确定清空全部 API 请求历史吗？', tone: 'danger', confirmLabel: '清空' })
              if (!ok) return
              await api.api.clearHistory()
              setHistory([])
            }}
          >
            清空历史
          </Button>
        </div>
      </Modal>

      {/* AI 生成请求 */}
      <Modal
        open={!!genOpen}
        onClose={() => setGenOpen(null)}
        title={<span className="flex items-center gap-2"><Bot size={15} className="text-primary" /> AI 生成请求</span>}
        width={520}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setGenOpen(null)}>取消</Button>
            <Button variant="primary" size="md" loading={genOpen?.loading} disabled={!genOpen?.desc.trim()} onClick={() => void runGenerate()}>生成并填入编辑器</Button>
          </>
        }
      >
        <div className="space-y-2">
          <div className="text-[12.5px] text-muted-foreground">用自然语言描述接口，AI 会生成请求方法、URL、参数、Headers、认证与 Body（生成后会覆盖当前编辑器内容，保存前不会影响已保存的请求）。</div>
          <textarea autoFocus className="field h-[110px] resize-none py-2" placeholder="例如：POST 到 https://api.example.com/v1/orders，JSON body 传 userId 和 items 数组，使用 Bearer token 认证" value={genOpen?.desc ?? ''} onChange={(e) => setGenOpen((g) => (g ? { ...g, desc: e.target.value } : g))} />
        </div>
      </Modal>

      <ApiRunnerModal open={runnerOpen} collectionId={collectionId} collectionName={undefined} onClose={() => setRunnerOpen(false)} />
      <CurlImportModal
        open={curlOpen}
        onClose={() => setCurlOpen(false)}
        onImported={(parsed) => {
          const next = normalizeConfig(parsed)
          if (!next.params.some((p) => p.key || p.value)) next.params = [newKV()]
          if (!next.headers.some((h) => h.key || h.value)) next.headers = [newKV()]
          setCfg(next)
          setDirty(true)
        }}
      />

      {/* AI 结果弹窗 */}
      <Modal
        open={!!aiModal}
        onClose={() => setAiModal(null)}
        title={<span className="flex items-center gap-2"><Bot size={15} className="text-primary" /> {aiModal?.title}</span>}
        width={720}
        footer={
          <>
            {aiModal?.actionLabel && aiModal.onAction && <Button variant="primary" size="md" onClick={aiModal.onAction}>{aiModal.actionLabel}</Button>}
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>关闭</Button>
          </>
        }
      >
        {aiModal?.loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-muted-foreground"><Spinner /> AI 思考中…</div>
        ) : (
          <div className="max-h-[60vh] overflow-y-auto">
            <SimpleMarkdown text={aiModal?.text || ''} />
          </div>
        )}
      </Modal>

    </div>
  )
}