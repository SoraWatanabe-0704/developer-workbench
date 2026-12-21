import { create } from 'zustand'
import type { AiAgentRequestMessage, AiAgentTargetKind, AiContextSection, AiMessage, AiProvider } from '@shared/types'
import { api, errMsg, uid } from '../lib/utils'

export interface AiToolCallView {
  id: string
  name: string
  args: Record<string, unknown>
  status: 'pending' | 'running' | 'done' | 'error' | 'rejected'
  result?: unknown
  error?: string
  risk?: 'safe' | 'confirm' | 'danger'
  riskReason?: string
}

export interface AiMsg {
  id: string
  role: 'user' | 'assistant'
  content: string
  streaming?: boolean
  error?: string
  durationMs?: number
  provider?: string
  ts: number
  toolCalls?: AiToolCallView[]
}

const MAX_AGENT_STEPS = 5

interface AiState {
  providers: AiProvider[]
  providerId: string | null
  messages: AiMsg[]
  context: AiContextSection[]
  streaming: boolean
  requestId: string | null
  /** 受限 Agent 会话状态（SSH 运维 / 本地终端） */
  agentTargetKind: AiAgentTargetKind
  agentTargetId: string | null
  agentHostLabel: string
  agentHistory: AiAgentRequestMessage[]
  agentSteps: number
  agentFiles: string[]
  refreshProviders: () => Promise<void>
  setProvider: (id: string | null) => void
  send: (text: string, opts?: { context?: AiContextSection[]; systemPrompt?: string }) => Promise<boolean>
  clear: () => void
  addContext: (sec: AiContextSection) => void
  upsertContexts: (secs: AiContextSection[]) => void
  removeContext: (i: number) => void
  clearContext: () => void
  pushLocal: (role: 'user' | 'assistant', content: string, error?: string) => void
  bindAgent: (targetKind: AiAgentTargetKind, targetId: string | null, hostLabel: string) => void
  addAgentFile: (path: string) => void
  removeAgentFile: (path: string) => void
  sendAgent: (text: string, opts: { targetKind: AiAgentTargetKind; targetId: string; hostLabel: string }) => Promise<boolean>
  approveToolCall: (msgId: string, callId: string) => Promise<void>
  rejectToolCall: (msgId: string, callId: string) => void
}

let subscribed = false
let reqToMsg = new Map<string, string>()
let listeners = 0

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  api.events.onAiStream((ev) => {
    const state = useAiStore.getState()
    const msgId = reqToMsg.get(ev.requestId)
    if (!msgId) return
    if (ev.type === 'delta') {
      useAiStore.setState({
        messages: state.messages.map((m) => (m.id === msgId ? { ...m, content: m.content + (ev.delta ?? '') } : m))
      })
    } else if (ev.type === 'done') {
      reqToMsg.delete(ev.requestId)
      useAiStore.setState({
        streaming: false,
        requestId: null,
        messages: state.messages.map((m) => (m.id === msgId ? { ...m, streaming: false, durationMs: ev.durationMs } : m))
      })
    } else if (ev.type === 'error') {
      reqToMsg.delete(ev.requestId)
      useAiStore.setState({
        streaming: false,
        requestId: null,
        messages: state.messages.map((m) => (m.id === msgId ? { ...m, streaming: false, error: ev.error || '请求失败' } : m))
      })
    }
  })
  // 保持引用计数避免被裁剪
  listeners++
}

export const useAiStore = create<AiState>((set, get) => {
  const patchMsg = (id: string, patch: Partial<AiMsg>): void => {
    set({ messages: get().messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) })
  }

  const patchToolCall = (msgId: string, callId: string, patch: Partial<AiToolCallView>): void => {
    set({
      messages: get().messages.map((m) =>
        m.id === msgId ? { ...m, toolCalls: m.toolCalls?.map((c) => (c.id === callId ? { ...c, ...patch } : c)) } : m
      )
    })
  }

  const runAgentStep = async (assistantId: string, targetKind: AiAgentTargetKind, targetId: string, hostLabel: string): Promise<void> => {
    const started = Date.now()
    try {
      const st = get()
      const res = await api.ai.agentStep({
        providerId: st.providerId ?? undefined,
        targetKind,
        connectionId: targetKind === 'ssh' ? targetId : undefined,
        termId: targetKind === 'local' ? targetId : undefined,
        targetLabel: hostLabel,
        allowedLocalPaths: targetKind === 'ssh' ? st.agentFiles : [],
        context: st.context,
        messages: st.agentHistory
      })
      // 受限 MVP：每步只处理一个工具调用，避免多个待确认调用导致协议错位
      const calls = (res.toolCalls ?? []).slice(0, 1)
      if (calls.length > 0) {
        const toolCalls: AiToolCallView[] = calls.map((tc) => ({
          id: tc.id,
          name: tc.name,
          args: tc.arguments,
          status: 'pending',
          risk: tc.risk,
          riskReason: tc.riskReason
        }))
        const assistantHistory: AiAgentRequestMessage = {
          role: 'assistant',
          content: res.content || '',
          tool_calls: calls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } }))
        }
        set({ agentHistory: [...get().agentHistory, assistantHistory], agentTargetKind: targetKind, agentTargetId: targetId, agentHostLabel: hostLabel })
        patchMsg(assistantId, {
          content: res.content || '',
          streaming: false,
          durationMs: res.durationMs ?? Date.now() - started,
          provider: res.provider,
          toolCalls
        })
      } else {
        set({ agentHistory: [...get().agentHistory, { role: 'assistant', content: res.content || '' }] })
        patchMsg(assistantId, {
          content: res.content || '（模型没有返回内容）',
          streaming: false,
          durationMs: res.durationMs ?? Date.now() - started,
          provider: res.provider
        })
      }
      set({ streaming: false })
    } catch (e) {
      patchMsg(assistantId, { streaming: false, error: errMsg(e) })
      set({ streaming: false })
    }
  }

  return {
    providers: [],
    providerId: null,
    messages: [],
    context: [],
    streaming: false,
    requestId: null,
    agentTargetKind: 'ssh',
    agentTargetId: null,
    agentHostLabel: '',
    agentHistory: [],
    agentSteps: 0,
    agentFiles: [],

    async refreshProviders() {
      try {
        const providers = await api.ai.listProviders()
        const cur = get().providerId
        set({ providers, providerId: cur && providers.some((p) => p.id === cur) ? cur : (providers[0]?.id ?? null) })
      } catch {
        /* ignore */
      }
    },

    setProvider(id) {
      set({ providerId: id })
    },

    async send(text, opts) {
      const trimmed = text.trim()
      if (!trimmed || get().streaming) return false
      const providers = get().providers
      if (providers.length === 0) {
        get().pushLocal('assistant', '', '尚未配置 AI 模型。请先到「设置 → AI 模型」添加 OpenAI 兼容接口或 Ollama 本地模型。')
        return false
      }
      ensureSubscribed()
      const userMsg: AiMsg = { id: uid('m_'), role: 'user', content: trimmed, ts: Date.now() }
      const assistantId = uid('m_')
      const reqId = uid('req_')
      reqToMsg.set(reqId, assistantId)
      const history: AiMessage[] = [...get().messages.filter((m) => !m.error && m.content), userMsg].map((m) => ({ role: m.role, content: m.content }))
      const context = opts?.context ?? get().context
      set({
        messages: [...get().messages, userMsg, { id: assistantId, role: 'assistant', content: '', streaming: true, ts: Date.now() }],
        streaming: true,
        requestId: reqId
      })
      try {
        await api.ai.chat({ requestId: reqId, providerId: get().providerId ?? undefined, messages: history, context, systemPrompt: opts?.systemPrompt })
        return true
      } catch (e) {
        reqToMsg.delete(reqId)
        set({
          streaming: false,
          requestId: null,
          messages: get().messages.map((m) => (m.id === assistantId ? { ...m, streaming: false, error: errMsg(e) } : m))
        })
        return false
      }
    },

    clear() {
      set({ messages: [], streaming: false, requestId: null, agentHistory: [], agentSteps: 0, agentTargetKind: 'ssh', agentTargetId: null, agentHostLabel: '', agentFiles: [] })
    },

    addContext(sec) {
      get().upsertContexts([sec])
    },

    upsertContexts(secs) {
      if (secs.length === 0) return
      const next = [...get().context]
      for (const sec of secs) {
        if (sec.key) {
          const idx = next.findIndex((c) => c.key === sec.key)
          if (idx >= 0) next[idx] = sec
          else next.push(sec)
          continue
        }
        const exists = next.some((c) => c.title === sec.title && c.content === sec.content)
        if (!exists) next.push(sec)
      }
      set({ context: next })
    },

    removeContext(i) {
      set({ context: get().context.filter((_, idx) => idx !== i) })
    },

    clearContext() {
      set({ context: [] })
    },

    pushLocal(role, content, error) {
      set({ messages: [...get().messages, { id: uid('m_'), role, content, error, ts: Date.now() }] })
    },

    bindAgent(targetKind, targetId, hostLabel) {
      if (!targetId) return
      const same = get().agentTargetKind === targetKind && get().agentTargetId === targetId
      if (!same) {
        set({ agentTargetKind: targetKind, agentTargetId: targetId, agentHostLabel: hostLabel, agentHistory: [], agentSteps: 0, agentFiles: [] })
      } else if (hostLabel && hostLabel !== get().agentHostLabel) {
        set({ agentHostLabel: hostLabel })
      }
    },

    addAgentFile(path) {
      if (!path || get().agentFiles.includes(path)) return
      set({ agentFiles: [...get().agentFiles, path] })
    },

    removeAgentFile(path) {
      set({ agentFiles: get().agentFiles.filter((p) => p !== path) })
    },

    async sendAgent(text, opts) {
      const trimmed = text.trim()
      if (!trimmed || get().streaming) return false
      if (get().messages.some((m) => m.toolCalls?.some((c) => c.status === 'pending' || c.status === 'running'))) {
        get().pushLocal('assistant', '', '还有待确认或执行中的工具操作，请先允许或拒绝后再发送新消息。')
        return false
      }
      const providers = get().providers
      if (providers.length === 0) {
        get().pushLocal('assistant', '', '尚未配置 AI 模型。请先到「设置 → AI 模型」添加 OpenAI 兼容接口或 Ollama 本地模型。')
        return false
      }
      ensureSubscribed()
      if (get().agentTargetKind !== opts.targetKind || get().agentTargetId !== opts.targetId) {
        set({ agentTargetKind: opts.targetKind, agentTargetId: opts.targetId, agentHostLabel: opts.hostLabel, agentHistory: [], agentSteps: 0, agentFiles: [] })
      }
      const userMsg: AiMsg = { id: uid('m_'), role: 'user', content: trimmed, ts: Date.now() }
      const assistantId = uid('m_')
      const history: AiAgentRequestMessage[] = [...get().agentHistory, { role: 'user', content: trimmed }]
      set({
        messages: [...get().messages, userMsg, { id: assistantId, role: 'assistant', content: '', streaming: true, ts: Date.now() }],
        streaming: true,
        agentHistory: history
      })
      await runAgentStep(assistantId, opts.targetKind, opts.targetId, opts.hostLabel)
      return true
    },

    async approveToolCall(msgId, callId) {
      const st = get()
      const msg = st.messages.find((m) => m.id === msgId)
      const call = msg?.toolCalls?.find((c) => c.id === callId)
      if (!call || call.status !== 'pending' || st.streaming) return
      const targetKind = st.agentTargetKind
      const targetId = st.agentTargetId
      if (!targetId) return
      if (st.agentSteps >= MAX_AGENT_STEPS) {
        patchToolCall(msgId, callId, { status: 'rejected', error: '已达到最多 5 步工具调用上限' })
        return
      }
      patchToolCall(msgId, callId, { status: 'running' })
      let res
      try {
        res = await api.ai.agentExec({ targetKind, connectionId: targetKind === 'ssh' ? targetId : undefined, termId: targetKind === 'local' ? targetId : undefined, tool: call.name, args: call.args, allowedLocalPaths: targetKind === 'ssh' ? get().agentFiles : [] })
      } catch (e) {
        res = { ok: false, error: errMsg(e) }
      }
      const steps = get().agentSteps + 1
      set({ agentSteps: steps })
      if (res.ok) {
        patchToolCall(msgId, callId, { status: 'done', result: res.result })
      } else {
        patchToolCall(msgId, callId, { status: 'error', error: res.error || '执行失败' })
      }
      const toolContent = JSON.stringify(res.ok ? res.result ?? { ok: true } : { error: res.error || '执行失败' }).slice(0, 14000)
      set({ agentHistory: [...get().agentHistory, { role: 'tool', tool_call_id: callId, name: call.name, content: toolContent }] })
      if (steps >= MAX_AGENT_STEPS) {
        set({
          messages: [
            ...get().messages,
            {
              id: uid('m_'),
              role: 'assistant',
              content: '已达到最多 5 步工具调用上限，已停止继续调用工具。你可以继续发消息让我接着处理。',
              ts: Date.now()
            }
          ]
        })
        return
      }
      const nextId = uid('m_')
      set({
        messages: [...get().messages, { id: nextId, role: 'assistant', content: '', streaming: true, ts: Date.now() }],
        streaming: true
      })
      await runAgentStep(nextId, targetKind, targetId, get().agentHostLabel)
    },

    rejectToolCall(msgId, callId) {
      const st = get()
      const msg = st.messages.find((m) => m.id === msgId)
      const call = msg?.toolCalls?.find((c) => c.id === callId)
      if (!call || call.status !== 'pending') return
      patchToolCall(msgId, callId, { status: 'rejected' })
      set({
        agentHistory: [
          ...get().agentHistory,
          { role: 'tool', tool_call_id: callId, name: call.name, content: '用户拒绝执行该工具调用。请停止操作并简要说明，等待用户下一步指示。' }
        ]
      })
      patchMsg(msgId, { streaming: false })
    }
  }
})

void listeners
