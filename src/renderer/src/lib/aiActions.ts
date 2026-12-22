import { uiText } from './i18n'
import type { AiContextSection, Connection, DbDialect, DbObjectType, TableStructure, WorkspaceTab } from '@shared/types'
import { api, errMsg } from './utils'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { useWorkspaceContext, type StoredTabContextSnapshot } from '../store/contextStore'
import {
  clipText,
  formatEsDslContext,
  formatEsIndexContext,
  formatObjectDefinitionContext,
  formatRedisBrowserContext,
  formatRedisCommandContext,
  formatSelectedRowsContext,
  formatSqlContext,
  formatTableDataContext,
  formatTabSnapshotContext
} from './aiContext'

function connById(id: string | undefined): Connection | undefined {
  if (!id) return undefined
  return useApp.getState().connections.find((c) => c.id === id)
}

function connOf(tab: WorkspaceTab): Connection | undefined {
  return connById(tab.params.connectionId)
}

function envLabelOf(conn: Connection | undefined): { name?: string; type?: string } {
  const env = conn?.environmentId ? useApp.getState().envOf(conn.environmentId) : undefined
  return env ? { name: env.name, type: env.type } : {}
}

function structureSection(tab: WorkspaceTab, conn: Connection | undefined, st: TableStructure): AiContextSection {
  const p = tab.params
  const lines = [
    `连接：${conn?.name ?? '（未知）'}${conn?.kind ? `（${conn.kind}）` : ''}`,
    `库 / Schema：${[p.database, st.schema || p.schema].filter(Boolean).join(' / ') || st.database || '（默认）'}`,
    `表：${p.table || st.table}${st.comment ? `（表注释：${st.comment}）` : ''}`,
    '',
    '## 列',
    ...st.columns.map((c) => {
      const tags = [c.nullable ? 'NULL' : 'NOT NULL', c.primaryKey ? 'PK' : '', c.autoIncrement ? 'AUTO_INCREMENT' : ''].filter(Boolean).join(' ')
      return `- ${c.name} ${c.dataType}${tags ? ` [${tags}]` : ''}${c.defaultValue !== null && c.defaultValue !== undefined ? ` default=${c.defaultValue}` : ''}${c.comment ? ` — ${c.comment}` : ''}`
    }),
    '',
    '## 索引',
    ...(st.indexes.length > 0 ? st.indexes.map((i) => `- ${i.name} (${i.columns.join(', ')})${i.unique ? ' UNIQUE' : ''}${i.primary ? ' PK' : ''}${i.type ? ` ${i.type}` : ''}`) : ['- （无）']),
    '',
    '## 外键',
    ...(st.foreignKeys.length > 0
      ? st.foreignKeys.map((f) => `- ${f.name}: (${f.columns.join(', ')}) → ${f.refTable}(${f.refColumns.join(', ')})${f.onDelete ? ` ON DELETE ${f.onDelete}` : ''}${f.onUpdate ? ` ON UPDATE ${f.onUpdate}` : ''}`)
      : ['- （无）'])
  ]
  if (st.ddl) lines.push('', '## DDL', '```sql', clipText(st.ddl, 24000), '```')
  return {
    title: `表结构：${p.table || st.table}${p.database ? ' @ ' + p.database : ''}`,
    module: 'database',
    key: `table:${tab.id}:schema`,
    tabId: tab.id,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), 36000)
  }
}

function fallbackSnapshot(tab: WorkspaceTab, conn: Connection | undefined): StoredTabContextSnapshot {
  const now = Date.now()
  const p = tab.params
  const base = { tabId: tab.id, revision: 0, updatedAt: now }
  switch (tab.type) {
    case 'sql':
      return {
        ...base,
        kind: 'sql',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        dialect: conn?.kind as DbDialect,
        database: p.database,
        ...envLabelOf(conn),
        sql: p.sql ?? '',
        aiGenerated: !!p.aiGenerated,
        results: [],
        activeIdx: 0,
        pinnedResultIdxs: [],
        message: null
      }
    case 'table-data':
      return {
        ...base,
        kind: 'table-data',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        dialect: conn?.kind as DbDialect,
        database: p.database,
        schema: p.schema,
        table: p.table ?? '',
        filters: [],
        orderBy: null,
        page: 1,
        pageSize: 100,
        result: null,
        selectedRowIndex: null
      }
    case 'redis-browser':
      return {
        ...base,
        kind: 'redis-browser',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        host: conn?.config.host,
        port: conn?.config.port,
        db: conn?.config.db,
        pattern: '*',
        typeFilter: '',
        keys: [],
        dbsize: null,
        selectedKey: null,
        detail: null
      }
    case 'redis-command':
      return {
        ...base,
        kind: 'redis-command',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        host: conn?.config.host,
        port: conn?.config.port,
        db: conn?.config.db,
        input: '',
        results: []
      }
    case 'es-dsl':
      return {
        ...base,
        kind: 'es-dsl',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        index: p.index ?? '',
        dsl: p.sql ?? '{\n  "query": { "match_all": {} },\n  "size": 20\n}',
        page: 1,
        pageSize: 20,
        result: null
      }
    case 'es-index':
      return {
        ...base,
        kind: 'es-index',
        connectionId: p.connectionId ?? '',
        connectionName: conn?.name,
        index: p.index ?? '',
        innerTab: (p.path as 'search' | 'mappings' | 'settings' | 'stats') || 'search',
        detail: null,
        q: '',
        page: 1,
        pageSize: 20,
        result: null
      }
    default:
      return { ...base, kind: 'sql', connectionId: '', sql: '', aiGenerated: false, results: [], activeIdx: 0, pinnedResultIdxs: [], message: null }
  }
}

/** 构建指定标签页当前可授权给 AI 的上下文分区（会读取 Schema/表结构；失败时静默降级为快照上下文） */
export async function buildTabContextSections(tab: WorkspaceTab, opts?: { includeSchema?: boolean }): Promise<AiContextSection[]> {
  const includeSchema = opts?.includeSchema !== false
  const conn = connOf(tab)
  const snapshot = useWorkspaceContext.getState().snapshots[tab.id] ?? fallbackSnapshot(tab, conn)
  const sections: AiContextSection[] = []

  if (tab.type === 'sql') {
    const snap = snapshot.kind === 'sql' ? snapshot : fallbackSnapshot(tab, conn)
    if (snap.kind === 'sql') sections.push(formatSqlContext(snap))
    if (includeSchema && tab.params.connectionId) {
      try {
        const sc = await api.db.schemaContext(tab.params.connectionId, tab.params.database)
        if (sc.text?.trim()) {
          sections.push({
            title: `数据库 Schema：${conn?.name ?? ''}/${tab.params.database ?? ''}`,
            module: 'database',
            key: `sql:${tab.id}:schema`,
            tabId: tab.id,
            updatedAt: Date.now(),
            content: sc.text
          })
        }
      } catch {
        /* Schema 读取失败不影响 SQL 上下文 */
      }
    }
    return sections
  }

  if (tab.type === 'table-data' || tab.type === 'table-structure') {
    if (tab.type === 'table-data') {
      const snap = snapshot.kind === 'table-data' ? snapshot : fallbackSnapshot(tab, conn)
      if (snap.kind === 'table-data') sections.push(formatTableDataContext(snap))
    }
    if (includeSchema && tab.params.connectionId && tab.params.table) {
      try {
        const st = await api.db.tableStructure(tab.params.connectionId, tab.params.database, tab.params.table)
        sections.push(structureSection(tab, conn, st))
      } catch {
        /* 表结构读取失败不影响表数据上下文 */
      }
    }
    return sections
  }

  const built = formatTabSnapshotContext(snapshot)
  if (built) sections.push(built)
  return sections
}

/** 把标签页当前内容加入 AI 授权上下文（重复点击同一来源会按 key 替换，不会重复堆积） */
export async function attachTabContext(tab: WorkspaceTab, opts?: { includeSchema?: boolean }): Promise<{ ok: boolean; message: string; count: number }> {
  const sections = await buildTabContextSections(tab, opts)
  if (sections.length === 0) return { ok: false, message: uiText('Feedback.NoContext'), count: 0 }
  useAiStore.getState().upsertContexts(sections)
  return { ok: true, message: uiText('Feedback.AddedContext', sections.length), count: sections.length }
}

/** 刷新单个已授权上下文分区（基于该标签页当前的快照/元数据） */
export async function refreshContextSection(section: AiContextSection): Promise<boolean> {
  if (!section.tabId) return false
  const tab = useApp.getState().tabs.find((t) => t.id === section.tabId)
  if (!tab) {
    useApp.getState().toast('warning', uiText('Feedback.Closed'))
    return false
  }
  const { snapshots } = useWorkspaceContext.getState()
  const snapshot = snapshots[tab.id]
  if (section.key?.endsWith(':selection')) {
    if (!snapshot || snapshot.kind !== 'sql') return false
    const sel = formatSelectedRowsContext(snapshot, useWorkspaceContext.getState().sqlSelections[tab.id])
    if (!sel) {
      useApp.getState().toast('info', uiText('Feedback.SelectionLost'))
      return false
    }
    useAiStore.getState().upsertContexts([sel])
    return true
  }
  const sections = await buildTabContextSections(tab)
  const replacement = section.key ? sections.find((s) => s.key === section.key) : undefined
  if (!replacement) {
    useApp.getState().toast('info', uiText('Feedback.ContextUnavailable'))
    return false
  }
  useAiStore.getState().upsertContexts([replacement])
  return true
}

/** 打开 AI 面板并基于授权上下文发送问题 */
export async function askAiWithSections(sections: AiContextSection[], prompt: string): Promise<boolean> {
  const app = useApp.getState()
  app.updateLayout({ aiPanelOpen: true })
  const ai = useAiStore.getState()
  if (sections.length > 0) ai.upsertContexts(sections)
  if (ai.streaming) {
    app.toast('info', uiText('Feedback.Busy'))
    return false
  }
  if (ai.providers.length === 0) await useAiStore.getState().refreshProviders()
  return useAiStore.getState().send(prompt)
}

/** 将符号选中结果（或整个标签页）作为上下文发给 AI */
export async function askAiAboutTabContext(tab: WorkspaceTab, prompt: string, opts?: { includeSchema?: boolean }): Promise<boolean> {
  try {
    const sections = await buildTabContextSections(tab, opts)
    if (sections.length === 0) {
      useApp.getState().toast('info', uiText('Feedback.Empty'))
      return false
    }
    return await askAiWithSections(sections, prompt)
  } catch (e) {
    useApp.getState().toast('error', uiText('Feedback.ContextFailed') + errMsg(e))
    return false
  }
}

/** 只把结果区当前选中的行/单元格发给 AI（选项 3） */
export async function askAiAboutSelection(tab: WorkspaceTab): Promise<boolean> {
  const snapshot = useWorkspaceContext.getState().snapshots[tab.id]
  if (!snapshot || snapshot.kind !== 'sql') {
    useApp.getState().toast('info', uiText('Feedback.NoSelection'))
    return false
  }
  const sec = formatSelectedRowsContext(snapshot, useWorkspaceContext.getState().sqlSelections[tab.id])
  if (!sec) {
    useApp.getState().toast('info', uiText('Feedback.SelectResults'))
    return false
  }
  return askAiWithSections([sec], '请结合当前 SQL 解释我选中的结果内容，说明各字段含义、数据特征或异常点。')
}

export interface DbObjectTarget {
  connectionId: string
  database?: string
  schema?: string
}

/** 读取数据库对象定义并让 AI 解释（选项 5） */
export async function askAiAboutDbObject(
  target: WorkspaceTab | DbObjectTarget,
  type: DbObjectType,
  name: string
): Promise<{ ok: boolean; message?: string }> {
  const p = 'params' in target ? target.params : target
  if (!p.connectionId) return { ok: false, message: uiText('Feedback.NoConnection') }
  const conn = connById(p.connectionId)
  try {
    const definition = await api.db.objectDefinition(p.connectionId, type, name, p.database, p.schema)
    const section = formatObjectDefinitionContext({
      connectionId: p.connectionId,
      connectionName: conn?.name,
      dialect: conn?.kind,
      database: p.database,
      schema: p.schema,
      type,
      name,
      definition
    })
    const label = { view: '视图', procedure: '存储过程', function: '函数', trigger: '触发器' }[type]
    const prompt =
      type === 'procedure' || type === 'function'
        ? `请解释这个 ${label} 的用途、入参/返回值、核心逻辑、依赖对象、副作用（是否写库、事务、锁、外部调用等），并指出潜在风险与优化建议。`
        : type === 'view'
          ? '请解释这个视图的字段来源、JOIN/过滤与聚合逻辑、适用场景，以及性能和一致性方面的注意事项。'
          : '请解释这个触发器的触发时机、作用表、核心逻辑、副作用（级联写、性能、递归/死锁风险）与注意事项。'
    if (!definition) {
      return { ok: false, message: uiText('Feedback.DefinitionUnavailable', label, name) }
    }
    await askAiWithSections([section], prompt)
    return { ok: true }
  } catch (e) {
    return { ok: false, message: uiText('Feedback.ObjectFailed') + errMsg(e) }
  }
}