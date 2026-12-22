// ============================================================================
// PermissionManager — 统一权限策略
//  - SQL 风险分级（见 sqlClassifier）
//  - Redis 命令风险分级
//  - Shell 命令风险分级（AI 生成命令 / 终端执行默认需确认）
//  - AI 工具调用权限注册表（PRD 8.5：每个工具定义权限等级、参数校验和风险等级）
// ============================================================================

export interface CommandRiskResult {
  risk: 'safe' | 'confirm' | 'danger'
  requiresConfirm: boolean
  doubleConfirm: boolean
  reasons: string[]
  /** 生产环境策略拒绝执行（如高危命令/命中高危自定义规则） */
  blocked?: boolean
}

/** 解析 Redis 命令行（支持单双引号） */
export function parseRedisCommandLine(line: string): string[] {
  const args: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && i + 1 < line.length) {
        cur += line[++i]
        continue
      }
      if (ch === quote) {
        quote = null
        continue
      }
      cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken || cur.length > 0) {
        args.push(cur)
        cur = ''
        hasToken = false
      }
      continue
    }
    cur += ch
    hasToken = true
  }
  if (hasToken || cur.length > 0) args.push(cur)
  return args
}

const REDIS_ALWAYS_DANGER = new Set([
  'FLUSHALL',
  'FLUSHDB',
  'SHUTDOWN',
  'DEBUG',
  'SWAPDB',
  'REPLICAOF',
  'SLAVEOF',
  'MIGRATE',
  'MONITOR',
  'EVAL',
  'EVALSHA',
  'FCALL',
  'RESTORE',
  'SAVE',
  'BGSAVE',
  'BGREWRITEAOF'
])

const REDIS_DATA_CHANGE = new Set([
  'DEL',
  'UNLINK',
  'RENAME',
  'RENAMENX',
  'EXPIRE',
  'PEXPIRE',
  'EXPIREAT',
  'PERSIST',
  'MOVE',
  'COPY',
  'GETDEL',
  'GETSET'
])

export function classifyRedisCommand(commandLine: string): CommandRiskResult {
  const args = parseRedisCommandLine(commandLine.trim())
  const cmd = (args[0] || '').toUpperCase()
  const sub = (args[1] || '').toUpperCase()
  const reasons: string[] = []
  let risk: CommandRiskResult['risk'] = 'safe'

  if (!cmd) {
    return { risk: 'safe', requiresConfirm: false, doubleConfirm: false, reasons: [] }
  }

  if (REDIS_ALWAYS_DANGER.has(cmd)) {
    risk = 'danger'
    reasons.push(`${cmd} 为高风险命令，可能清空数据或影响实例稳定性`)
  } else if (cmd === 'KEYS') {
    risk = 'confirm'
    reasons.push('KEYS 会阻塞 Redis（生产大实例禁止使用），建议改用 SCAN 分页扫描')
  } else if (cmd === 'CONFIG' && ['SET', 'REWRITE', 'RESETSTAT'].includes(sub)) {
    risk = 'danger'
    reasons.push(`CONFIG ${sub} 会修改实例运行配置`)
  } else if (cmd === 'SCRIPT' && ['FLUSH', 'KILL'].includes(sub)) {
    risk = 'danger'
    reasons.push(`SCRIPT ${sub} 会影响 Lua 脚本缓存或执行`)
  } else if (cmd === 'CLIENT' && ['KILL', 'PAUSE'].includes(sub)) {
    risk = 'danger'
    reasons.push(`CLIENT ${sub} 会中断客户端连接`)
  } else if (cmd === 'CLUSTER' && ['RESET', 'FAILOVER', 'FORGET', 'SETSLOT'].includes(sub)) {
    risk = 'danger'
    reasons.push(`CLUSTER ${sub} 会改变集群拓扑`)
  } else if (REDIS_DATA_CHANGE.has(cmd)) {
    risk = 'danger'
    reasons.push(`${cmd} 会删除或修改已有 Key`)
  } else if (cmd === 'SCAN' || cmd.startsWith('SCAN') || cmd === 'TYPE' || cmd === 'TTL' || cmd === 'PTTL' || cmd === 'GET' || cmd === 'MGET' || cmd === 'EXISTS' || cmd === 'INFO' || cmd === 'PING' || cmd === 'DBSIZE' || cmd === 'HGETALL' || cmd === 'HGET' || cmd === 'LRANGE' || cmd === 'SMEMBERS' || cmd === 'ZRANGE' || cmd === 'XRANGE' || cmd === 'STRLEN' || cmd === 'HLEN' || cmd === 'LLEN' || cmd === 'SCARD' || cmd === 'ZCARD' || cmd === 'XLEN') {
    risk = 'safe'
  } else {
    risk = 'safe'
  }

  // 写命令在未显式确认前由调用方决定是否需要确认（原生命令编辑器里仅危险命令二次确认）
  return {
    risk,
    requiresConfirm: risk !== 'safe',
    doubleConfirm: risk === 'danger',
    reasons
  }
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

// --------------------------- AI 工具权限层（8.5） ---------------------------

export type AiToolRisk = 'read' | 'write' | 'danger'

export interface AiToolDefinition {
  name: string
  label: string
  description: string
  risk: AiToolRisk
  /** 参数校验：返回错误信息或 null */
  validate: (args: Record<string, unknown>) => string | null
  /** 是否必须由用户显式确认后才允许执行 */
  requiresUserConfirm: (args: Record<string, unknown>, isProduction: boolean) => boolean
}

const requireString = (args: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) {
    if (typeof args[k] !== 'string' || !(args[k] as string).trim()) return `缺少必要参数：${k}`
  }
  return null
}

export const AI_TOOL_REGISTRY: Record<string, AiToolDefinition> = {
  'db.query': {
    name: 'db.query',
    label: '查询数据库',
    description: '仅执行只读 SELECT/SHOW/DESCRIBE 查询',
    risk: 'read',
    validate: (a) => requireString(a, ['connectionId', 'sql']),
    requiresUserConfirm: (_a, isProd) => isProd
  },
  'db.executeSql': {
    name: 'db.executeSql',
    label: '执行 SQL',
    description: '执行写操作 SQL（INSERT/UPDATE/DELETE/DDL）',
    risk: 'write',
    validate: (a) => requireString(a, ['connectionId', 'sql']),
    requiresUserConfirm: () => true
  },
  'file.read': {
    name: 'file.read',
    label: '读取文件',
    description: '读取本地或远程文件内容',
    risk: 'read',
    validate: (a) => requireString(a, ['path']),
    requiresUserConfirm: () => false
  },
  'shell.execute': {
    name: 'shell.execute',
    label: '执行 Shell 命令',
    description: '在本地或远程服务器执行命令',
    risk: 'write',
    validate: (a) => requireString(a, ['command']),
    requiresUserConfirm: () => true
  },
  'redis.command': {
    name: 'redis.command',
    label: '执行 Redis 命令',
    description: '在 Redis 实例上执行命令',
    risk: 'write',
    validate: (a) => requireString(a, ['connectionId', 'command']),
    requiresUserConfirm: (a) => {
      const c = classifyRedisCommand(String(a.command || ''))
      return c.requiresConfirm
    }
  },
  'es.request': {
    name: 'es.request',
    label: '执行 Elasticsearch 请求',
    description: '向 Elasticsearch 发送 REST 请求',
    risk: 'write',
    validate: (a) => requireString(a, ['connectionId', 'method', 'path']),
    requiresUserConfirm: (a, isProd) => {
      const m = String(a.method || 'GET').toUpperCase()
      return m !== 'GET' || isProd
    }
  },
  'http.send': {
    name: 'http.send',
    label: '发送 HTTP 请求',
    description: '向外部接口发送 HTTP 请求',
    risk: 'write',
    validate: (a) => requireString(a, ['url']),
    requiresUserConfirm: (a) => {
      const m = String(a.method || 'GET').toUpperCase()
      return !['GET', 'HEAD', 'OPTIONS'].includes(m)
    }
  }
}

export interface PermissionDecision {
  allowed: boolean
  requiresConfirm: boolean
  reason?: string
}

export class PermissionManager {
  /**
   * AI 工具调用统一入口检查。
   * @param confirmed 用户是否已经显式确认
   */
  checkAiTool(toolName: string, args: Record<string, unknown>, opts: { isProduction: boolean; confirmed: boolean }): PermissionDecision {
    const def = AI_TOOL_REGISTRY[toolName]
    if (!def) return { allowed: false, requiresConfirm: false, reason: `未注册的 AI 工具：${toolName}` }
    const err = def.validate(args)
    if (err) return { allowed: false, requiresConfirm: false, reason: err }
    const need = def.requiresUserConfirm(args, opts.isProduction)
    if (need && !opts.confirmed) {
      return { allowed: false, requiresConfirm: true, reason: `工具「${def.label}」需要用户确认后才能执行` }
    }
    return { allowed: true, requiresConfirm: need }
  }
}