import { randomUUID } from 'crypto'
import type {
  AiConversation,
  AiConversationInput,
  AiConversationMessage,
  AiContextSection,
  AiUsageStats,
  CustomSkill,
  CustomSkillInput,
  McpServerConfig,
  McpServerInput,
  PromptTemplate,
  PromptTemplateInput
} from '../../../shared/types'
import type { LocalDatabase } from '../../infrastructure/database'

// ------------------------------- AI Usage -----------------------------------

export interface UsageRecordInput {
  providerId?: string | null
  providerName?: string
  model?: string
  kind?: string
  promptTokens: number
  completionTokens: number
  inputPricePer1M?: number
  outputPricePer1M?: number
}

/** 把不同 Provider 返回的 usage 结构统一成 prompt/completion 数量 */
export function normalizeUsage(usage: unknown): { promptTokens: number; completionTokens: number } {
  if (!usage || typeof usage !== 'object') return { promptTokens: 0, completionTokens: 0 }
  const u = usage as Record<string, unknown>
  const prompt = Number(u.prompt_tokens ?? u.input_tokens ?? u.prompt_eval_count ?? u.promptTokens ?? 0) || 0
  const completion = Number(u.completion_tokens ?? u.output_tokens ?? u.eval_count ?? u.completionTokens ?? 0) || 0
  return { promptTokens: Math.max(0, Math.round(prompt)), completionTokens: Math.max(0, Math.round(completion)) }
}

export class AiUsageService {
  constructor(private db: LocalDatabase) {}

  record(input: UsageRecordInput): void {
    const promptTokens = Math.max(0, Math.round(input.promptTokens || 0))
    const completionTokens = Math.max(0, Math.round(input.completionTokens || 0))
    if (promptTokens === 0 && completionTokens === 0) return
    const inPrice = Number(input.inputPricePer1M ?? 0) || 0
    const outPrice = Number(input.outputPricePer1M ?? 0) || 0
    const costUsd = (promptTokens / 1_000_000) * inPrice + (completionTokens / 1_000_000) * outPrice
    this.db.run(
      'INSERT INTO ai_usage (id, ts, provider_id, provider_name, model, kind, prompt_tokens, completion_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      randomUUID(),
      Date.now(),
      input.providerId ?? null,
      input.providerName ?? '',
      input.model ?? '',
      input.kind ?? 'chat',
      promptTokens,
      completionTokens,
      costUsd
    )
  }

  monthStart(): number {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime()
  }

  monthTokens(): number {
    const row = this.db.get<{ t: number | null }>('SELECT SUM(prompt_tokens + completion_tokens) AS t FROM ai_usage WHERE ts >= ?', this.monthStart())
    return Number(row?.t ?? 0)
  }

  stats(budgetTokens: number): AiUsageStats {
    const monthStart = this.monthStart()
    const total = this.db.get<{ p: number | null; c: number | null; cost: number | null; n: number }>(
      'SELECT SUM(prompt_tokens) AS p, SUM(completion_tokens) AS c, SUM(cost_usd) AS cost, COUNT(*) AS n FROM ai_usage WHERE ts >= ?',
      monthStart
    )
    const all = this.db.get<{ t: number | null; cost: number | null }>('SELECT SUM(prompt_tokens + completion_tokens) AS t, SUM(cost_usd) AS cost FROM ai_usage')
    const byModelRows = this.db.all<Record<string, unknown>>(
      `SELECT provider_name, model, COUNT(*) AS n, SUM(prompt_tokens) AS p, SUM(completion_tokens) AS c, SUM(cost_usd) AS cost
       FROM ai_usage WHERE ts >= ? GROUP BY provider_name, model ORDER BY (SUM(prompt_tokens) + SUM(completion_tokens)) DESC LIMIT 20`,
      monthStart
    )
    const dayRows = this.db.all<Record<string, unknown>>(
      `SELECT strftime('%Y-%m-%d', ts / 1000, 'unixepoch', 'localtime') AS d, SUM(prompt_tokens + completion_tokens) AS t, SUM(cost_usd) AS cost
       FROM ai_usage WHERE ts >= ? GROUP BY d ORDER BY d ASC`,
      Date.now() - 30 * 24 * 3600 * 1000
    )
    const promptTokens = Number(total?.p ?? 0)
    const completionTokens = Number(total?.c ?? 0)
    return {
      monthPromptTokens: promptTokens,
      monthCompletionTokens: completionTokens,
      monthTokens: promptTokens + completionTokens,
      monthCostUsd: Number(total?.cost ?? 0),
      monthRequests: Number(total?.n ?? 0),
      totalTokens: Number(all?.t ?? 0),
      totalCostUsd: Number(all?.cost ?? 0),
      budgetTokens: Math.max(0, Number(budgetTokens) || 0),
      byModel: byModelRows.map((r) => ({
        providerName: String(r.provider_name ?? ''),
        model: String(r.model ?? ''),
        requests: Number(r.n ?? 0),
        promptTokens: Number(r.p ?? 0),
        completionTokens: Number(r.c ?? 0),
        costUsd: Number(r.cost ?? 0)
      })),
      days: dayRows.map((r) => ({ date: String(r.d), tokens: Number(r.t ?? 0), costUsd: Number(r.cost ?? 0) }))
    }
  }

  clear(): void {
    this.db.run('DELETE FROM ai_usage')
  }
}

// ----------------------------- AI Conversations -----------------------------

export class ConversationStore {
  constructor(private db: LocalDatabase) {}

  list(): AiConversation[] {
    const rows = this.db.all<Record<string, unknown>>('SELECT * FROM ai_conversations ORDER BY updated_at DESC LIMIT 100')
    return rows.map((r) => this.rowToConversation(r))
  }

  get(id: string): AiConversation | null {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM ai_conversations WHERE id = ?', id)
    return r ? this.rowToConversation(r) : null
  }

  private rowToConversation(r: Record<string, unknown>): AiConversation {
    let messages: AiConversationMessage[] = []
    let context: AiContextSection[] = []
    try {
      messages = JSON.parse(String(r.messages ?? '[]')) as AiConversationMessage[]
    } catch {
      messages = []
    }
    try {
      context = JSON.parse(String(r.context ?? '[]')) as AiContextSection[]
    } catch {
      context = []
    }
    return {
      id: String(r.id),
      title: String(r.title ?? ''),
      messages,
      context,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  save(input: AiConversationInput): AiConversation {
    const now = Date.now()
    const cleanMessages = (input.messages ?? []).filter((m) => m.content?.trim() || m.error || (m.toolCalls?.length ?? 0) > 0)
    const firstUser = cleanMessages.find((m) => m.role === 'user')?.content ?? ''
    const title = (input.title?.trim() || firstUser.replace(/\s+/g, ' ').slice(0, 40) || '新对话').slice(0, 80)
    if (input.id) {
      const existing = this.db.get<Record<string, unknown>>('SELECT * FROM ai_conversations WHERE id = ?', input.id)
      if (existing) {
        this.db.run('UPDATE ai_conversations SET title = ?, messages = ?, context = ?, updated_at = ? WHERE id = ?', title, JSON.stringify(cleanMessages), JSON.stringify(input.context ?? []), now, input.id)
        return this.get(input.id)!
      }
    }
    const id = input.id || randomUUID()
    this.db.run(
      'INSERT INTO ai_conversations (id, title, messages, context, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      title,
      JSON.stringify(cleanMessages),
      JSON.stringify(input.context ?? []),
      now,
      now
    )
    return this.get(id)!
  }

  remove(id: string): void {
    this.db.run('DELETE FROM ai_conversations WHERE id = ?', id)
  }
}

// ----------------------------- Prompt Templates -----------------------------

const BUILTIN_TEMPLATES: { title: string; content: string; category: string }[] = [
  { title: '解释报错信息', content: '请解释下面的报错信息：\n\n1. 错误的根本原因；\n2. 可能触发该错误的场景；\n3. 修复步骤与验证方式；\n4. 如何避免再次发生。\n\n报错内容：', category: '排错' },
  { title: '代码审查', content: '请对以下代码做一次严格的 Code Review，从正确性、边界条件、安全性、性能、可读性与可维护性逐项给出问题与修改建议：\n\n', category: '开发' },
  { title: '生成单元测试', content: '请为以下代码生成单元测试，覆盖正常路径、边界条件与异常分支，并说明需要的 mock：\n\n', category: '测试' },
  { title: '解释配置 / 脚本', content: '请逐行解释以下配置或脚本的作用、关键参数含义以及潜在风险：\n\n', category: '运维' },
  { title: '性能瓶颈分析', content: '请分析以下代码 / SQL / 日志的性能瓶颈，给出定位思路和可验证的优化方案：\n\n', category: '性能' },
  { title: '接口文档', content: '请根据以下请求和响应信息，生成一份接口文档（路径、方法、参数、响应字段、错误码、示例）：\n\n', category: '文档' }
]

export class PromptTemplateStore {
  constructor(private db: LocalDatabase) {
    this.seedBuiltins()
  }

  private seedBuiltins(): void {
    const count = this.db.get<{ c: number }>('SELECT COUNT(*) AS c FROM prompt_templates WHERE builtin = 1')?.c ?? 0
    if (count > 0) return
    const now = Date.now()
    for (const t of BUILTIN_TEMPLATES) {
      this.db.run(
        'INSERT INTO prompt_templates (id, title, content, category, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
        randomUUID(),
        t.title,
        t.content,
        t.category,
        now,
        now
      )
    }
  }

  private rowToTemplate(r: Record<string, unknown>): PromptTemplate {
    return {
      id: String(r.id),
      title: String(r.title),
      content: String(r.content),
      category: String(r.category ?? ''),
      builtin: !!r.builtin,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  list(): PromptTemplate[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM prompt_templates ORDER BY builtin DESC, updated_at DESC').map((r) => this.rowToTemplate(r))
  }

  save(input: PromptTemplateInput): PromptTemplate {
    const title = input.title.trim()
    const content = input.content.trim()
    if (!title) throw new Error('模板名称不能为空')
    if (!content) throw new Error('模板内容不能为空')
    const now = Date.now()
    if (input.id) {
      const cur = this.db.get<Record<string, unknown>>('SELECT * FROM prompt_templates WHERE id = ?', input.id)
      if (cur) {
        this.db.run('UPDATE prompt_templates SET title = ?, content = ?, category = ?, updated_at = ? WHERE id = ?', title, content, input.category ?? String(cur.category ?? ''), now, input.id)
        return this.rowToTemplate({ ...cur, title, content, category: input.category ?? cur.category, updated_at: now })
      }
    }
    const id = randomUUID()
    this.db.run(
      'INSERT INTO prompt_templates (id, title, content, category, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      id,
      title,
      content,
      input.category ?? '',
      now,
      now
    )
    return { id, title, content, category: input.category ?? '', builtin: false, createdAt: now, updatedAt: now }
  }

  remove(id: string): void {
    this.db.run('DELETE FROM prompt_templates WHERE id = ?', id)
  }
}

// ------------------------------- Custom Skills ------------------------------

export class CustomSkillStore {
  constructor(private db: LocalDatabase) {}

  private rowToSkill(r: Record<string, unknown>): CustomSkill {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      systemPrompt: String(r.system_prompt),
      inputHint: String(r.input_hint ?? ''),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  list(): CustomSkill[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM custom_skills ORDER BY updated_at DESC').map((r) => this.rowToSkill(r))
  }

  save(input: CustomSkillInput): CustomSkill {
    const name = input.name.trim()
    const systemPrompt = input.systemPrompt.trim()
    if (!name) throw new Error('技能名称不能为空')
    if (!systemPrompt) throw new Error('系统提示词不能为空')
    const now = Date.now()
    if (input.id) {
      const cur = this.db.get<Record<string, unknown>>('SELECT * FROM custom_skills WHERE id = ?', input.id)
      if (cur) {
        this.db.run('UPDATE custom_skills SET name = ?, description = ?, system_prompt = ?, input_hint = ?, updated_at = ? WHERE id = ?', name, input.description ?? '', systemPrompt, input.inputHint ?? '', now, input.id)
        return this.rowToSkill({ ...cur, name, description: input.description ?? '', system_prompt: systemPrompt, input_hint: input.inputHint ?? '', updated_at: now })
      }
    }
    const id = randomUUID()
    this.db.run(
      'INSERT INTO custom_skills (id, name, description, system_prompt, input_hint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      name,
      input.description ?? '',
      systemPrompt,
      input.inputHint ?? '',
      now,
      now
    )
    return { id, name, description: input.description ?? '', systemPrompt, inputHint: input.inputHint ?? '', createdAt: now, updatedAt: now }
  }

  remove(id: string): void {
    this.db.run('DELETE FROM custom_skills WHERE id = ?', id)
  }
}

// ------------------------------- MCP Servers --------------------------------

export class McpServerStore {
  constructor(private db: LocalDatabase) {}

  private rowToServer(r: Record<string, unknown>): McpServerConfig {
    const parse = <T>(s: unknown, fallback: T): T => {
      try {
        return JSON.parse(String(s ?? '')) as T
      } catch {
        return fallback
      }
    }
    return {
      id: String(r.id),
      name: String(r.name),
      transport: (String(r.transport) === 'http' ? 'http' : 'stdio') as McpServerConfig['transport'],
      command: String(r.command ?? ''),
      args: parse<string[]>(r.args, []),
      env: parse<Record<string, string>>(r.env, {}),
      url: String(r.url ?? ''),
      headers: parse<Record<string, string>>(r.headers, {}),
      enabled: !!r.enabled,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at)
    }
  }

  list(): McpServerConfig[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM mcp_servers ORDER BY created_at ASC').map((r) => this.rowToServer(r))
  }

  get(id: string): McpServerConfig | undefined {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM mcp_servers WHERE id = ?', id)
    return r ? this.rowToServer(r) : undefined
  }

  save(input: McpServerInput): McpServerConfig {
    const name = input.name.trim()
    if (!name) throw new Error('MCP 服务器名称不能为空')
    if (input.transport === 'stdio' && !input.command?.trim()) throw new Error('stdio 方式需要填写启动命令')
    if (input.transport === 'http' && !input.url?.trim()) throw new Error('HTTP 方式需要填写 URL')
    const now = Date.now()
    const args = JSON.stringify(input.args ?? [])
    const env = JSON.stringify(input.env ?? {})
    const headers = JSON.stringify(input.headers ?? {})
    const enabled = input.enabled === false ? 0 : 1
    if (input.id) {
      const cur = this.db.get<Record<string, unknown>>('SELECT * FROM mcp_servers WHERE id = ?', input.id)
      if (cur) {
        this.db.run(
          'UPDATE mcp_servers SET name = ?, transport = ?, command = ?, args = ?, env = ?, url = ?, headers = ?, enabled = ?, updated_at = ? WHERE id = ?',
          name,
          input.transport,
          input.command?.trim() ?? '',
          args,
          env,
          input.url?.trim() ?? '',
          headers,
          enabled,
          now,
          input.id
        )
        return this.get(input.id)!
      }
    }
    const id = randomUUID()
    this.db.run(
      'INSERT INTO mcp_servers (id, name, transport, command, args, env, url, headers, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      name,
      input.transport,
      input.command?.trim() ?? '',
      args,
      env,
      input.url?.trim() ?? '',
      headers,
      enabled,
      now,
      now
    )
    return this.get(id)!
  }

  remove(id: string): void {
    this.db.run('DELETE FROM mcp_servers WHERE id = ?', id)
  }
}
