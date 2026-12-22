import { outboundMessages, outboundTools } from './outbound'
import type { AiMessage, AiProvider, RedactionSettings } from '../../../shared/types'

// ============================================================================
// AI Gateway — Provider Adapter（OpenAI 兼容接口 + Ollama 本地模型）
// ============================================================================

export interface ChatOptions {
  redaction?: RedactionSettings
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ChatResult {
  content: string
  usage?: unknown
  finishReason?: string
}

function resolveEndpoint(provider: AiProvider): { url: string; kind: 'openai' | 'ollama' } {
  const base = (provider.baseUrl || '').trim().replace(/\/+$/, '')
  if (provider.type === 'ollama') {
    const url = /\/api\/chat$/.test(base) ? base : `${base}/api/chat`
    return { url, kind: 'ollama' }
  }
  let url: string
  if (/\/chat\/completions$/.test(base)) url = base
  else if (/\/v1$/.test(base)) url = `${base}/chat/completions`
  else url = `${base}/v1/chat/completions`
  return { url, kind: 'openai' }
}

function buildBody(provider: AiProvider, messages: AiMessage[], opts: ChatOptions, stream: boolean): Record<string, unknown> {
  messages = outboundMessages(messages, opts.redaction)
  const temperature = opts.temperature ?? provider.temperature ?? 0.2
  const maxTokens = opts.maxTokens ?? provider.maxTokens ?? 4096
  if (provider.type === 'ollama') {
    return {
      model: provider.model,
      messages,
      stream,
      options: { temperature, num_predict: maxTokens }
    }
  }
  return {
    model: provider.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream,
    // 让 OpenAI 兼容接口在流式响应末尾返回 usage，用于 Token 统计与预算控制
    ...(stream ? { stream_options: { include_usage: true } } : {})
  }
}

function buildHeaders(provider: AiProvider, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
  return headers
}

export async function chatCompletion(provider: AiProvider, apiKey: string, messages: AiMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
  const { url, kind } = resolveEndpoint(provider)
  const ctrl = new AbortController()
  const timeoutMs = opts.timeoutMs ?? provider.timeoutMs ?? 60000
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const onOuterAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onOuterAbort)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(provider, apiKey),
      body: JSON.stringify(buildBody(provider, messages, opts, false)),
      signal: ctrl.signal
    })
    const text = await res.text()
    if (!res.ok) {
      throw new Error(`AI 服务返回 ${res.status}：${extractErrorMessage(text)}`)
    }
    let json: Record<string, unknown>
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error('AI 服务返回了无法解析的响应')
    }
    if (kind === 'ollama') {
      const msg = json.message as { content?: string } | undefined
      return { content: msg?.content ?? String(json.response ?? ''), usage: { prompt_eval_count: json.prompt_eval_count, eval_count: json.eval_count }, finishReason: json.done_reason as string | undefined }
    }
    const choices = json.choices as { message?: { content?: string }; finish_reason?: string }[] | undefined
    return {
      content: choices?.[0]?.message?.content ?? '',
      finishReason: choices?.[0]?.finish_reason,
      usage: json.usage
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`AI 请求超时（${timeoutMs}ms）`)
    throw e
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onOuterAbort)
  }
}

export async function chatCompletionStream(provider: AiProvider, apiKey: string, messages: AiMessage[], opts: ChatOptions, onDelta: (delta: string) => void): Promise<ChatResult> {
  const { url, kind } = resolveEndpoint(provider)
  const ctrl = new AbortController()
  const timeoutMs = opts.timeoutMs ?? provider.timeoutMs ?? 120000
  let timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const resetTimer = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => ctrl.abort(), timeoutMs)
  }
  const onOuterAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onOuterAbort)
  let content = ''
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(provider, apiKey),
      body: JSON.stringify(buildBody(provider, messages, opts, true)),
      signal: ctrl.signal
    })
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '')
      throw new Error(`AI 服务返回 ${res.status}：${extractErrorMessage(text)}`)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let usage: unknown
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      resetTimer()
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue
        if (kind === 'ollama') {
          let obj: Record<string, unknown>
          try {
            obj = JSON.parse(line)
          } catch {
            continue
          }
          const delta = (obj.message as { content?: string } | undefined)?.content
          if (delta) {
            content += delta
            onDelta(delta)
          }
          if (obj.done) {
            usage = { prompt_eval_count: obj.prompt_eval_count, eval_count: obj.eval_count }
          }
        } else {
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (payload === '[DONE]') continue
          let obj: Record<string, unknown>
          try {
            obj = JSON.parse(payload)
          } catch {
            continue
          }
          if (obj.usage) usage = obj.usage
          if (obj.error) throw new Error(String((obj.error as { message?: string }).message || JSON.stringify(obj.error)))
          const choices = obj.choices as { delta?: { content?: string } }[] | undefined
          const delta = choices?.[0]?.delta?.content
          if (delta) {
            content += delta
            onDelta(delta)
          }
        }
      }
    }
    return { content, usage }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('AI 请求已取消或超时')
    throw e
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onOuterAbort)
  }
}

/** 连通性测试 */
export async function testProvider(provider: AiProvider, apiKey: string): Promise<{ ok: boolean; message: string; models?: string[] }> {
  const base = (provider.baseUrl || '').trim().replace(/\/+$/, '')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), Math.min(provider.timeoutMs || 15000, 15000))
  try {
    if (provider.type === 'ollama') {
      const res = await fetch(`${base}/api/tags`, { signal: ctrl.signal })
      const text = await res.text()
      if (!res.ok) return { ok: false, message: `Ollama 返回 ${res.status}：${extractErrorMessage(text)}` }
      let models: string[] = []
      try {
        const json = JSON.parse(text) as { models?: { name: string }[] }
        models = (json.models ?? []).map((m) => m.name)
      } catch {
        /* ignore */
      }
      const hasModel = models.length === 0 || models.some((m) => m === provider.model || m.startsWith(provider.model + ':'))
      if (!hasModel) return { ok: true, message: `连接成功，但未找到模型 ${provider.model}（可用：${models.slice(0, 5).join(', ')}）`, models }
      return { ok: true, message: `连接成功，模型 ${provider.model} 可用（共 ${models.length} 个本地模型）`, models }
    }
    const modelsUrl = /\/v1$/.test(base) ? `${base}/models` : /\/chat\/completions$/.test(base) ? base.replace(/\/chat\/completions$/, '/models') : `${base}/v1/models`
    const res = await fetch(modelsUrl, { headers: buildHeaders(provider, apiKey), signal: ctrl.signal })
    const text = await res.text()
    if (res.ok) {
      let count: number | null = null
      try {
        const json = JSON.parse(text) as { data?: unknown[] }
        count = json.data ? json.data.length : null
      } catch {
        /* ignore */
      }
      return { ok: true, message: `连接成功${count !== null ? `，可用模型 ${count} 个` : ''}` }
    }
    // 某些兼容服务不实现 /models，退化为最小对话请求
    try {
      const r2 = await fetch(resolveEndpoint(provider).url, {
        method: 'POST',
        headers: buildHeaders(provider, apiKey),
        body: JSON.stringify(buildBody(provider, [{ role: 'user', content: 'ping' }], { maxTokens: 8 }, false)),
        signal: ctrl.signal
      })
      if (r2.ok) return { ok: true, message: '连接成功（模型接口可访问）' }
      const t2 = await r2.text()
      return { ok: false, message: `连接失败：${r2.status} ${extractErrorMessage(t2)}` }
    } catch {
      return { ok: false, message: `连接失败：${res.status} ${extractErrorMessage(text)}` }
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return { ok: false, message: '连接超时' }
    return { ok: false, message: `连接失败：${(e as Error).message}` }
  } finally {
    clearTimeout(timer)
  }
}

function extractErrorMessage(text: string): string {
  if (!text) return ''
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    if (typeof json.error === 'string') return json.error
    if (json.error?.message) return json.error.message
    if (json.message) return json.message
  } catch {
    /* ignore */
  }
  return text.slice(0, 300)
}

// ------------------------- Tool Calling（SSH Agent MVP） -------------------------

export interface GatewayToolCall {
  id: string
  name: string
  /** 原始 JSON 字符串参数 */
  arguments: string
}

export interface GatewayToolResult {
  content: string
  toolCalls: GatewayToolCall[]
  finishReason?: string
  usage?: unknown
}

/** 非流式工具调用请求，兼容 OpenAI 兼容接口与 Ollama */
export async function chatCompletionTools(
  provider: AiProvider,
  apiKey: string,
  messages: Record<string, unknown>[],
  tools: Record<string, unknown>[],
  opts: ChatOptions = {}
): Promise<GatewayToolResult> {
  const { url, kind } = resolveEndpoint(provider)
  messages = outboundMessages(messages, opts.redaction)
  tools = outboundTools(tools, opts.redaction)
  const ctrl = new AbortController()
  const timeoutMs = opts.timeoutMs ?? Math.max(provider.timeoutMs || 0, 120000)
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const onOuterAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onOuterAbort)
  const temperature = opts.temperature ?? provider.temperature ?? 0.2
  const maxTokens = opts.maxTokens ?? provider.maxTokens ?? 4096
  const body =
    kind === 'ollama'
      ? { model: provider.model, messages, stream: false, tools, options: { temperature, num_predict: maxTokens } }
      : { model: provider.model, messages, temperature, max_tokens: maxTokens, stream: false, tools }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(provider, apiKey),
      body: JSON.stringify(body),
      signal: ctrl.signal
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`AI 服务返回 ${res.status}：${extractErrorMessage(text)}`)
    let json: Record<string, unknown>
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error('AI 服务返回了无法解析的响应')
    }
    if (kind === 'ollama') {
      const msg = (json.message as { content?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] } | undefined) ?? {}
      const toolCalls: GatewayToolCall[] = (msg.tool_calls ?? []).map((tc, i) => {
        const a = tc.function?.arguments
        return {
          id: `ollama_${Date.now()}_${i}`,
          name: tc.function?.name ?? '',
          arguments: typeof a === 'string' ? a : JSON.stringify(a ?? {})
        }
      })
      return { content: msg.content ?? '', toolCalls, finishReason: json.done_reason as string | undefined, usage: { prompt_eval_count: json.prompt_eval_count, eval_count: json.eval_count } }
    }
    const choices = json.choices as { message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] }; finish_reason?: string }[] | undefined
    const msg = choices?.[0]?.message ?? {}
    const toolCalls: GatewayToolCall[] = (msg.tool_calls ?? []).map((tc, i) => {
      const a = tc.function?.arguments
      return {
        id: tc.id || `call_${Date.now()}_${i}`,
        name: tc.function?.name ?? '',
        arguments: typeof a === 'string' ? a : JSON.stringify(a ?? {})
      }
    })
    return { content: msg.content ?? '', toolCalls, finishReason: choices?.[0]?.finish_reason, usage: json.usage }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`AI 请求超时（${timeoutMs}ms）`)
    throw e
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onOuterAbort)
  }
}
