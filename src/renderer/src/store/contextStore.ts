import { create } from 'zustand'
import type {
  DbDialect,
  EsIndexDetail,
  EsSearchResult,
  QueryResult,
  RedisCommandResult,
  RedisKeyDetail,
  RedisKeyInfo,
  TableDataFilter,
  TableDataResult
} from '@shared/types'

/** SQL 编辑器当前选中区域：results[activeIdx] 的行索引 + 可选单元格列名 */
export interface SqlSelectionSnapshot {
  rowIndex: number
  column?: string
  rowIndices: number[]
}

export interface SqlTabSnapshot {
  kind: 'sql'
  tabId: string
  connectionId: string
  connectionName?: string
  dialect?: DbDialect
  database?: string
  environmentName?: string
  environmentType?: string
  sql: string
  selectedSql?: string
  aiGenerated: boolean
  results: QueryResult[]
  activeIdx: number
  pinnedResultIdxs: number[]
  message?: { kind: 'ok' | 'error' | 'warn'; text: string } | null
  durationMs?: number
}

export interface TableDataTabSnapshot {
  kind: 'table-data'
  tabId: string
  connectionId: string
  connectionName?: string
  dialect?: DbDialect
  database?: string
  schema?: string
  table: string
  filters: TableDataFilter[]
  orderBy: Array<{ column: string; direction: 'ASC' | 'DESC' }> | null
  page: number
  pageSize: number
  result: TableDataResult | null
  selectedRowIndex: number | null
  error?: string | null
}

export interface RedisBrowserSnapshot {
  kind: 'redis-browser'
  tabId: string
  connectionId: string
  connectionName?: string
  host?: string
  port?: number
  db?: number
  pattern: string
  typeFilter: string
  keys: RedisKeyInfo[]
  dbsize: number | null
  selectedKey: string | null
  detail: RedisKeyDetail | null
  detailErr?: string | null
}

export interface RedisScriptSnapshot {
  script: string
  keys: string
  argv: string
  execError?: string
  explanation?: string
}

export interface RedisCommandSnapshot {
  kind: 'redis-command'
  tabId: string
  connectionId: string
  connectionName?: string
  host?: string
  port?: number
  db?: number
  input: string
  results: RedisCommandResult[]
  script?: RedisScriptSnapshot | null
}

export interface EsDslSnapshot {
  kind: 'es-dsl'
  tabId: string
  connectionId: string
  connectionName?: string
  index: string
  dsl: string
  page: number
  pageSize: number
  result: EsSearchResult | null
  error?: string | null
  durationMs?: number | null
}

export interface EsIndexSnapshot {
  kind: 'es-index'
  tabId: string
  connectionId: string
  connectionName?: string
  index: string
  innerTab: 'search' | 'mappings' | 'settings' | 'stats'
  detail: EsIndexDetail | null
  detailErr?: string | null
  q: string
  page: number
  pageSize: number
  result: EsSearchResult | null
  searchErr?: string | null
  openDoc?: { id: string; source: string } | null
}

export type TabContextSnapshot =
  | SqlTabSnapshot
  | TableDataTabSnapshot
  | RedisBrowserSnapshot
  | RedisCommandSnapshot
  | EsDslSnapshot
  | EsIndexSnapshot

export type SnapshotPayload = TabContextSnapshot extends infer T
  ? T extends TabContextSnapshot
    ? Omit<T, 'revision' | 'updatedAt'>
    : never
  : never

export type StoredTabContextSnapshot = TabContextSnapshot & { revision: number; updatedAt: number }

interface WorkspaceContextState {
  snapshots: Record<string, StoredTabContextSnapshot>
  /** SQL 结果区的当前选区独立保存，避免单纯点选单元格导致快照 revision 变化触发误报「内容已更新」 */
  sqlSelections: Record<string, SqlSelectionSnapshot | null>
  publish: (snapshot: SnapshotPayload) => number
  setSqlSelection: (tabId: string, selection: SqlSelectionSnapshot | null) => void
  remove: (tabId: string) => void
  clear: () => void
}

/**
 * 各业务模块把「当前可见内容」发布为快照，AI 面板只通过这里读取用户显式授权的标签页状态。
 * 每次 publish 自增 revision，用于判断已授权的上下文是否落后于页面当前内容。
 */
export const useWorkspaceContext = create<WorkspaceContextState>((set, get) => ({
  snapshots: {},
  sqlSelections: {},
  publish(snapshot) {
    const prev = get().snapshots[snapshot.tabId]
    const revision = (prev?.revision ?? 0) + 1
    set({
      snapshots: {
        ...get().snapshots,
        [snapshot.tabId]: { ...snapshot, revision, updatedAt: Date.now() } as StoredTabContextSnapshot
      }
    })
    return revision
  },
  setSqlSelection(tabId, selection) {
    set({ sqlSelections: { ...get().sqlSelections, [tabId]: selection } })
  },
  remove(tabId) {
    const next = { ...get().snapshots }
    delete next[tabId]
    const sel = { ...get().sqlSelections }
    delete sel[tabId]
    set({ snapshots: next, sqlSelections: sel })
  },
  clear() {
    set({ snapshots: {}, sqlSelections: {} })
  }
}))