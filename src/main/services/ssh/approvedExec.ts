import type { AppContext } from '../../appContext'
import { classifyShellCommand } from '../permissionManager'

export type ApproveCommand = (target: string, command: string, reasons: string[]) => Promise<boolean>

// The IPC flag captures UI intent. Only an independent main-process approval grants execution.
export async function approvedSshExec(ctx: AppContext, connectionId: string, command: string, confirmed: boolean,
  aiGenerated: boolean, approve: ApproveCommand) {
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') || command.length > 4000) {
    throw new Error('SSH 命令为空、含无效字符或超过 4000 字符')
  }
  const { connection, secrets } = ctx.requireSsh(connectionId)
  const env = ctx.envs.get(connection.environmentId)
  const assess = () => {
    const settings = ctx.settings.get()
    return classifyShellCommand(command, {
      rules: settings.shellDangerRules,
      isProduction: !!ctx.envs.get(connection.environmentId)?.isProduction,
      denyHighRiskInProduction: settings.shellDenyHighRiskInProduction
    })
  }
  const risk = assess()
  let approved = false
  const audit = (result: 'success' | 'failure' | 'cancelled', detail: string): void => {
    ctx.opLog.log({
      module: 'ssh', connectionId, connectionName: connection.name, environment: env?.name ?? null,
      action: aiGenerated ? 'AI 执行 SSH 命令' : '执行 SSH 命令',
      target: risk.risk, result, detail, aiGenerated, userConfirmed: approved
    })
  }
  if (risk.blocked || ((risk.requiresConfirm || aiGenerated) && confirmed !== true)) {
    audit('cancelled', risk.blocked ? '生产环境已禁止高风险命令' : '未确认')
    throw new Error(risk.blocked ? '生产环境已禁止高风险命令' : '此命令需要确认')
  }
  // All non-interactive executions require a trusted prompt, even if classification missed a risk.
  const target = [env?.name, connection.name, connection.config.host].filter(Boolean).join(' · ')
  if (!await approve(target, command, risk.reasons)) {
    audit('cancelled', '已取消')
    throw new Error('已取消 SSH 命令')
  }
  const current = ctx.requireSsh(connectionId).connection
  if (current.updatedAt !== connection.updatedAt || current.environmentId !== connection.environmentId || assess().blocked) {
    audit('cancelled', '连接或执行策略已变更')
    throw new Error('连接或执行策略已变更，请重新确认')
  }
  approved = true
  let response
  try {
    response = await ctx.ssh.exec(connection, secrets, command, 60000)
  } catch (error) {
    audit('failure', 'SSH 执行失败')
    throw error
  }
  audit(response.code === 0 ? 'success' : 'failure', '退出码 ' + String(response.code) + ' · ' + Math.round(response.durationMs) + ' ms')
  return response
}
