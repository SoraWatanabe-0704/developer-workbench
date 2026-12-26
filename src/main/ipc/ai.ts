import { randomUUID } from 'crypto'
import type { AiAgentExecRequest, AiAgentStepRequest, AiChatRequest } from '../../shared/types'
import type { AppContext } from '../appContext'
import { approvedSshExec } from '../services/ssh/approvedExec'
import { chatCompletionStream } from '../services/ai/gateway'
import { runAgentStep, execAgentTool } from '../services/ai/agent'
import type { Register, ApprovalFor } from './registration'

export function registerAi(ctx: AppContext, h: Register, approvalFor: ApprovalFor): void {
  // ----------------------------------- AI ----------------------------------

  h('ai:listProviders', () => ctx.providers.list())
  h('ai:createProvider', (_e, input: Parameters<AppContext['providers']['create']>[0]) => ctx.providers.create(input))
  h('ai:updateProvider', (_e, input: Parameters<AppContext['providers']['update']>[0]) => ctx.providers.update(input))
  h('ai:removeProvider', (_e, id: string) => {
    ctx.providers.remove(id)
    return true
  })
  h('ai:testProvider', async (_e, input: Parameters<AppContext['providers']['create']>[0] & { id?: string }) => {
    const { testProvider } = await import('../services/ai/gateway')
    let apiKey = input.apiKey ?? ''
    if (!apiKey && input.id) apiKey = ctx.providers.getWithKey(input.id)?.apiKey ?? ''
    return testProvider({ id: input.id || 'test', name: input.name, type: input.type, baseUrl: input.baseUrl, model: input.model, temperature: input.temperature ?? 0.2, maxTokens: input.maxTokens ?? 4096, timeoutMs: input.timeoutMs ?? 30000, inputPricePer1M: 0, outputPricePer1M: 0, secretKeys: [], createdAt: 0, updatedAt: 0 }, apiKey)
  })
  h('ai:chat', async (event, req: AiChatRequest) => {
    const requestId = req.requestId || randomUUID()
    const sender = event.sender
    void (async () => {
      try {
        const { provider: resolved, messages } = ctx.ai.buildMessages(req)
        const provider = resolved.provider
        const apiKey = resolved.apiKey
        ctx.ai.assertBudget()
        const start = performance.now()
        const streamRes = await chatCompletionStream(
          provider,
          apiKey,
          messages,
          { redaction: ctx.settings.get().aiRedaction, temperature: provider.temperature, maxTokens: provider.maxTokens, timeoutMs: Math.max(provider.timeoutMs, 120000) },
          (delta) => {
            if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'delta', delta })
          }
        )
        ctx.ai.recordUsage(provider, 'chat', streamRes.usage)
        if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'done', durationMs: Math.round(performance.now() - start) })
      } catch (e) {
        if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'error', error: (e as Error).message || String(e) })
      }
    })()
    return { requestId }
  })
  h('ai:skill', async (_e, req: AiChatRequest) => {
    if (req.skill === 'forward-diagnose') {
      const rule = ctx.portForward.list().find(item => item.id === req.skillParams?.ruleId)
      if (!rule) throw new Error('Unknown forwarding rule')
      return ctx.ai.runSkill({ skill: req.skill, providerId: req.providerId, messages: [], skillParams: { rule } })
    }
    return ctx.ai.runSkill(req)
  })
  h('ai:agentStep', async (_e, req: AiAgentStepRequest) => runAgentStep(ctx, req))
  h('ai:agentExec', async (event, req: AiAgentExecRequest) => execAgentTool(ctx, req, approvalFor(event)))
  h('ai:invokeTool', async (event, payload: { tool: string; args: Record<string, unknown>; confirmed?: boolean; environmentId?: string | null }) => {
    const env = ctx.envs.get(payload.environmentId ?? null)
    const isProduction = !!env?.isProduction
    const decision = ctx.permissions.checkAiTool(payload.tool, payload.args, { isProduction, confirmed: !!payload.confirmed })
    if (!decision.allowed) return { allowed: false, requiresConfirm: decision.requiresConfirm, reason: decision.reason }
    const a = payload.args
    let result: unknown = null
    switch (payload.tool) {
      case 'db.query':
        result = await ctx.dbService.queryReadOnly(String(a.connectionId), String(a.sql))
        break
      case 'db.executeSql':
        result = await ctx.dbService.execute({ connectionId: String(a.connectionId), sql: String(a.sql), confirmed: true, aiGenerated: true })
        break
      case 'shell.execute':
        result = await approvedSshExec(ctx, String(a.connectionId), String(a.command), payload.confirmed === true, true, approvalFor(event))
        break
      case 'redis.command':
        result = await ctx.redis.executeCommand(String(a.connectionId), String(a.command), true, true)
        break
      case 'es.request':
        result = await ctx.es.rawRequest(String(a.connectionId), String(a.method), String(a.path), a.body)
        break
      case 'http.send': {
        const res = await fetch(String(a.url), { method: String(a.method || 'GET'), headers: (a.headers as Record<string, string>) || undefined, body: a.body ? String(a.body) : undefined })
        result = { status: res.status, body: (await res.text()).slice(0, 20000) }
        break
      }
      case 'file.read': {
        if (a.connectionId) {
          const cws = ctx.requireSsh(String(a.connectionId))
          result = await ctx.sftp.readFileChunk(cws.connection, cws.secrets, String(a.path), Number(a.offset ?? 0), Number(a.length ?? 65536))
        } else {
          result = await ctx.sftp.readLocalText(String(a.path), 0, Number(a.length ?? 65536))
        }
        break
      }
      default:
        throw new Error(`未实现的工具：${payload.tool}`)
    }
    return { allowed: true, result }
  })
}
