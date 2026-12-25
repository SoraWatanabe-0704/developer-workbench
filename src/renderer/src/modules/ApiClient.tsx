import { notesForDraft } from '../lib/aiReview'
import { AiAction, AiPending, AiChanges, AiResultActions } from '../components/AiAction'
import {inspect} from '../studio/state'
import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Sparkles,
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
                <button className="text-muted-foreground hover:text-destructive" title={uiText('ApiClient.DeleteRow')} onClick={() => remove(it.id)}>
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

// Ignore generated row IDs and keep masked credentials out of the review and clipboard.
function requestPreview(c: ApiRequestConfig) {
  const rows = (items: KeyValueItem[]) => items.filter(x => x.key || x.value).map(({key, value, enabled}) =>
    ({key, value: isSecretName(key) && value ? '••••' : value, enabled}))
  return JSON.stringify({method: c.method, url: c.url, params: rows(c.params), headers: rows(c.headers),
    auth: c.auth.type, body: c.body}, (k,v) => k === 'id' && typeof v === 'string' && v.startsWith('kv_') ? undefined : v, 2)
}

interface AiModalState {
  retry: () => void
  code?: string
  tests?: string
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
  const [cfg, setCfg] = useState<ApiRequestConfig | null>(()=>tab.params.draftRequest?normalizeConfig(tab.params.draftRequest):null)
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
  const [genOpen, setGenOpen] = useState<{ desc: string; loading: boolean; proposal?: ApiRequestConfig; raw?: string } | null>(null)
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
      const existing=useApp.getState().tabs.find(t=>t.id===tab.id)?.params.apiEnvironment
      const selected=existing===undefined?act:existing
      setActiveEnv(selected)
      if(existing===undefined)useApp.getState().updateTabParams(tab.id,{apiEnvironment:selected})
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
          setLoadErr(uiText('ApiClient.RequestMissingOrDeleted'))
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
    if(!c)return false
    if(!id){
      const collections=await api.api.listCollections()
      const selected=collections.find(x=>x.id===collRef.current)
      if(!selected){toast('warning','请先在片段库选择 API 集合');return false}
      if(!await confirm({title:'保存到 '+selected.name+'？',message:nameRef.current}))return false
      try{
        const item=await api.api.createItem({name:nameRef.current,type:'request',collectionId:selected.id,data:c})
        useApp.getState().updateTabParams(tab.id,{requestId:item.id,draftRequest:undefined})
        bump()
        return true
      }catch(e){toast('error',errMsg(e));return false}
    }
    setSaving(true)
    try {
      const updated = await api.api.updateItem(id, { name: nameRef.current.trim() || uiText('ApiClient.UntitledRequest'), data: c })
      bump()
      updateTab(tab.id, { title: updated.name })
      setDirty(false)
      if (!silent) toast('success', uiText('ApiClient.RequestSaved'))
      return true
    } catch (e) {
      toast('error', uiText('Common.SaveFailed') + errMsg(e))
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
    if (!c || (!id&&!tab.params.draftRequest)) return
    if (!c.url.trim()) {
      toast('warning', uiText('ApiClient.EnterRequestUrl'))
      return
    }
    setSending(true)
    setRespTab('body')
    try {
      if (id&&dirtyRef.current) await save(true)
      const { inheritedAuth, collectionVariables } = await resolveInherited(c)
      const res = await api.api.send({
        request: c,
        inheritedAuth,
        environmentId: envRef.current,
        collectionId: collRef.current || null,
        collectionVariables,
        requestId: id||null,
        recipeName: nameRef.current
      })
      setResponse(res)
      if (res.variableChanges && res.variableChanges.length > 0) {
        toast('info', uiText('ApiClient.ScriptChangedVariables', res.variableChanges.length))
      }
      void loadEnvAndHistory()
    } catch (e) {
      toast('error', uiText('Common.SendFailed') + errMsg(e))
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
      useApp.getState().updateTabParams(tab.id,{apiEnvironment:next})
      toast('success', next ? uiText('ApiClient.Environment', envs.find((e) => e.id === next)?.name ?? next) : uiText('ApiClient.EnvironmentCleared'))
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
    if (!envEdit.name.trim()) return toast('warning', uiText('Common.EnterEnvironmentName'))
    setEnvSaving(true)
    try {
      const vars = envEdit.vars.filter((v) => v.key.trim())
      if (envEdit.id) await api.api.updateEnvironment(envEdit.id, { name: envEdit.name.trim(), vars, isProduction: envEdit.isProduction })
      else await api.api.createEnvironment({ name: envEdit.name.trim(), vars, isProduction: envEdit.isProduction })
      await loadEnvAndHistory()
      setEnvEdit(null)
      toast('success', envEdit.id ? uiText('ApiClient.ApiEnvironmentUpdated') : uiText('ApiClient.ApiEnvironmentCreated'))
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setEnvSaving(false)
    }
  }

  const removeEnvDraft = async (e: ApiVarEnvironment): Promise<void> => {
    const ok = await confirm({ title: uiText('ApiClient.DeleteApiEnvironment'), message: uiText('ApiClient.DeleteAndItsVariables', e.name), tone: 'danger', confirmLabel: uiText('Common.DeleteEnvironment') })
    if (!ok) return
    try {
      await api.api.deleteEnvironment(e.id)
      if (activeEnv === e.id) await api.api.setActiveEnv(null)
      await loadEnvAndHistory()
      setEnvEdit(null)
      toast('success', uiText('ApiClient.ApiEnvironmentDeleted'))
    } catch (err) {
      toast('error', errMsg(err))
    }
  }

  const loadHistoryEntry = async (h: ApiHistoryEntry): Promise<void> => {
    setHistoryOpen(false)
    const hasUnsaved = dirtyRef.current
    if (hasUnsaved) {
      const ok = await confirm({ title: uiText('ApiClient.LoadFromHistory'), message: uiText('ApiClient.ReplaceUnsavedChangesWithThisRequest'), confirmLabel: uiText('ApiClient.Continue'), tone: 'primary' })
      if (!ok) return
    }
    setCfg(normalizeConfig(h.request))
    setDirty(true)
    toast('info', uiText('ApiClient.RequestLoadedUnsaved'))
  }

  // ---------------------------- AI 辅助 ----------------------------
  const runGenerate = async (): Promise<void> => {
    if (!genOpen?.desc.trim()) return
    const request = {desc: genOpen.desc, loading: true}
    setGenOpen(request)
    const finish = (proposal?: ApiRequestConfig, raw?: string) =>
      setGenOpen(current => current === request ? {desc: request.desc, loading: false, proposal, raw} : current)
    try {
      const res = await api.ai.skill({ skill: 'api-generate', messages: [], skillParams: { description: genOpen.desc.trim(), baseUrl: '' } })
      if (!res.ok) {
        finish()
        toast('error', res.error || uiText('ApiClient.GenerationFailed'))
        return
      }
      const raw = typeof res.data?.config === 'string' ? res.data.config : ''
      let parsed: Record<string, unknown> | null = null
      try {
        parsed = JSON.parse(raw)
      } catch {
        /* ignore */
      }
      if (!parsed || typeof parsed.url !== 'string' || !parsed.url.trim()) {
        finish(undefined, res.text || uiText('ApiClient.GenerationFailed'))
        return
      }
      const n: ApiRequestConfig = normalizeConfig(parsed)
      if (Array.isArray(parsed.params)) n.params = (parsed.params as KeyValueItem[]).map((x) => ({ id: uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false }))
      if (Array.isArray(parsed.headers)) n.headers = (parsed.headers as KeyValueItem[]).map((x) => ({ id: uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false }))
      if (n.params.length === 0) n.params = [newKV()]
      if (n.headers.length === 0) n.headers = [newKV()]
      finish(n)
    } catch (e) {
      finish()
      toast('error', errMsg(e))
    }
  }

  const startResult = (title: string, retry: () => void) => {
    const request = {title, retry, loading: true}
    setAiModal(request)
    return (result: Omit<AiModalState, 'retry'>) =>
      setAiModal(current => current === request ? {...result, retry} : current)
  }

  const aiExplainResponse = async (): Promise<void> => {
    if (!response || !cfgRef.current) return toast('info', uiText('ApiClient.SendARequestFirst'))
    const c = cfgRef.current
    const finish = startResult(uiText('ApiClient.ExplainResponse'), aiExplainResponse)
    try {
      const res = await api.ai.skill({
        skill: 'api-explain-response',
        messages: [],
        skillParams: {
          requestSummary: uiText('ApiClient.HeadersBody', c.method, response.finalUrl, response.resolvedHeaders.map((h) => `${h.key}: ${h.value}`).join('\n'), c.body.type === 'json' || c.body.type === 'raw' ? (c.body.raw || '').slice(0, 2000) : ''),
          responsePreview: `HTTP ${response.status} ${response.statusText}\nheaders: ${JSON.stringify(response.headers)}\n\n${response.bodyText}`
        }
      })
      finish({ title: uiText('ApiClient.ExplainResponse'), loading: false, text: res.ok ? res.text : uiText('ApiClient.Failed', res.error || uiText('ApiClient.UnknownError')) })
    } catch (e) {
      finish({ title: uiText('ApiClient.ExplainResponse'), loading: false, text: uiText('ApiClient.Failed', errMsg(e)) })
    }
  }

  const aiGenerateTests = async (): Promise<void> => {
    if (!response || !cfgRef.current) return toast('info', uiText('ApiClient.SendARequestFirst'))
    const c = cfgRef.current
    const finish = startResult(uiText('ApiClient.GenerateTestScript'), aiGenerateTests)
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
        finish({ title: uiText('ApiClient.GenerateTestScript'), loading: false, text: res.ok ? res.text || uiText('ApiClient.NoScriptReturned') : uiText('ApiClient.Failed', res.error || uiText('ApiClient.UnknownError')) })
        return
      }
      finish({
        title: uiText('ApiClient.GenerateTestScript'),
        loading: false,
        text: res.text,
        tests: script,
        code: script,
        actionLabel: uiText('ApiClient.AppendToTests'),
        onAction: () => {
          const cur = cfgRef.current?.scripts.test || ''
          patchScripts({ test: cur ? uiText('ApiClient.AiGeneratedTests', cur, script) : script })
          setAiModal(null)
          setReqTab('scripts')
          toast('success', uiText('ApiClient.TestAppendedSaveToKeepIt'))
        }
      })
    } catch (e) {
      finish({ title: uiText('ApiClient.GenerateTestScript'), loading: false, text: uiText('ApiClient.Failed', errMsg(e)) })
    }
  }

  const aiGenerateTypes = async (): Promise<void> => {
    if (!response) return toast('info', uiText('ApiClient.SendARequestFirst'))
    let json = response.bodyText
    try {
      json = JSON.stringify(JSON.parse(response.bodyText), null, 2)
    } catch {
      toast('warning', uiText('ApiClient.CannotGenerateTypesFromANon'))
      return
    }
    const finish = startResult(uiText('ApiClient.GenerateTypes'), aiGenerateTypes)
    try {
      const res = await api.ai.skill({ skill: 'api-generate-types', messages: [], skillParams: { json, target: 'typescript' } })
      const code = typeof res.data?.code === 'string' ? res.data.code : ''
      finish({ title: uiText('ApiClient.GenerateTypes'), loading: false, code: res.ok ? code : undefined,
        text: res.ok ? res.text : uiText('ApiClient.Failed', res.error || uiText('ApiClient.UnknownError')) })
    } catch (e) {
      finish({ title: uiText('ApiClient.GenerateTypes'), loading: false, text: uiText('ApiClient.Failed', errMsg(e)) })
    }
  }

  const copyResponseBody = (): void => {
    if (!response) return
    void navigator.clipboard.writeText(response.bodyText).then(() => toast('success', uiText('ApiClient.ResponseCopied'))).catch(() => toast('error', uiText('Common.CopyFailed')))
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
    const ok = await confirm({ title: uiText('Common.DeleteRequest'), message: uiText('ApiClient.PermanentlyDeleteRequest', name), tone: 'danger', confirmLabel: uiText('Common.Delete'), requireCheck: uiText('ApiClient.IConfirmDeletionOfThisRequest') })
    if (!ok) return
    try {
      await api.api.deleteItem(reqId)
      bump()
      closeTab(tab.id)
      toast('success', uiText('ApiClient.RequestDeleted'))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  if (loadErr) {
    return <Empty title={uiText('ApiClient.CannotOpenRequest')} desc={loadErr} />
  }
  if (!cfg) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Spinner />  {uiText('ApiClient.Loading')}</div>
    )
  }

  const auth = cfg.auth
  const body = cfg.body
  const enabledParams = cfg.params.filter((p) => p.enabled && p.key).length

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* 顶部：名称 + 环境 + 历史 + AI */}
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <span className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: methodColor(cfg.method) }} />
        <input
          className="min-w-[100px] max-w-[260px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] font-semibold outline-none hover:border-border focus:border-primary focus:bg-card"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setDirty(true)
          }}
          title={uiText('ApiClient.ClickToRenameRequest')}
        />
        {dirty && <Badge color="amber">{uiText('Common.Unsaved')}</Badge>}
        <div className="ml-auto flex items-center gap-1.5">
          <Globe size={13} className="text-muted-foreground" />
          <div className="w-[160px] shrink-0">
            <Select
              className="h-7 w-full text-[12px]"
              value={activeEnv ?? ''}
              onChange={(e) => void changeEnv(e.target.value)}
              title={uiText('ApiClient.ActiveApiEnvironment')}
            >
              <option value="">{uiText('Common.None')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.isProduction ? uiText('Common.Production') : ''}
                </option>
              ))}
            </Select>
          </div>
          <Button variant="ghost" size="sm" icon={<Globe size={13} />} onClick={openEnvMgr} title={uiText('ApiClient.ManageApiEnvironmentsAndVariables')}>
            {uiText('Common.Environment')}</Button>
          <Button variant="ghost" size="sm" icon={<Clock size={13} />} onClick={() => { setHistoryOpen(true); void loadEnvAndHistory() }}>
            {uiText('ApiClient.History')}</Button>
          <AiAction variant="ghost" size="sm" data-ai-request onClick={() => setGenOpen({ desc: '', loading: false })}>
            {uiText('ApiClient.GenerateRequest')}</AiAction>
          <Button variant="ghost" size="sm" icon={<Terminal size={13} />} onClick={() => setCurlOpen(true)} title={uiText('ApiClient.ImportFromBrowser')}>
            {uiText('ApiClient.ImportCurl')}</Button>
          <Button variant="ghost" size="sm" icon={<Play size={13} />} disabled={!collectionId} onClick={() => setRunnerOpen(true)} title={collectionId ? uiText('ApiClient.RunTheCollectionAndSummarizeAssertions') : uiText('ApiClient.OpenACollectionRequestToRun')}>
            {uiText('ApiClient.RunCollection')}</Button>
          <Button variant="outline" size="sm" icon={<Save size={13} />} loading={saving} onClick={() => void save()} title="Ctrl/⌘ + S">
            {uiText('Common.Save')}</Button>
          <IconButton size="sm" title={uiText('Common.DeleteRequest')} onClick={() => void removeRequest()}>
            <Trash2 size={13} />
          </IconButton>
        </div>
      </div>
      {dirty && response && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11.5px] text-amber-700 dark:text-amber-400">{uiText('ApiClient.UnsavedChangesWillBeSavedWhen')}</div>
      )}

      {/* URL 栏 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-panel px-3 py-2">
        <Select className="h-8 w-[116px] shrink-0 text-[12px]" value={apiMode} onChange={(e) => changeApiMode(e.target.value as 'http' | 'ws' | 'sse')} title={uiText('ApiClient.HttpWebsocketOrSse')}>
          <option value="http">HTTP</option>
          <option value="ws">WebSocket</option>
          <option value="sse">{uiText('ApiClient.SseStream')}</option>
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
          data-api-url value={cfg.url}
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
          <Button variant="primary" size="md" icon={sending ? undefined : <Send size={13} />} loading={sending} onClick={() => void send()} title={uiText('ApiClient.CtrlEnter')}>
            {sending ? uiText('ApiClient.Sending') : uiText('Common.Send')}
          </Button>
        ) : (
          <Badge color={apiMode === 'ws' ? 'blue' : 'purple'} className="shrink-0 gap-1"><Radio size={10} /> {apiMode === 'ws' ? uiText('ApiClient.WebsocketMode') : uiText('ApiClient.SseMode')}</Badge>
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
            <span>{uiText('ApiClient.TimeoutMs')}</span>
            <input className="h-5 w-[64px] rounded border border-border bg-card px-1 text-[11px] outline-none focus:border-primary" value={cfg.timeoutMs ?? ''} placeholder="30000" onChange={(e) => patch({ timeoutMs: e.target.value ? Number(e.target.value) || undefined : undefined })} />
            <label className="flex items-center gap-1"><input type="checkbox" className="accent-[var(--primary)]" checked={cfg.followRedirects !== false} onChange={(e) => patch({ followRedirects: e.target.checked })} />{uiText('ApiClient.FollowRedirects')}</label>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {reqTab === 'params' && (
            <div className="space-y-2">
              <div className="text-[11.5px] text-muted-foreground">{uiText('ApiClient.QueryParametersAreAppendedToThe')} {uiText('ApiClient.Variable')}{uiText('ApiClient.EnvironmentCollectionAndGlobalVariables')}</div>
              <KVEditor items={cfg.params} onChange={(items) => patch({ params: items })} keyPlaceholder={uiText('ApiClient.Parameter')} valuePlaceholder={uiText('ApiClient.ValueEGToken')} maskSecret />
            </div>
          )}

          {reqTab === 'auth' && (
            <div className="max-w-[640px] space-y-3">
              <Field label={uiText('Common.Authentication')} hint={uiText('ApiClient.InheritAuthenticationFromTheFolderOr')}>
                <Select value={auth.type} onChange={(e) => patchAuth({ type: e.target.value as ApiAuth['type'] })}>
                  <option value="inherit">{uiText('ApiClient.InheritFromParent')}</option>
                  <option value="none">{uiText('ApiClient.NoAuth')}</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="apikey">API Key</option>
                  <option value="oauth2">OAuth 2.0</option>
                </Select>
              </Field>
              {auth.type === 'inherit' && <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('ApiClient.ResolveInheritedAuthenticationWhenSending')}</div>}
              {auth.type === 'bearer' && (
                <Field label="Token" hint={uiText('ApiClient.SupportsVariable')}>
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
                    <Field label={uiText('Common.Key')}><Input mono value={auth.apiKeyName ?? ''} onChange={(e) => patchAuth({ apiKeyName: e.target.value })} placeholder="X-API-Key" /></Field>
                    <Field label="Value"><Input mono type="password" value={auth.apiKeyValue ?? ''} onChange={(e) => patchAuth({ apiKeyValue: e.target.value })} /></Field>
                  </div>
                  <Field label={uiText('ApiClient.AddTo')}>
                    <Select className="w-[200px]" value={auth.apiKeyIn ?? 'header'} onChange={(e) => patchAuth({ apiKeyIn: e.target.value as 'header' | 'query' })}>
                      <option value="header">{uiText('ApiClient.Header')}</option>
                      <option value="query">{uiText('ApiClient.Query')}</option>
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
                  <Field label="Access Token" hint={uiText('ApiClient.LeaveBlankToRequestAClient')}>
                    <Input mono type="password" value={auth.oauth2?.accessToken ?? ''} onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, accessToken: e.target.value } })} />
                  </Field>
                </div>
              )}
            </div>
          )}

          {reqTab === 'headers' && (
            <div className="space-y-2">
              <div className="text-[11.5px] text-muted-foreground">{uiText('ApiClient.HeadersSupport')} {uiText('ApiClient.Variable')}{uiText('ApiClient.SensitiveHeaderValuesAreMasked')}</div>
              <KVEditor items={cfg.headers} onChange={(items) => patch({ headers: items })} keyPlaceholder={uiText('ApiClient.Header2')} valuePlaceholder={uiText('ApiClient.HeaderValue')} maskSecret />
            </div>
          )}

          {reqTab === 'body' && (
            <div className="flex h-full min-h-[220px] flex-col gap-2">
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-[11.5px] text-muted-foreground">{uiText('ApiClient.BodyType')}</span>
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
                          toast('success', uiText('ApiClient.JsonFormatted'))
                        } catch (e) {
                          toast('error', uiText('Common.InvalidJson') + errMsg(e))
                        }
                      }}
                    >
                      {uiText('ApiClient.FormatJson')}</Button>
                    <span className="ml-auto text-[11px] text-muted-foreground">{uiText('ApiClient.Supports')} {uiText('ApiClient.Variable')}  {uiText('ApiClient.Substitution')}</span>
                  </>
                )}
              </div>
              {body.type === 'none' && <div className="rounded-lg border border-dashed border-border p-4 text-[12px] text-muted-foreground">{uiText('ApiClient.NoRequestBody')}</div>}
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
                <KVEditor items={body.urlencoded?.length ? body.urlencoded : [newKV()]} onChange={(items) => patchBody({ urlencoded: items })} keyPlaceholder={uiText('ApiClient.Field2')} valuePlaceholder={uiText('ApiClient.Value2')} maskSecret />
              )}
              {body.type === 'form-data' && (
                <div className="overflow-hidden rounded-lg border border-border bg-card">
                  <table className="w-full table-fixed text-[12.5px]">
                    <thead className="bg-panel text-[11px] text-muted-foreground">
                      <tr>
                        <th className="w-[34px] px-2 py-1.5"></th>
                        <th className="w-[26%] px-2 py-1.5 text-left font-medium">{uiText('ApiClient.Field')}</th>
                        <th className="w-[86px] px-2 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                        <th className="px-2 py-1.5 text-left font-medium">{uiText('ApiClient.ValueFile')}</th>
                        <th className="w-[34px] px-1 py-1.5"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(body.formData ?? []).map((f) => (
                        <tr key={f.id} className="border-t border-border">
                          <td className="px-2 py-1 text-center">
                            <input type="checkbox" className="accent-[var(--primary)]" checked={f.enabled} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, enabled: e.target.checked } : x)) })} />
                          </td>
                          <td className="px-1 py-1"><input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder={uiText('ApiClient.Field')} value={f.key} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, key: e.target.value } : x)) })} /></td>
                          <td className="px-1 py-1">
                            <Select className="h-6 py-0 text-[11.5px]" value={f.kind ?? 'text'} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, kind: e.target.value as 'text' | 'file' } : x)) })}>
                              <option value="text">text</option>
                              <option value="file">file</option>
                            </Select>
                          </td>
                          <td className="px-1 py-1">
                            {(f.kind ?? 'text') === 'file' ? (
                              <div className="flex items-center gap-1">
                                <input className="h-6 min-w-0 flex-1 rounded px-1.5 font-mono text-[11.5px] outline-none focus:bg-muted/60" placeholder={uiText('ApiClient.LocalPath')} value={f.filePath ?? ''} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: e.target.value } : x)) })} />
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={async () => {
                                    const p = await api.dialog.pickFile()
                                    if (p) patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: p } : x)) })
                                  }}
                                >
                                  <FileUp size={11} />  {uiText('Common.Select')}</Button>
                              </div>
                            ) : (
                              <input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder={uiText('Common.Value')} value={f.value} onChange={(e) => patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)) })} />
                            )}
                          </td>
                          <td className="px-1 py-1 text-center">
                            <button className="text-muted-foreground hover:text-destructive" onClick={() => patchBody({ formData: (body.formData ?? []).filter((x) => x.id !== f.id) })}><X size={12} /></button>
                          </td>
                        </tr>
                      ))}
                      {(body.formData ?? []).length === 0 && <tr><td colSpan={5} className="py-4 text-center text-[12px] text-muted-foreground">{uiText('ApiClient.NoFieldsYet')}</td></tr>}
                    </tbody>
                  </table>
                  <div className="border-t border-border p-1.5">
                    <Button size="xs" variant="ghost" icon={<Plus size={11} />} onClick={() => patchBody({ formData: [...(body.formData ?? []), { ...newKV(), kind: 'text' } as ApiFormField] })}>
                      {uiText('ApiClient.AddField')}</Button>
                  </div>
                </div>
              )}
              {body.type === 'binary' && (
                <div className="flex items-center gap-2">
                  <Input mono className="flex-1" placeholder={uiText('ApiClient.BinaryFilePath')} value={body.binaryFilePath ?? ''} onChange={(e) => patchBody({ binaryFilePath: e.target.value })} />
                  <Button
                    variant="outline"
                    size="md"
                    icon={<FileUp size={13} />}
                    onClick={async () => {
                      const p = await api.dialog.pickFile()
                      if (p) patchBody({ binaryFilePath: p })
                    }}
                  >
                    {uiText('ApiClient.ChooseFile')}</Button>
                </div>
              )}
            </div>
          )}

          {reqTab === 'scripts' && (
            <div className="space-y-3">
              <div className="rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                {uiText('ApiClient.RunPostmanStyleScriptsInAn')}<code className="font-mono">pm.environment.set / get · pm.globals · pm.variables · pm.response.json() / .code / .status · pm.test / pm.expect · console.log</code>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                  <span>{uiText('ApiClient.PreRequestScript')}</span>
                  <span className="text-[11px] font-normal text-muted-foreground">{uiText('ApiClient.UpdateVariablesWithPmEnvironmentSet')}</span>
                </div>
                <div className="h-[150px] overflow-hidden rounded-lg border border-border">
                  <CodeEditor language="javascript" value={cfg.scripts.preRequest ?? ''} onChange={(v) => patchScripts({ preRequest: v })} options={{ minimap: { enabled: false }, lineNumbers: 'on' }} />
                </div>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                  <span>{uiText('ApiClient.PostResponseTests')}</span>
                  <AiAction variant="ghost" size="xs" onClick={() => void aiGenerateTests()}>{uiText('ApiClient.GenerateTests')}</AiAction>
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
              {response.truncated && <Badge color="amber">{uiText('ApiClient.ResponseTruncated')}</Badge>}
              {response.tests.length > 0 && (
                <Badge color={response.tests.every((t) => t.passed) ? 'green' : 'red'}>
                  Tests {response.tests.filter((t) => t.passed).length}/{response.tests.length}  {uiText('Common.Passed')}</Badge>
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
                  <button className="px-1 text-xs text-primary" onClick={()=>inspect(response.bodyText)}>JSON ↗</button>
                  <IconButton size="sm" title={uiText('ApiClient.CopyBody')} onClick={copyResponseBody}><Copy size={12} /></IconButton>
                </>
              )}
              <AiAction variant="ghost" size="xs" onClick={() => void aiExplainResponse()}>{uiText('ApiClient.ExplainResponse')}</AiAction>
              <AiAction icon={null} variant="ghost" size="xs" onClick={() => void aiGenerateTests()}>{uiText('ApiClient.GenerateTests')}</AiAction>
              <AiAction icon={null} variant="ghost" size="xs" onClick={() => void aiGenerateTypes()}>{uiText('ApiClient.Types')}</AiAction>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {sending && (
            <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-muted-foreground"><Loader2 size={14} className="animate-spin" />  {uiText('ApiClient.Sending2')}</div>
          )}
          {!sending && !response && (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
              <Send size={22} />
              {uiText('ApiClient.SendARequestOrPressCtrl')}</div>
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
                  <pre data-font-text="default" className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{prettyBody}</pre>
                ) : (
                  <pre data-font-text="default" className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">{response.bodyText}</pre>
                )
              ) : (
                !isImageResponse && <div className="text-[12.5px] text-muted-foreground">{uiText('ApiClient.EmptyBody')}</div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground">
                <span className="font-mono">{response.method} {response.finalUrl}</span>
                {response.contentType && <span>Content-Type: {response.contentType}</span>}
                {response.variableChanges && response.variableChanges.length > 0 && (
                  <span className="text-primary">{uiText('ApiClient.VariableChanges')}{response.variableChanges.map((v) => `${v.scope}.${v.key}${v.value === null ? uiText('ApiClient.Deleted') : '=' + v.value}`).join('，')}</span>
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
              {response.tests.length === 0 && <div className="text-[12.5px] text-muted-foreground">{uiText('ApiClient.AddPmTestAssertionsUnderScripts')}</div>}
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
            <pre data-font-text="default" className="selectable whitespace-pre-wrap break-all rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-relaxed">
              {response.consoleLogs.length ? response.consoleLogs.join('\n') : uiText('ApiClient.NoConsoleOutput')}
            </pre>
          )}
        </div>
      </div>
      )}

      {/* API 环境变量管理弹窗 */}
      <Modal
        open={envMgrOpen}
        onClose={() => setEnvMgrOpen(false)}
        title={uiText('ApiClient.ApiEnvironments')}
        width={760}
        footer={<Button variant="ghost" size="md" onClick={() => setEnvMgrOpen(false)}>{uiText('Common.Close')}</Button>}
      >
        <div className="flex gap-3">
          <div className="w-[190px] shrink-0 space-y-1">
            <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('ApiClient.ApiEnvironments2')}</div>
            {envs.map((e) => (
              <button
                key={e.id}
                className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-muted/70', envEdit?.id === e.id && 'bg-accent text-accent-foreground')}
                onClick={() => startEditEnv(e)}
              >
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                {e.isProduction && <Badge color="red">{uiText('MiscSidebar.Production')}</Badge>}
              </button>
            ))}
            {envs.length === 0 && <div className="rounded-md border border-dashed border-border px-2 py-4 text-center text-[11.5px] text-muted-foreground">{uiText('ApiClient.NoEnvironmentsYet')}</div>}
            <Button variant="outline" size="sm" icon={<Plus size={12} />} className="mt-2 w-full" onClick={startNewEnv}>
              {uiText('Common.NewEnvironment')}</Button>
          </div>
          <div className="min-w-0 flex-1">
            {envEdit ? (
              <div className="space-y-3">
                <Field label={uiText('Common.EnvironmentName')} required>
                  <Input value={envEdit.name} placeholder={uiText('ApiClient.EGDevelopmentTestProduction')} onChange={(e) => setEnvEdit({ ...envEdit, name: e.target.value })} />
                </Field>
                <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <input type="checkbox" className="accent-[var(--primary)]" checked={envEdit.isProduction} onChange={(e) => setEnvEdit({ ...envEdit, isProduction: e.target.checked })} />
                  {uiText('ApiClient.ProductionAdditionalWarnings')}</label>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <div className="text-[12px] font-medium">{uiText('ApiClient.VariablesUse')} {uiText('ApiClient.Name')}  {uiText('ApiClient.InRequestsEG')} {'{{base_url}}'}）</div>
                    <Button variant="outline" size="xs" icon={<Plus size={11} />} onClick={() => setEnvEdit({ ...envEdit, vars: [...envEdit.vars, newKV()] })}>{uiText('ApiClient.AddVariable')}</Button>
                  </div>
                  <div className="max-h-[240px] space-y-1 overflow-y-auto">
                    {envEdit.vars.map((v) => (
                      <div key={v.id} className="flex items-center gap-1.5">
                        <input type="checkbox" className="accent-[var(--primary)]" checked={v.enabled} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, enabled: e.target.checked } : x)) })} />
                        <input className="field-sm w-[140px] shrink-0 font-mono text-[12px]" placeholder={uiText('ApiClient.Variable2')} value={v.key} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, key: e.target.value } : x)) })} />
                        <input className="field-sm min-w-0 flex-1 font-mono text-[12px]" placeholder={uiText('ApiClient.VariableValue')} value={v.value} onChange={(e) => setEnvEdit({ ...envEdit, vars: envEdit.vars.map((x) => (x.id === v.id ? { ...x, value: e.target.value } : x)) })} />
                        <IconButton size="sm" title={uiText('ApiClient.DeleteVariable')} onClick={() => setEnvEdit({ ...envEdit, vars: envEdit.vars.filter((x) => x.id !== v.id) })}>
                          <Trash2 size={12} className="text-destructive" />
                        </IconButton>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <Button variant="primary" size="sm" loading={envSaving} onClick={() => void saveEnvDraft()}>{envEdit.id ? uiText('ApiClient.SaveEnvironment') : uiText('ApiClient.CreateEnvironment')}</Button>
                  {envEdit.id && (
                    <Button variant="ghost" size="sm" icon={<Trash2 size={12} />} onClick={() => { const cur = envs.find((x) => x.id === envEdit.id); if (cur) void removeEnvDraft(cur) }}>{uiText('Common.DeleteEnvironment')}</Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setEnvEdit(null)}>{uiText('Common.Cancel')}</Button>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
                <Globe size={26} />
                <div>{uiText('ApiClient.SelectAnEnvironmentOrCreateOne')}</div>
                <div className="text-[11.5px]">{uiText('ApiClient.ApiVariablesApplyToRequestsOnly')}</div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* 历史弹窗 */}
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title={uiText('ApiClient.RequestHistory')} width={860} footer={<Button variant="ghost" size="md" onClick={() => setHistoryOpen(false)}>{uiText('Common.Close')}</Button>}>
        <div className="max-h-[56vh] overflow-y-auto">
          {history.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-muted-foreground">{uiText('ApiClient.NoRequests')}</div>
          ) : (
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Time')}</th><th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Method')}</th><th className="px-2 py-1.5 text-left font-medium">URL</th><th className="px-2 py-1.5 text-left font-medium">{uiText('Common.Status')}</th><th className="px-2 py-1.5 text-right font-medium">{uiText('Common.Duration')}</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className="cursor-pointer border-t border-border hover:bg-muted/60" onClick={() => void loadHistoryEntry(h)} title={uiText('ApiClient.LoadInEditor')}>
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
              const ok = await confirm({ title: uiText('ApiClient.ClearHistory'), message: uiText('ApiClient.ClearAllRequestHistory'), tone: 'danger', confirmLabel: uiText('Common.Clear') })
              if (!ok) return
              await api.api.clearHistory()
              setHistory([])
            }}
          >
            {uiText('ApiClient.ClearHistory')}</Button>
        </div>
      </Modal>

      {/* AI 生成请求 */}
      <Modal
        open={!!genOpen}
        onClose={() => setGenOpen(null)}
        title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-primary" />  {uiText('ApiClient.GenerateRequest')}</span>}
        width={700}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setGenOpen(null)}>{uiText('Common.Cancel')}</Button>
            {genOpen?.proposal || genOpen?.raw ? (
              <AiResultActions text={genOpen.proposal ? requestPreview(genOpen.proposal) : genOpen.raw} retry={runGenerate}
                apply={genOpen.proposal ? () => {
                  if (!genOpen.proposal) return
                  const {method, url, params, headers, auth, body} = genOpen.proposal
                  patch({method, url, params, headers, auth, body})
                  setGenOpen(null)
                  toast('success', uiText('ApiClient.ReviewTheGeneratedRequestBeforeSaving'))
                } : undefined} />
            ) : <AiAction variant="primary" data-ai-generate loading={genOpen?.loading} disabled={!genOpen?.desc.trim()} onClick={runGenerate}>{uiText('Common.Generate')}</AiAction>}
          </>
        }
      >
        <div className="space-y-2">
          <div className="text-[12.5px] text-muted-foreground">{uiText('AI.requestHint')}</div>
          <textarea disabled={genOpen?.loading} autoFocus className="field h-[110px] resize-none py-2" placeholder={uiText('ApiClient.PostAnOrderWithAJson')} value={genOpen?.desc ?? ''} onChange={(e) => setGenOpen((g) => (g ? { loading: false, desc: e.target.value } : g))} />
          {genOpen?.proposal && <AiChanges before={requestPreview(cfg)} after={requestPreview(genOpen.proposal)} />}
          {genOpen?.raw && <SimpleMarkdown text={genOpen.raw} />}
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
        title={<span className="flex items-center gap-2"><Sparkles size={15} className="text-primary" /> {aiModal?.title}</span>}
        width={720}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setAiModal(null)}>{uiText('Common.Close')}</Button>
            {aiModal && !aiModal.loading && <AiResultActions text={aiModal.code || aiModal.text}
              retry={aiModal.retry} apply={aiModal.onAction} label={aiModal.actionLabel} />}
          </>
        }
      >
        {aiModal?.loading ? (
          <AiPending />
        ) : (
          <div className="max-h-[60vh] overflow-y-auto">
            {aiModal?.tests && <AiChanges before={cfg.scripts.test || ''} after={cfg.scripts.test ? uiText('ApiClient.AiGeneratedTests', cfg.scripts.test, aiModal.tests) : aiModal.tests} />}
            <SimpleMarkdown text={notesForDraft(aiModal?.text || '', cfg.scripts.test ? aiModal?.tests : undefined)} />
          </div>
        )}
      </Modal>

    </div>
  )
}