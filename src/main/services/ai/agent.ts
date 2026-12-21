import { randomUUID } from 'crypto'
import { existsSync, statSync } from 'fs'
import { basename, posix } from 'path'
import type { AiAgentExecRequest, AiAgentExecResult, AiAgentStepRequest, AiAgentStepResult, AiAgentToolCall } from '../../../shared/types'
import type { AppContext } from '../../appContext'
import { classifyShellCommand } from '../permissionManager'
import { chatCompletion, chatCompletionTools, type GatewayToolCall } from './gateway'

/** 受限 SSH 运维 Agent：白名单工具 + 每次写操作确认 + 最多 5 步 */
export const SSH_AGENT_MAX_STEPS = 5

const TOOL_NAMES = ['sftp_list', 'sftp_mkdir', 'sftp_upload', 'ssh_exec'] as const

const SSH_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'sftp_list',
      description: '列出绑定 SSH 主机上某个远程目录的内容（只读）。path 必须是绝对路径，例如 /opt/app。',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '远程绝对路径，以 / 开头' } },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_mkdir',
      description: '在绑定 SSH 主机上创建远程目录（写操作，执行前会请用户确认）。path 必须是绝对路径。',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '远程绝对路径，以 / 开头' } },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_upload',
      description: '把用户已授权的一个本地文件上传到绑定 SSH 主机的远程路径（写操作，执行前会请用户确认）。localPath 必须来自用户授权列表；remotePath 是远程完整绝对文件路径。',
      parameters: {
        type: 'object',
        properties: {
          localPath: { type: 'string', description: '本地文件绝对路径，必须来自用户授权列表' },
          remotePath: { type: 'string', description: '远程目标文件的绝对路径，例如 /opt/app/run.sh' }
        },
        required: ['localPath', 'remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'ssh_exec',
      description: '在绑定 SSH 主机上执行一条 Shell 命令并返回 stdout/stderr/退出码（每次执行前会请用户确认）。',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string', description: '要执行的 Shell 命令' } },
        required: ['command']
      }
    }
  }
]

function buildSystemPrompt(req: AiAgentStepRequest): string {
  const allowed = req.allowedLocalPaths.length ? req.allowedLocalPaths.map((p) => `- ${p}`).join('\n') : '（当前没有已授权的本地文件）'
  return [
    '你是 Developer Workbench 的受限 SSH 运维 Agent，只服务于当前绑定的这一台 SSH 主机。',
    `当前绑定主机：${req.targetLabel || '未知主机'}。`,
    '你只能通过提供的工具操作这台主机，不要假设能访问其他主机。',
    '用户已授权的本地文件（上传时 localPath 只能取以下路径之一，禁止编造或选择其他本地路径）：',
    allowed,
    '工作规则：',
    '1. 用户要求上传但列表为空时，提示用户点击 AI 面板的「授权本地文件」选择文件，不要臆造路径。',
    '2. 远程路径必须是绝对路径（以 / 开头）；如果用户只说“家目录/当前目录”而你不确定绝对路径，可先用 ssh_exec 执行 pwd 或 echo $HOME 确认。',
    '3. 所有写操作（建目录、上传、执行命令）都会由界面弹确认，用户确认前不要声称已经完成。',
    '4. 根据工具返回的真实 stdout/stderr/退出码回答；命令失败可以调整一次，不要重复相同的失败命令。',
    '5. 整个任务最多调用 5 次工具；完成后用简洁中文总结做了什么、结果如何。'
  ].join('\n')
}

function normalizeToolCall(raw: GatewayToolCall, index: number): AiAgentToolCall {
  if (!(TOOL_NAMES as readonly string[]).includes(raw.name)) {
    throw new Error(`模型请求了不在白名单内的工具：${raw.name}`)
  }
  let args: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw.arguments || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object')
    args = parsed as Record<string, unknown>
  } catch {
    throw new Error(`模型返回的工具参数不是合法 JSON：${raw.name}`)
  }
  const call: AiAgentToolCall = { id: raw.id || `call_${Date.now()}_${index}`, name: raw.name, arguments: args }
  if (raw.name === 'ssh_exec' && typeof args.command === 'string') {
    const r = classifyShellCommand(args.command)
    call.risk = r.risk
    call.riskReason = r.reasons[0]
  }
  return call
}

/** JSON 回退协议：用于不支持 tools 字段的 OpenAI 兼容模型 */
function parseJsonFallback(text: string): { content: string; toolCalls: GatewayToolCall[] } {
  const fence = text.match(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/i)
  const candidate = fence ? fence[1].trim() : text.trim()
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const o = JSON.parse(s)
      return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  let obj = tryParse(candidate)
  if (!obj) {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) obj = tryParse(text.slice(start, end + 1))
  }
  if (obj && typeof obj.tool === 'string' && (TOOL_NAMES as readonly string[]).includes(obj.tool)) {
    const args = obj.args && typeof obj.args === 'object' ? obj.args : {}
    return {
      content: typeof obj.say === 'string' ? obj.say : '',
      toolCalls: [{ id: `json_${Date.now()}`, name: obj.tool, arguments: JSON.stringify(args) }]
    }
  }
  return { content: text, toolCalls: [] }
}

export async function runAgentStep(ctx: AppContext, req: AiAgentStepRequest): Promise<AiAgentStepResult> {
  const start = performance.now()
  const resolved = ctx.ai.resolveProvider(req.providerId)
  if (!resolved.provider) throw new Error('AI 模型配置不存在')
  const { provider, apiKey } = resolved.provider
  const systemPrompt = buildSystemPrompt(req)
  const messages: Record<string, unknown>[] = [{ role: 'system', content: systemPrompt }, ...(req.messages as unknown as Record<string, unknown>[])]
  const opts = { temperature: provider.temperature, maxTokens: provider.maxTokens, timeoutMs: Math.max(provider.timeoutMs || 0, 120000) }

  try {
    const res = await chatCompletionTools(provider, apiKey, messages, SSH_AGENT_TOOLS, opts)
    const toolCalls = res.toolCalls.map((tc, i) => normalizeToolCall(tc, i))
    return {
      ok: true,
      content: res.content || '',
      toolCalls: toolCalls.length ? toolCalls : undefined,
      provider: provider.name,
      model: provider.model,
      durationMs: Math.round(performance.now() - start)
    }
  } catch (e) {
    const msg = (e as Error).message || String(e)
    // 模型/网关不支持 tools 参数时回退到 JSON 指令协议
    const fallbackable = !/返回 (401|403|429)/.test(msg) && /返回 4\d\d|tool|tools|函数调用|function/i.test(msg)
    if (!fallbackable) throw e
    const fallbackSystem = [
      systemPrompt,
      '',
      '当前模型不支持原生工具调用，请严格用 JSON 回复（只输出一个 ```json 代码块）：',
      '需要调用工具时：```json\n{"say":"给用户看的简短说明","tool":"sftp_list|sftp_mkdir|sftp_upload|ssh_exec","args":{...}}\n```',
      '任务完成或不需要工具时：```json\n{"say":"最终回答"}\n```',
      '可用工具及参数：',
      '- sftp_list: {"path":"/绝对路径"}',
      '- sftp_mkdir: {"path":"/绝对路径"}',
      '- sftp_upload: {"localPath":"授权列表中的路径","remotePath":"/绝对路径/文件名"}',
      '- ssh_exec: {"command":"Shell 命令"}'
    ].join('\n')
    const fbHistory = req.messages.map((m) => {
      if (m.role === 'tool') return { role: 'user', content: `工具返回（${m.name ?? 'tool'}）：\n${m.content}` }
      if (m.role === 'assistant' && m.tool_calls?.length) {
        const calls = m.tool_calls.map((c) => `${c.function.name}(${c.function.arguments})`).join('; ')
        return { role: 'assistant', content: `${m.content || ''}\n（上一轮已请求调用工具：${calls}）`.trim() }
      }
      return { role: m.role, content: m.content }
    })
    const fbMessages = [{ role: 'system', content: fallbackSystem }, ...fbHistory]
    const res = await chatCompletion(provider, apiKey, fbMessages as never, opts)
    const parsed = parseJsonFallback(res.content || '')
    const toolCalls = parsed.toolCalls.map((tc, i) => normalizeToolCall(tc, i))
    return {
      ok: true,
      content: parsed.content || '',
      toolCalls: toolCalls.length ? toolCalls : undefined,
      provider: provider.name,
      model: provider.model,
      durationMs: Math.round(performance.now() - start),
      fallbackMode: true
    }
  }
}

function requireRemoteAbsPath(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`缺少参数：${label}`)
  const raw = v.trim()
  if (!raw.startsWith('/')) throw new Error(`${label} 必须是绝对路径（以 / 开头）`)
  if (raw.split('/').includes('..')) throw new Error(`${label} 不允许包含 ..`)
  return posix.normalize(raw)
}

export async function execAgentTool(ctx: AppContext, req: AiAgentExecRequest): Promise<AiAgentExecResult> {
  try {
    const cws = ctx.conns.getWithSecrets(req.connectionId)
    if (!cws) return { ok: false, error: '绑定的 SSH 连接不存在' }
    if (!ctx.ssh.isConnected(req.connectionId)) return { ok: false, error: 'SSH 连接尚未建立或已断开，请先在 SSH 终端重新连接' }
    const envName = ctx.envs.get(cws.connection.environmentId)?.name ?? null
    const a = req.args ?? {}

    if (req.tool === 'sftp_list') {
      const path = requireRemoteAbsPath(a.path, 'path')
      const listed = await ctx.sftp.list(cws.connection, cws.secrets, path)
      let entries = listed.entries
      const truncated = entries.length > 200
      if (truncated) entries = entries.slice(0, 200)
      return {
        ok: true,
        result: {
          path: listed.path,
          truncated,
          entries: entries.map((e) => ({ name: e.name, type: e.type, size: e.size }))
        }
      }
    }

    if (req.tool === 'sftp_mkdir') {
      const path = requireRemoteAbsPath(a.path, 'path')
      await ctx.sftp.mkdir(cws.connection, cws.secrets, path)
      ctx.opLog.log({
        module: 'sftp',
        connectionId: req.connectionId,
        connectionName: cws.connection.name,
        environment: envName,
        action: 'AI 创建远程目录',
        target: path,
        result: 'success',
        detail: 'SSH Agent 工具调用（用户已确认）',
        aiGenerated: true,
        userConfirmed: true
      })
      return { ok: true, result: { created: true, path } }
    }

    if (req.tool === 'sftp_upload') {
      const localPath = typeof a.localPath === 'string' ? a.localPath.trim() : ''
      if (!localPath) return { ok: false, error: '缺少参数：localPath' }
      if (!req.allowedLocalPaths.includes(localPath)) {
        return { ok: false, error: '该本地路径未被用户授权，请让用户在 AI 面板点击「授权本地文件」选择文件' }
      }
      if (!existsSync(localPath)) return { ok: false, error: `本地文件不存在：${localPath}` }
      let size = 0
      try {
        const st = statSync(localPath)
        if (!st.isFile()) return { ok: false, error: '授权路径不是文件，无法上传' }
        size = st.size
      } catch (e) {
        return { ok: false, error: `无法读取本地文件信息：${(e as Error).message}` }
      }
      let remotePath = requireRemoteAbsPath(a.remotePath, 'remotePath')
      if (remotePath.endsWith('/')) remotePath = posix.join(remotePath, basename(localPath))
      await ctx.sftp.upload(cws.connection, cws.secrets, localPath, remotePath, randomUUID())
      ctx.opLog.log({
        module: 'sftp',
        connectionId: req.connectionId,
        connectionName: cws.connection.name,
        environment: envName,
        action: 'AI 上传文件',
        target: `${localPath} → ${remotePath}`,
        result: 'success',
        detail: `大小 ${size} 字节（SSH Agent 工具调用，用户已确认）`,
        aiGenerated: true,
        userConfirmed: true
      })
      return { ok: true, result: { uploaded: true, localPath, remotePath, size } }
    }

    if (req.tool === 'ssh_exec') {
      const command = typeof a.command === 'string' ? a.command.trim() : ''
      if (!command) return { ok: false, error: '缺少参数：command' }
      if (command.length > 4000) return { ok: false, error: '命令过长（上限 4000 字符）' }
      const r = await ctx.ssh.exec(cws.connection, cws.secrets, command, 60000)
      ctx.opLog.log({
        module: 'ssh',
        connectionId: req.connectionId,
        connectionName: cws.connection.name,
        environment: envName,
        action: 'AI 执行 SSH 命令',
        target: command.slice(0, 200),
        result: r.code === 0 ? 'success' : 'failure',
        detail: r.stdout.slice(0, 400),
        aiGenerated: true,
        userConfirmed: true
      })
      const clip = (s: string, max = 8000): string => (s.length > max ? s.slice(0, max) + '\n…[输出过长已截断]' : s)
      return {
        ok: true,
        result: { command, stdout: clip(r.stdout), stderr: clip(r.stderr), code: r.code, durationMs: Math.round(r.durationMs), truncated: r.stdout.length > 8000 || r.stderr.length > 8000 }
      }
    }

    return { ok: false, error: `不在白名单内的工具：${req.tool}` }
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) }
  }
}
