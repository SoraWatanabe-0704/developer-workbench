import zh from './locales/zh-CN.json'
import en from './locales/en-US.json'
import { useCallback } from 'react'
import { useApp } from '../store/appStore'

export type Locale = 'zh-CN' | 'en-US'

export const LOCALE_OPTIONS: { value: Locale; label: string }[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' }
]

// Positional placeholders are substituted once, so user values remain literal.
export function uiText(key: keyof typeof zh, ...values: unknown[]): string {
  const catalog = useApp.getState().settings.locale === 'en-US' ? en : zh
  return catalog[key].replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)] ?? ''))
}

const messages: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    'nav.studio':'开发工具箱',
    'nav.dashboard': '首页',
    'nav.database': '数据库',
    'nav.servers': '服务器',
    'nav.redis': 'Redis',
    'nav.elasticsearch': 'Elasticsearch',
    'nav.kafka': '消息队列 · Kafka',
    'nav.api': 'API Client',
    'nav.terminal': '本地终端',
    'nav.connections': '连接管理',
    'nav.environments': '环境管理',
    'nav.logs': '操作日志',
    'titlebar.searchPlaceholder': '搜索连接、表、接口或跳转…',
    'titlebar.newWindow': '新建窗口',
    'titlebar.aiAssistant': 'AI 助手',
    'titlebar.settings': '设置',
    'titlebar.minimize': '最小化',
    'titlebar.maximize': '最大化',
    'titlebar.restore': '还原',
    'titlebar.close': '关闭',
    'dashboard.title': '开发工作台',
    'dashboard.subtitle': '管理连接、编写查询，或从终端开始工作。',
    'dashboard.demoHint': '用示例订单数据练习查询，无需配置服务器',
    'dashboard.importHint': '选择文件或粘贴数据库、Redis 等连接变量',
    'dashboard.logsHint': '连接数据库或执行查询后，可在这里查看记录',
    'dashboard.less': '收起',
    'dashboard.newConnection': '新建连接',
    'dashboard.openSql': '打开 SQL 编辑器',
    'dashboard.openAi': '打开 AI 助手',
    'dashboard.closeAi': '收起 AI 助手',
    'dashboard.globalSearch': '全局搜索',
    'dashboard.statConnections': '连接总数',
    'dashboard.statEnvironments': '环境',
    'dashboard.statAiModels': 'AI 模型',
    'dashboard.statLogs': '操作日志',
    'dashboard.continueWork': '继续工作',
    'dashboard.recentConnections': '最近与收藏',
    'dashboard.recentActions': '最近操作',
    'dashboard.all': '全部',
    'dashboard.viewLogs': '查看日志',
    'dashboard.noConnections': '还没有连接，点击上方「新建连接」或创建示例数据库开始',
    'dashboard.noLogs': '暂无操作记录',
    'dashboard.quickStart': '快速开始',
    'dashboard.createDemo': '创建示例 SQLite 数据库',
    'dashboard.createFirst': '新建第一个连接',
    'dashboard.importEnv': '从 .env 导入连接',
    'dashboard.openTabs': '已打开 {n} 个标签页',
    'settings.language': '界面语言',
    'settings.languageDesc': '选择工作台的显示语言。',
    'common.close': '关闭',
    'common.cancel': '取消',
    'common.save': '保存',
    'common.delete': '删除',
    'common.search': '搜索',
    'common.refresh': '刷新',
    'common.loading': '加载中…'
  },
  'en-US': {
    'nav.studio':'Toolbox',
    'nav.dashboard': 'Home',
    'nav.database': 'Databases',
    'nav.servers': 'Servers',
    'nav.redis': 'Redis',
    'nav.elasticsearch': 'Elasticsearch',
    'nav.kafka': 'Kafka',
    'nav.api': 'API Client',
    'nav.terminal': 'Local Terminal',
    'nav.connections': 'Connections',
    'nav.environments': 'Environments',
    'nav.logs': 'Audit Logs',
    'titlebar.searchPlaceholder': 'Search connections, tables, requests or jump…',
    'titlebar.newWindow': 'New Window',
    'titlebar.aiAssistant': 'AI Assistant',
    'titlebar.settings': 'Settings',
    'titlebar.minimize': 'Minimize',
    'titlebar.maximize': 'Maximize',
    'titlebar.restore': 'Restore',
    'titlebar.close': 'Close',
    'dashboard.title': 'Workspace',
    'dashboard.subtitle': 'Manage connections, write a query or start a terminal session.',
    'dashboard.demoHint': 'Explore sample orders without a server',
    'dashboard.importHint': 'Select a file or paste connection variables',
    'dashboard.logsHint': 'Connect to a database or run a query to see activity here.',
    'dashboard.less': 'Show less',
    'dashboard.newConnection': 'New Connection',
    'dashboard.openSql': 'Open SQL Editor',
    'dashboard.openAi': 'Open AI Assistant',
    'dashboard.closeAi': 'Collapse AI Assistant',
    'dashboard.globalSearch': 'Global Search',
    'dashboard.statConnections': 'Connections',
    'dashboard.statEnvironments': 'Environments',
    'dashboard.statAiModels': 'AI Models',
    'dashboard.statLogs': 'Audit Logs',
    'dashboard.continueWork': 'Continue Working',
    'dashboard.recentConnections': 'Recent & favorites',
    'dashboard.recentActions': 'Recent Actions',
    'dashboard.all': 'All',
    'dashboard.viewLogs': 'View Logs',
    'dashboard.noConnections': 'No connections yet. Create one or try the demo database to get started.',
    'dashboard.noLogs': 'No activity yet',
    'dashboard.quickStart': 'Quick Start',
    'dashboard.createDemo': 'Create Demo SQLite Database',
    'dashboard.createFirst': 'Create First Connection',
    'dashboard.importEnv': 'Import from .env',
    'dashboard.openTabs': '{n} tabs open',
    'settings.language': 'Language',
    'settings.languageDesc': 'Choose the interface language.',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.delete': 'Delete',
    'common.search': 'Search',
    'common.refresh': 'Refresh',
    'common.loading': 'Loading…'
  }
}

export function t(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let text = messages[locale]?.[key] ?? messages['zh-CN'][key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
  }
  return text
}

export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  const locale = useApp((s) => s.settings.locale) ?? 'zh-CN'
  return useCallback((key: string, vars?: Record<string, string | number>) => t(locale, key, vars), [locale])
}
