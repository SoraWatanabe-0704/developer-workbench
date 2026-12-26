// ----------------------------- Operation Logs ------------------------------

export interface OperationLogEntry {
  id: string
  ts: number
  module: string
  connectionId: string | null
  connectionName: string | null
  environment: string | null
  action: string
  target: string | null
  result: 'success' | 'failure' | 'cancelled' | 'pending'
  detail: string | null
  aiGenerated: boolean
  userConfirmed: boolean
}

export interface OperationLogQuery {
  limit?: number
  offset?: number
  module?: string
  result?: string
  text?: string
  since?: number
  until?: number
}

// ------------------------------ Workspace Tabs -----------------------------

export type WorkspaceTabType =
  | 'diagram'
  | 'studio'
  | 'dashboard'
  | 'sql'
  | 'table-data'
  | 'table-structure'
  | 'text2sql'
  | 'terminal'
  | 'sftp'
  | 'ssh-forwards'
  | 'file-editor'
  | 'redis-browser'
  | 'redis-command'
  | 'es-index'
  | 'es-dsl'
  | 'kafka'
  | 'api'
  | 'connections'
  | 'environments'
  | 'settings'
  | 'logs'

export interface WorkspaceTabParams {
  terminalCwd?: string
  fileLine?:number
  forwardPort?:number
  followTerminal?:string
  termIcon?:string
  groupColor?: string
  projectId?: string
  apiEnvironment?:string|null
  scopeEnv?:string
  focusColumn?: string
  dbLookup?: string
  lookupDb?:string
  lookupSchema?:string
  lookupNonce?:number
  connectionId?: string
  database?: string
  schema?: string
  table?: string
  path?: string
  index?: string
  requestId?: string
  collectionId?: string
  termKind?: 'ssh' | 'local'
  shell?: string
  title?: string
  sql?: string
  draftRequest?: unknown
  aiGenerated?: boolean
  /** 单例标签页（操作日志等）重复打开时用于触发页内刷新，不新增标签 */
  nonce?: number
  /** SQL 编辑器当前关联的本地 .sql 文件路径 */
  filePath?: string
  /** API 调试模式：HTTP / WebSocket / SSE */
  apiMode?: 'http' | 'ws' | 'sse'
}

export interface WorkspaceTab {
  id: string
  type: WorkspaceTabType
  title: string
  params: WorkspaceTabParams
  pinned?: boolean
}

// ------------------------------ Multi Window -------------------------------

/** 新窗口启动时恢复的标签页（不含窗口内 id，由目标窗口重新分配） */
export type WindowBootstrapTab = Pick<WorkspaceTab, 'type' | 'title' | 'params' | 'pinned'>

export interface WindowInitPayload {
  tabs: WindowBootstrapTab[]
  activeIndex?: number
}

export const MAX_PREVIEW_ROWS = 2000

// --------------------------- Session / Favorites ----------------------------

export interface SessionState {
  tabs: (WindowBootstrapTab & { id?: string })[]
  activeTabId: string | null
  activeModule: string
  activeByModule: Record<string, string | null>
}

export type FavoriteModule = 'sql' | 'es' | 'shell' | 'redis'

export interface QueryFavorite {
  id: string
  module: FavoriteModule
  connectionId: string | null
  name: string
  content: string
  createdAt: number
  updatedAt: number
}

export interface QueryFavoriteInput {
  id?: string
  module: FavoriteModule
  connectionId?: string | null
  name: string
  content: string
}
