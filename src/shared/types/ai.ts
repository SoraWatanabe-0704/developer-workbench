// ----------------------------------- AI ------------------------------------

export type AiProviderType = 'openai' | 'ollama' | 'custom'

export interface AiProvider {
  id: string
  name: string
  type: AiProviderType
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
  timeoutMs: number
  /** 输入 Token 单价（美元 / 百万 Token），用于费用估算；0 表示未配置 */
  inputPricePer1M: number
  /** 输出 Token 单价（美元 / 百万 Token） */
  outputPricePer1M: number
  secretKeys: string[]
  createdAt: number
  updatedAt: number
}

export interface AiProviderInput {
  id?: string
  name: string
  type: AiProviderType
  baseUrl: string
  model: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  inputPricePer1M?: number
  outputPricePer1M?: number
  apiKey?: string
  removeApiKey?: boolean
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AiContextSection {
  title: string
  module?: string
  content: string
  /** 稳定标识：重复授权同一来源时按 key 替换，避免上下文重复堆积 */
  key?: string
  /** 来源标签页 id，用于检测快照是否已更新 */
  tabId?: string
  /** 授权时对应标签页快照的 revision；当前 revision 变化时提示「内容已更新」 */
  sourceRevision?: number
  /** 授权时间戳 */
  updatedAt?: number
}

export interface AiChatRequest {
  requestId?: string
  providerId?: string
  messages: AiMessage[]
  /** 用户显式授权提供的上下文（未授权的内容不会发送） */
  context?: AiContextSection[]
  systemPrompt?: string
  skill?: AiSkillName
  /** 模块上下文参数（由主进程读取真实 Schema/日志等，仅限用户已授权的范围） */
  skillParams?: Record<string, unknown>
}

export interface AiAgentToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  risk?: 'safe' | 'confirm' | 'danger'
  riskReason?: string
}

export interface AiAgentToolCallWire {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AiAgentRequestMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  name?: string
  tool_calls?: AiAgentToolCallWire[]
}

export type AiAgentTargetKind = 'ssh' | 'local'

export interface AiAgentStepRequest {
  providerId?: string
  /** 目标类型：ssh=SSH 运维 Agent，local=本地终端 Agent；缺省为 ssh 兼容旧调用 */
  targetKind?: AiAgentTargetKind
  connectionId?: string
  termId?: string
  targetLabel: string
  allowedLocalPaths: string[]
  /** 用户显式授权的上下文（仅本地终端 Agent 透传，避免越权） */
  context?: AiContextSection[]
  messages: AiAgentRequestMessage[]
  /** ssh：绑定单台 SSH 主机的受限运维 Agent；general：全局多模块 Agent（数据库 / Redis / ES / HTTP / SSH / MCP） */
  mode?: 'ssh' | 'general'
}

export interface AiAgentStepResult {
  ok: boolean
  content: string
  toolCalls?: AiAgentToolCall[]
  provider?: string
  model?: string
  durationMs?: number
  fallbackMode?: boolean
}

export interface AiAgentExecRequest {
  targetKind?: AiAgentTargetKind
  connectionId?: string
  termId?: string
  tool: string
  args: Record<string, unknown>
  allowedLocalPaths: string[]
  mode?: 'ssh' | 'general'
}

export interface AiAgentExecResult {
  ok: boolean
  result?: unknown
  error?: string
}

export type AiSkillName =
  | 'semantic-draft'
  | 'forward-diagnose'
  | 'diagram'
  | 'java-dto'
  | 'text2sql'
  | 'sql-explain'
  | 'sql-optimize'
  | 'sql-fix'
  | 'sql-convert'
  | 'shell-explain'
  | 'shell-generate'
  | 'shell-error'
  | 'log-analyze'
  | 'redis-generate'
  | 'redis-explain'
  | 'redis-script-generate'
  | 'redis-script-explain'
  | 'redis-script-fix'
  | 'es-script-generate'
  | 'es-script-fix'
  | 'es-dsl-generate'
  | 'es-dsl-explain'
  | 'es-dsl-fix'
  | 'api-generate'
  | 'api-explain-response'
  | 'api-generate-tests'
  | 'api-generate-types'

export interface AiStreamEvent {
  requestId: string
  type: 'delta' | 'done' | 'error'
  delta?: string
  error?: string
  durationMs?: number
}

export interface AiSkillResult {
  ok: boolean
  text: string
  /** 解析后的结构化结果（例如 text2sql 的 sql 与 explanation） */
  data?: Record<string, unknown>
  error?: string
  provider?: string
  model?: string
  durationMs?: number
}

// -------------------------- AI Usage / Conversations ------------------------

export interface AiUsageStats {
  monthTokens: number
  monthPromptTokens: number
  monthCompletionTokens: number
  monthCostUsd: number
  monthRequests: number
  totalTokens: number
  totalCostUsd: number
  budgetTokens: number
  byModel: { providerName: string; model: string; requests: number; promptTokens: number; completionTokens: number; costUsd: number }[]
  days: { date: string; tokens: number; costUsd: number }[]
}

export interface AiConversationMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  error?: string
  durationMs?: number
  provider?: string
  ts: number
  toolCalls?: {
    id: string
    name: string
    args: Record<string, unknown>
    status: 'pending' | 'running' | 'done' | 'error' | 'rejected'
    result?: unknown
    error?: string
    risk?: 'safe' | 'confirm' | 'danger'
    riskReason?: string
  }[]
}

export interface AiConversation {
  id: string
  title: string
  messages: AiConversationMessage[]
  context: AiContextSection[]
  createdAt: number
  updatedAt: number
}

export interface AiConversationInput {
  id?: string
  title?: string
  messages: AiConversationMessage[]
  context?: AiContextSection[]
}

export interface PromptTemplate {
  id: string
  title: string
  content: string
  category: string
  builtin: boolean
  createdAt: number
  updatedAt: number
}

export interface PromptTemplateInput {
  id?: string
  title: string
  content: string
  category?: string
}

export interface CustomSkill {
  id: string
  name: string
  description: string
  systemPrompt: string
  inputHint: string
  createdAt: number
  updatedAt: number
}

export interface CustomSkillInput {
  id?: string
  name: string
  description: string
  systemPrompt: string
  inputHint?: string
}
