import { type Connection, type Environment } from './connections'
import { type SqlExecutionMode } from './database'
import { type KeyValueItem, type ApiCollection, type ApiItem, type ApiVarEnvironment } from './api'
import { type AiProvider } from './ai'

// --------------------------------- Settings --------------------------------

export interface LayoutState {
  sidebarWidth: number
  sidebarCollapsed: boolean
  aiPanelWidth: number
  aiPanelOpen: boolean
  bottomPanelHeight: number
  bottomPanelOpen: boolean
  bottomPanelTab: 'terminal' | 'output' | 'logs'
}

export interface RedactionRule {
  id: string
  name: string
  /** JS 正则源码（不带首尾 / 与 flags；匹配时使用全局匹配） */
  pattern: string
  replacement: string
  enabled: boolean
}

export interface RedactionSettings {
  enabled: boolean
  rules: RedactionRule[]
}

export const DEFAULT_REDACTION_RULES: RedactionRule[] = [
  { id: 'phone', name: '手机号', pattern: '(?<!\\d)1[3-9]\\d{9}(?!\\d)', replacement: '[手机号]', enabled: true },
  { id: 'email', name: '邮箱', pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', replacement: '[邮箱]', enabled: true },
  { id: 'idcard', name: '身份证号', pattern: '(?<!\\d)[1-9]\\d{5}(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])\\d{3}[\\dXx](?!\\d)', replacement: '[身份证号]', enabled: true },
  { id: 'secret', name: '密钥 / Token', pattern: '(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\\s+[A-Za-z0-9._-]{16,}|(?:password|passwd|secret|token|api[_-]?key)\\s*[=:]\\s*[^\\s,;"\']{6,})', replacement: '[密钥]', enabled: true },
  { id: 'bankcard', name: '银行卡号', pattern: '(?<!\\d)[4-6]\\d{15,18}(?!\\d)', replacement: '[银行卡号]', enabled: false }
]

export interface ShellDangerRule {
  id: string
  name: string
  pattern: string
  enabled: boolean
}

export const DEFAULT_SHELL_DANGER_RULES: ShellDangerRule[] = [
  { id: 'ssh-stop', name: '停止/重启/禁用系统服务', pattern: '(systemctl|service)\\s+(stop|restart|disable|mask)\\b', enabled: true },
  { id: 'firewall-off', name: '关闭防火墙', pattern: '(ufw|firewalld).*(disable|stop)', enabled: true },
  { id: 'rm-rf', name: '递归强制删除', pattern: 'rm\\s+-[a-zA-Z]*r[a-zA-Z]*f|rm\\s+-[a-zA-Z]*f[a-zA-Z]*r', enabled: true }
]

export type Locale = 'zh-CN' | 'zh-TW' | 'en-US' | 'ja-JP'
export interface DbPolicy { readOnly: boolean; maxRows: number; timeoutMs: number }
export interface SqlJob { id:string; connectionId:string; database?:string; sql:string; minutes:number; next:number; enabled:boolean; last?:string; sample?:string }
export interface AppSettings {
  terminalOptions?: import('../terminal').TerminalOptions
  sqlLegacyRun?: boolean
  sqlIndent?: number
  sqlLowercase?: boolean
  theme: 'light' | 'dark' | 'system'
  locale: Locale
  editorFontFamily: string
  editorFontSize: number
  editorFontWeight: number
  editorLineHeight: number
  editorLigatures: boolean
  fontProfiles: import('../fonts').FontProfiles
  presentationMode: boolean
  uiScale: number
  animations: boolean
  sqlExecutionMode: SqlExecutionMode
  studioGlobal?: boolean
  shortcuts: Record<string, string>
  layout: LayoutState
  knownHosts: Record<string, string>
  apiGlobalVariables: KeyValueItem[]
  activeEnvironmentId: string | null
  /** AI 发送前敏感信息脱敏 */
  aiRedaction: RedactionSettings
  /** 每月 AI Token 预算上限（0 表示不限制） */
  aiMonthlyTokenBudget: number
  /** 是否已完成首次启动引导 */
  onboardingDone: boolean
  /** Shell 危险命令自定义规则（在生产环境中默认拒绝执行高危命令） */
  shellDangerRules: ShellDangerRule[]
  shellDenyHighRiskInProduction: boolean
  /** API 调试代理（如 http://127.0.0.1:7890，留空直连） */
  apiProxyUrl: string
  /** API 调试自动保存并发送 Cookie */
  apiUseCookies: boolean
  /** 内置 MCP Server（供 Claude Code / Cursor 等外部 AI 工具连接） */
  mcpServerEnabled: boolean
  mcpServerPort: number
  mcpServerToken: string
}

export const DEFAULT_SHORTCUTS: Record<string, string> = {
  studio: 'Mod+Shift+U',
  inspect: 'Mod+Shift+J',
  reopen: 'Mod+Shift+T',
  globalSearch: 'Mod+P',
  commandPalette: 'Mod+Shift+P',
  newTab: 'Mod+T',
  closeTab: 'Mod+W',
  executeSql: 'Mod+Enter',
  toggleAi: 'Mod+Shift+A',
  openSettings: 'Mod+,',
  newWindow: 'Mod+Shift+N'
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  locale: 'zh-CN',
  editorFontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
  editorFontSize: 13,
  editorFontWeight: 400,
  editorLineHeight: 0,
  editorLigatures: false,
  fontProfiles: {},
  presentationMode: false,
  uiScale: 1,
  animations: true,
  sqlExecutionMode: 'mixed',
  shortcuts: DEFAULT_SHORTCUTS,
  layout: {
    sidebarWidth: 280,
    sidebarCollapsed: false,
    aiPanelWidth: 400,
    aiPanelOpen: false,
    bottomPanelHeight: 230,
    bottomPanelOpen: false,
    bottomPanelTab: 'terminal'
  },
  knownHosts: {},
  apiGlobalVariables: [],
  activeEnvironmentId: null,
  aiRedaction: { enabled: true, rules: DEFAULT_REDACTION_RULES },
  aiMonthlyTokenBudget: 0,
  onboardingDone: false,
  shellDangerRules: DEFAULT_SHELL_DANGER_RULES,
  shellDenyHighRiskInProduction: true,
  apiProxyUrl: '',
  apiUseCookies: true,
  mcpServerEnabled: false,
  mcpServerPort: 3927,
  mcpServerToken: ''
}

// --------------------------------- Backup ----------------------------------

export interface BackupPayload {
  app: 'developer-workbench'
  version: number
  exportedAt: number
  includeSecrets: boolean
  environments: Environment[]
  connections: (Omit<Connection, 'secretKeys'> & { secrets?: Record<string, string> | string })[]
  aiProviders: (AiProvider & { apiKey?: string; secretsEncrypted?: string | null })[]
  apiCollections: ApiCollection[]
  apiItems: ApiItem[]
  apiEnvironments: ApiVarEnvironment[]
  settings: Partial<AppSettings>
}
