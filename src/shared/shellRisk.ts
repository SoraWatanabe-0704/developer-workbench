export interface CommandRiskResult {
  risk: 'safe' | 'confirm' | 'danger'
  requiresConfirm: boolean
  doubleConfirm: boolean
  reasons: string[]
  /** 生产环境策略拒绝执行（如高危命令/命中高危自定义规则） */
  blocked?: boolean
}

export interface ShellClassifyOptions {
  /** 用户自定义危险命令规则（设置中维护） */
  rules?: { id: string; name: string; pattern: string; enabled: boolean }[]
  isProduction?: boolean
  /** 生产环境是否直接拒绝高危命令（默认 false） */
  denyHighRiskInProduction?: boolean
}

/** Shell 命令风险分级 */
export function classifyShellCommand(command: string, opts?: ShellClassifyOptions): CommandRiskResult {
  const cmd = command.trim()
  const reasons: string[] = []
  let risk: CommandRiskResult['risk'] = 'safe'

  const dangerPatterns: [RegExp, string][] = [
    [/\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(\/|\/\*|~|\$HOME)(\s|$)/, '递归强制删除根目录或家目录'],
    [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/i, '递归强制删除文件'],
    [/\b(mkfs|fdisk|parted|wipefs)\b/, '磁盘格式化/分区操作'],
    [/\bdd\s+.*\bof=\/dev\//, '直接写入块设备'],
    [/\b(shutdown|reboot|halt|poweroff)\b/, '关机/重启系统'],
    [/\binit\s+[06]\b/, '切换系统运行级别'],
    [/\b(systemctl|service)\s+(stop|restart|disable|mask)\b/, '停止/重启/禁用系统服务'],
    [/\b(kill\s+-9\s+-1|killall\s+-9|pkill\s+-9)\b/, '强制杀死大量进程'],
    [/\b(chmod|chown|chgrp)\s+-R\s+[^\s]+\s+(\/|\/etc|\/usr|\/var|\/bin|\/boot)(\s|$)/, '递归修改系统目录权限/属主'],
    [/\biptables\s+(-F|--flush)\b|\b(ufw|firewalld)\b.*\b(disable|stop)\b/, '修改/清空防火墙规则'],
    [/\b(userdel|useradd|usermod|passwd|visudo|groupdel)\b/, '修改系统用户/权限'],
    [/\bcrontab\s+-r\b/, '删除全部定时任务'],
    [/\btruncate\s+-s\b/, '截断文件'],
    [/\b(curl|wget)\b[^|]*\|\s*(ba)?sh\b/, '从网络下载脚本并直接执行'],
    [/>\s*\/etc\//, '覆盖写入 /etc 下的系统配置'],
    [/>\s*\/dev\/sd[a-z]/, '写入磁盘设备'],
    [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'Fork 炸弹'],
    [/\bmv\s+(\/\S*\s+\/dev\/null|\/\s)/, '移动系统目录'],
    [/\bchmod\s+(777|-R\s+777)\b/, '放开全部权限（777）'],
    [/\b(sudo|su)\s/, '以管理员身份执行命令'],
    [/\b(kill\s+-9|docker\s+system\s+prune)\b/, '强制终止进程或清理容器资源'],
    [/\b(rm|rmdir)\b/, '删除文件/目录'],
    [/\b(mv)\b/, '移动/重命名文件'],
    [/\b(nginx|mysql|redis-server|docker|sshd?|postgresql|supervisorctl|pm2)\b.*\b(restart|reload|stop|start|delete|rm)\b/, '重启/停止服务'],
    [/\b(chmod|chown)\b/, '修改文件权限/属主']
  ]

  for (const [re, reason] of dangerPatterns) {
    if (re.test(cmd)) {
      reasons.push(reason)
      risk = 'confirm'
    }
  }
  // 自定义危险规则（正则语法无效时忽略该规则）
  for (const rule of opts?.rules ?? []) {
    if (!rule.enabled || !rule.pattern) continue
    try {
      if (new RegExp(rule.pattern, 'i').test(cmd)) {
        reasons.push(`命中自定义危险规则：${rule.name}`)
        if (risk !== 'danger') risk = 'confirm'
        if (/danger|高危/i.test(rule.name)) risk = 'danger'
      }
    } catch {
      /* ignore invalid regex */
    }
  }
  // 明确危险级别
  if (
    /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(\/|\/\*|~|\$HOME)(\s|$)/.test(cmd) ||
    /\b(mkfs|fdisk|parted|wipefs)\b/.test(cmd) ||
    /\bdd\s+.*\bof=\/dev\//.test(cmd) ||
    /\b(shutdown|reboot|halt|poweroff)\b/.test(cmd) ||
    /\bcrontab\s+-r\b/.test(cmd) ||
    /:\(\)\s*\{\s*:\|:&\s*\};:/.test(cmd) ||
    />\s*\/dev\/sd[a-z]/.test(cmd)
  ) {
    risk = 'danger'
  }

  const blocked = !!opts?.isProduction && !!opts?.denyHighRiskInProduction && risk === 'danger'
  if (blocked) reasons.push('当前为生产环境，已禁止执行高危命令')
  return {
    risk,
    requiresConfirm: risk !== 'safe',
    doubleConfirm: risk === 'danger',
    reasons,
    ...(blocked ? { blocked: true } : {})
  }
}
