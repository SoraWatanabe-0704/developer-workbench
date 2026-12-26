import zh from './locales/zh-CN.json'
import { useCallback } from 'react'
import { useApp } from '../store/appStore'

export type Locale = 'zh-CN' | 'zh-TW' | 'en-US' | 'ja-JP'

export const LOCALE_OPTIONS: { value: Locale; label: string }[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
  { value: 'ja-JP', label: '日本語' }
]

type Catalog = Record<string, string>
const catalogs: Partial<Record<Locale, Catalog>> = { 'zh-CN': zh }
const loaders = {
  'zh-TW': () => import('./locales/zh-TW.json'),
  'en-US': () => import('./locales/en-US.json'),
  'ja-JP': () => import('./locales/ja-JP.json')
}
const pending = new Map<Locale, Promise<void>>()

// Keep lookups synchronous, including calls outside React. Publish a locale only once its catalog is ready.
export function prepareLocale(value?: string): Promise<void> | undefined {
  const locale = normalizeLocale(value)
  if (locale === 'zh-CN' || catalogs[locale]) return
  const loading = pending.get(locale)
  if (loading) return loading
  const task = loaders[locale]()
    .then(module => { catalogs[locale] = module.default })
    .catch(error => { console.warn('Failed to load locale', locale, error) })
    .finally(() => pending.delete(locale))
  pending.set(locale, task)
  return task
}

function normalizeLocale(locale: string | undefined | null): Locale {
  return locale === 'zh-TW' || locale === 'en-US' || locale === 'ja-JP' ? locale : 'zh-CN'
}

// Positional placeholders are substituted once, so user values remain literal.
export function uiText(key: keyof typeof zh, ...values: unknown[]): string {
  const locale = normalizeLocale(useApp.getState().settings.locale)
  const catalog = catalogs[locale] ?? zh
  const text = catalog[key] ?? catalogs['en-US']?.[key] ?? (zh as Catalog)[key] ?? String(key)
  return String(text).replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)] ?? ''))
}

const messages: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    'nav.diagram': '绘图设计',
    'nav.studio': '开发中心',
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
  'zh-TW': {
    'nav.diagram': '繪圖設計',
    'nav.studio': '開發中心',
    'nav.dashboard': '首頁',
    'nav.database': '資料庫',
    'nav.servers': '伺服器',
    'nav.redis': 'Redis',
    'nav.elasticsearch': 'Elasticsearch',
    'nav.kafka': '訊息佇列 · Kafka',
    'nav.api': 'API Client',
    'nav.terminal': '本機終端',
    'nav.connections': '連線管理',
    'nav.environments': '環境管理',
    'nav.logs': '操作日誌',
    'titlebar.searchPlaceholder': '搜尋連線、資料表、介面或跳轉…',
    'titlebar.newWindow': '新增視窗',
    'titlebar.settings': '設定',
    'titlebar.minimize': '最小化',
    'titlebar.maximize': '最大化',
    'titlebar.restore': '還原',
    'titlebar.close': '關閉',
    'dashboard.title': '開發工作台',
    'dashboard.subtitle': '管理連線、撰寫查詢，或從終端開始工作。',
    'dashboard.demoHint': '用範例訂單資料練習查詢，無需設定伺服器',
    'dashboard.importHint': '選擇檔案或貼上資料庫、Redis 等連線變數',
    'dashboard.logsHint': '連線資料庫或執行查詢後，可在此檢視紀錄',
    'dashboard.less': '收合',
    'dashboard.newConnection': '新增連線',
    'dashboard.openSql': '開啟 SQL 編輯器',
    'dashboard.openAi': '開啟 AI 助手',
    'dashboard.closeAi': '收合 AI 助手',
    'dashboard.globalSearch': '全域搜尋',
    'dashboard.statConnections': '連線總數',
    'dashboard.statEnvironments': '環境',
    'dashboard.statAiModels': 'AI 模型',
    'dashboard.statLogs': '操作日誌',
    'dashboard.continueWork': '繼續工作',
    'dashboard.recentConnections': '最近與收藏',
    'dashboard.recentActions': '最近操作',
    'dashboard.all': '全部',
    'dashboard.viewLogs': '檢視日誌',
    'dashboard.noConnections': '還沒有連線，點擊上方「新增連線」或建立範例資料庫開始',
    'dashboard.noLogs': '暫無操作紀錄',
    'dashboard.quickStart': '快速開始',
    'dashboard.createDemo': '建立範例 SQLite 資料庫',
    'dashboard.createFirst': '新增第一個連線',
    'dashboard.importEnv': '從 .env 匯入連線',
    'dashboard.openTabs': '已開啟 {n} 個分頁',
    'settings.language': '介面語言',
    'settings.languageDesc': '選擇工作台的顯示語言。',
    'common.close': '關閉',
    'common.cancel': '取消',
    'common.save': '儲存',
    'common.delete': '刪除',
    'common.search': '搜尋',
    'common.refresh': '重新整理',
    'common.loading': '載入中…'
  },
  'en-US': {
    'nav.diagram': 'Diagrams',
    'nav.studio': 'Developer center',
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
  },
  'ja-JP': {
    'nav.diagram': '図面デザイン',
    'nav.studio': '開発センター',
    'nav.dashboard': 'ホーム',
    'nav.database': 'データベース',
    'nav.servers': 'サーバー',
    'nav.redis': 'Redis',
    'nav.elasticsearch': 'Elasticsearch',
    'nav.kafka': 'メッセージキュー · Kafka',
    'nav.api': 'API Client',
    'nav.terminal': 'ローカルターミナル',
    'nav.connections': '接続管理',
    'nav.environments': '環境管理',
    'nav.logs': '操作ログ',
    'titlebar.searchPlaceholder': '接続・テーブル・API・移動先を検索…',
    'titlebar.newWindow': '新しいウィンドウ',
    'titlebar.settings': '設定',
    'titlebar.minimize': '最小化',
    'titlebar.maximize': '最大化',
    'titlebar.restore': '元に戻す',
    'titlebar.close': '閉じる',
    'dashboard.title': '開発ワークスペース',
    'dashboard.subtitle': '接続の管理、クエリの作成、またはターミナルからの作業を開始します。',
    'dashboard.demoHint': 'サーバー設定なしでサンプル注文データを使ってクエリを練習',
    'dashboard.importHint': 'ファイルを選択するか、データベースや Redis などの接続情報を貼り付けてください',
    'dashboard.logsHint': 'データベースに接続するかクエリを実行すると、ここに履歴が表示されます',
    'dashboard.less': '折りたたむ',
    'dashboard.newConnection': '新しい接続',
    'dashboard.openSql': 'SQL エディタを開く',
    'dashboard.openAi': 'AI アシスタントを開く',
    'dashboard.closeAi': 'AI アシスタントを閉じる',
    'dashboard.globalSearch': 'グローバル検索',
    'dashboard.statConnections': '接続数',
    'dashboard.statEnvironments': '環境',
    'dashboard.statAiModels': 'AI モデル',
    'dashboard.statLogs': '操作ログ',
    'dashboard.continueWork': '作業を続ける',
    'dashboard.recentConnections': '最近とお気に入り',
    'dashboard.recentActions': '最近の操作',
    'dashboard.all': 'すべて',
    'dashboard.viewLogs': 'ログを表示',
    'dashboard.noConnections': '接続がまだありません。上の「新しい接続」をクリックするか、サンプルデータベースを作成して開始してください。',
    'dashboard.noLogs': '操作履歴はありません',
    'dashboard.quickStart': 'クイックスタート',
    'dashboard.createDemo': 'サンプル SQLite データベースを作成',
    'dashboard.createFirst': '最初の接続を作成',
    'dashboard.importEnv': '.env から接続をインポート',
    'dashboard.openTabs': '{n} 個のタブを開いています',
    'settings.language': '表示言語',
    'settings.languageDesc': 'ワークベンチの表示言語を選択します。',
    'common.close': '閉じる',
    'common.cancel': 'キャンセル',
    'common.save': '保存',
    'common.delete': '削除',
    'common.search': '検索',
    'common.refresh': '更新',
    'common.loading': '読み込み中…'
  }
}

export function t(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let text = messages[locale]?.[key] ?? messages['en-US'][key] ?? messages['zh-CN'][key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
  }
  return text
}

export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  const locale = normalizeLocale(useApp((s) => s.settings.locale))
  return useCallback((key: string, vars?: Record<string, string | number>) => t(locale, key, vars), [locale])
}
