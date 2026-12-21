import type { AiContextSection, DbObjectType, QueryResult } from '@shared/types'
import type {
  EsDslSnapshot,
  EsIndexSnapshot,
  RedisBrowserSnapshot,
  RedisCommandSnapshot,
  SqlSelectionSnapshot,
  SqlTabSnapshot,
  StoredTabContextSnapshot,
  TableDataTabSnapshot
} from '../store/contextStore'

export const AI_CONTEXT_LIMITS = {
  maxResultRows: 50,
  maxSelectedRows: 200,
  maxCellChars: 800,
  maxDdlCellChars: 24000,
  maxSelectedCellChars: 24000,
  maxTotalChars: 36000,
  maxExplainRows: 120
} as const

export function clipText(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n…（内容已截断，原长度 ${text.length} 字符）`
}

export function valueToText(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (value instanceof Date) return value.toISOString()
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function isDdlLikeText(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return (
    /\bCREATE\s+(OR\s+REPLACE\s+)?(DEFINER\s*=\s*\S+\s+)?(PROCEDURE|FUNCTION|TRIGGER|VIEW|TABLE)\b/i.test(value) ||
    /^\s*(DELIMITER|DECLARE|BEGIN)\b/im.test(value) ||
    /\bAS\s+\$\$[\s\S]*\$\$/i.test(value)
  )
}

function ddlColumnOf(result: QueryResult): string | null {
  const row = result.rows[0]
  if (row) {
    for (const col of result.columns) {
      if (isDdlLikeText(row[col])) return col
    }
  }
  for (const col of result.columns) {
    if (/^(create (table|view|procedure|function|trigger)|sql original statement|routine_definition|definition|ddl)$/i.test(col.trim())) {
      return col
    }
  }
  return null
}

function sanitizeCell(value: unknown, limit: number): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return value.length > limit ? `${value.slice(0, limit)}…[已截断，原长度 ${value.length} 字符]` : value
  }
  if (typeof value === 'object') {
    const text = valueToText(value)
    return text.length > limit ? `${text.slice(0, limit)}…[已截断，原长度 ${text.length} 字符]` : value
  }
  return value
}

function formatRowsJson(result: QueryResult, maxRows: number, cellLimit: number): { text: string; shown: number; omitted: number } {
  const rows = result.rows.slice(0, maxRows).map((row) => {
    const out: Record<string, unknown> = {}
    for (const col of result.columns) out[col] = sanitizeCell(row[col], cellLimit)
    return out
  })
  const shown = rows.length
  const omitted = Math.max(0, result.rows.length - shown)
  return { text: JSON.stringify(rows, null, 2), shown, omitted }
}

function formatErrorBlock(result: QueryResult): string {
  const err = result.error
  if (!err) return ''
  const lines = [
    `状态：执行失败`,
    `语句类型：${result.kind}`,
    `失败语句：`,
    '```sql',
    clipText(result.statement, 8000),
    '```',
    `错误信息：${err.message || '（无错误消息）'}`,
    `错误码：${err.code ?? '（无）'}`,
    `错误位置：行 ${err.line ?? '未知'}，列 ${err.column ?? '未知'}，字符偏移 ${err.position ?? '未知'}`,
    `耗时：${result.durationMs}ms`
  ]
  return lines.join('\n')
}

function formatExplainBlock(result: QueryResult): string {
  const maxRows = AI_CONTEXT_LIMITS.maxExplainRows
  const rows = result.rows.slice(0, maxRows)
  const planLines = rows
    .map((r) => {
      if (r['execution plan'] !== undefined) return valueToText(r['execution plan'])
      if (r['PLAN_TABLE_OUTPUT'] !== undefined) return valueToText(r['PLAN_TABLE_OUTPUT'])
      if (r['QUERY PLAN'] !== undefined) return valueToText(r['QUERY PLAN'])
      return result.columns.map((c) => `${c}=${valueToText(r[c])}`).join(' | ')
    })
    .join('\n')
  const omitted = result.rows.length - rows.length
  return [
    `状态：执行计划（EXPLAIN）`,
    `语句类型：${result.kind}`,
    '对应 SQL：',
    '```sql',
    clipText(result.statement, 8000),
    '```',
    `执行计划（${rows.length} 行${omitted > 0 ? `，另有 ${omitted} 行未放入上下文` : ''}）：`,
    '```text',
    clipText(planLines, 12000),
    '```',
    `耗时：${result.durationMs}ms`
  ].join('\n')
}

/** 将单个 QueryResult 转成适合发送给 AI 的结构化文本 */
export function formatResultForAi(result: QueryResult, label = '结果'): string {
  if (result.error) return `### ${label}\n${formatErrorBlock(result)}`

  if (result.kind === 'EXPLAIN' || /^\s*EXPLAIN\b/i.test(result.statement)) {
    return `### ${label}\n${formatExplainBlock(result)}`
  }

  if (result.columns.length > 0) {
    const ddlCol = ddlColumnOf(result)
    const lines = [
      `### ${label}`,
      `状态：成功`,
      `语句类型：${result.kind}`,
      '对应 SQL：',
      '```sql',
      clipText(result.statement, 8000),
      '```',
      `列（${result.columns.length}）：${result.columns.join(', ')}`,
      `返回行数：${result.rowCount}，上下文包含行数：${Math.min(result.rows.length, ddlCol ? 3 : AI_CONTEXT_LIMITS.maxResultRows)}${result.truncated ? '（结果已被执行层截断）' : ''}`,
      `耗时：${result.durationMs}ms`
    ]
    if (ddlCol) {
      const maxRows = 3
      const limit = AI_CONTEXT_LIMITS.maxDdlCellChars
      result.rows.slice(0, maxRows).forEach((row, i) => {
        lines.push('', `对象定义正文${result.rows.length > 1 ? `（第 ${i + 1} 条）` : ''}（列 ${ddlCol}）：`, clipText(valueToText(row[ddlCol]), limit))
        const extra = result.columns
          .filter((c) => c !== ddlCol)
          .map((c) => `${c}=${clipText(valueToText(row[c]), 400)}`)
          .join('；')
        if (extra) lines.push('', `其他字段：${extra}`)
      })
      if (result.rows.length > maxRows) lines.push('', `（另有 ${result.rows.length - maxRows} 条 DDL 结果未放入上下文）`)
    } else {
      const { text, shown, omitted } = formatRowsJson(result, AI_CONTEXT_LIMITS.maxResultRows, AI_CONTEXT_LIMITS.maxCellChars)
      lines.push('', `数据样本（前 ${shown} 行，JSON）：`, '```json', text || '[]', '```')
      if (omitted > 0) lines.push(`（另有 ${omitted} 行未放入上下文）`)
    }
    return lines.join('\n')
  }

  return [
    `### ${label}`,
    `状态：成功（写操作 / 无结果集）`,
    `语句类型：${result.kind}`,
    '对应 SQL：',
    '```sql',
    clipText(result.statement, 8000),
    '```',
    `影响行数：${result.affectedRows ?? 0}`,
    `耗时：${result.durationMs}ms`
  ].join('\n')
}

/** 给上下文卡片/标签用的短摘要 */
export function resultSummary(result: QueryResult | undefined): string {
  if (!result) return '无结果'
  if (result.error) return `报错：${clipText(result.error.message || '执行失败', 24).split('\n')[0]}`
  if (result.kind === 'EXPLAIN' || /^\s*EXPLAIN\b/i.test(result.statement)) return '执行计划'
  if (result.columns.length > 0) return `${result.rowCount} 行`
  return `影响 ${result.affectedRows ?? 0} 行`
}

export function selectedResultIndices(snapshot: Pick<SqlTabSnapshot, 'results' | 'activeIdx' | 'pinnedResultIdxs'>): number[] {
  const valid = new Set(snapshot.results.map((_, i) => i))
  const out: number[] = []
  if (valid.has(snapshot.activeIdx)) out.push(snapshot.activeIdx)
  for (const idx of snapshot.pinnedResultIdxs) {
    if (valid.has(idx) && !out.includes(idx)) out.push(idx)
  }
  return out.sort((a, b) => a - b)
}

function sqlMetaLines(snapshot: SqlTabSnapshot): string[] {
  return [
    `连接：${snapshot.connectionName ?? '（未知）'}${snapshot.dialect ? `（${snapshot.dialect}）` : ''}`,
    `数据库 / Schema：${snapshot.database || '（未指定，使用连接默认库）'}`,
    snapshot.environmentName ? `环境：${snapshot.environmentName}${snapshot.environmentType === 'production' ? '（生产环境）' : ''}` : '',
    `SQL 来源：${snapshot.aiGenerated ? 'AI 生成（执行前需人工确认）' : '用户手写'}`
  ].filter(Boolean)
}

/** SQL 编辑器 + 当前结果区的核心上下文（必做项） */
export function formatSqlContext(snapshot: SqlTabSnapshot & { revision?: number; updatedAt?: number }): AiContextSection {
  const idxs = selectedResultIndices(snapshot)
  const currentResult = snapshot.results[snapshot.activeIdx]
  let title = 'SQL 编辑器内容'
  if (snapshot.results.length > 0) {
    if (idxs.length > 1) title = `SQL + ${idxs.length} 个结果集`
    else if (currentResult?.error) title = 'SQL + 报错'
    else if (currentResult?.kind === 'EXPLAIN' || (currentResult && /^\s*EXPLAIN\b/i.test(currentResult.statement))) title = 'SQL + 执行计划'
    else if (currentResult && currentResult.columns.length > 0) title = `SQL + 结果（${currentResult.rowCount} 行）`
    else if (currentResult) title = `SQL + 写操作结果（影响 ${currentResult.affectedRows ?? 0} 行）`
  }

  const selectedSql = snapshot.selectedSql?.trim()
  const editorSql = snapshot.sql.trim()
  const sqlToShow = selectedSql || editorSql || '（空）'
  const lines: string[] = [...sqlMetaLines(snapshot), '']
  if (selectedSql) {
    lines.push('## 当前选中的 SQL（仅包含选区内容）', '```sql', clipText(sqlToShow, 14000), '```')
  } else {
    lines.push('## 当前 SQL 编辑器内容', '```sql', clipText(sqlToShow, 14000), '```')
  }

  lines.push('', '## 执行状态')
  if (snapshot.message) lines.push(`- ${snapshot.message.kind === 'error' ? '错误' : snapshot.message.kind === 'warn' ? '提示' : '状态'}：${snapshot.message.text}`)
  if (snapshot.durationMs !== undefined) lines.push(`- 总耗时：${snapshot.durationMs}ms`)
  if (snapshot.results.length === 0) lines.push('- 暂无执行结果（尚未执行 SQL）')
  if (currentResult && !currentResult.error && !/^\s*EXPLAIN\b/i.test(currentResult.statement)) {
    const resultSql = currentResult.statement.trim()
    if (resultSql && resultSql !== sqlToShow) {
      lines.push('- 注意：当前结果对应的 SQL 与编辑器当前内容不同，结果可能来自上一次执行。')
    }
  }

  if (snapshot.results.length > 0) {
    lines.push('', `## 执行结果（共 ${snapshot.results.length} 个；上下文包含结果：${idxs.map((i) => i + 1).join('、') || '无'}）`)
    if (idxs.length > 1) lines.push('提示：用户选择了多个结果集，请结合它们进行对比/关联分析，明确说明差异与原因。')
    for (const idx of idxs) {
      const r = snapshot.results[idx]
      if (!r) continue
      const tags = [idx === snapshot.activeIdx ? '当前' : '', snapshot.pinnedResultIdxs.includes(idx) ? '固定加入' : ''].filter(Boolean).join('，')
      lines.push('', formatResultForAi(r, `结果 ${idx + 1}${tags ? `（${tags}）` : ''}`))
    }
  }

  return {
    title,
    module: 'database',
    key: `sql:${snapshot.tabId}:primary`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** 只授权结果区选中的行 / 单元格（选项 3） */
export function formatSelectedRowsContext(snapshot: SqlTabSnapshot & { revision?: number }, selection?: SqlSelectionSnapshot | null): AiContextSection | null {
  const result = snapshot.results[snapshot.activeIdx]
  if (!selection || !result || result.columns.length === 0) return null
  const rowIndices = (selection.rowIndices.length > 0 ? selection.rowIndices : [selection.rowIndex]).filter((i) => i >= 0 && i < result.rows.length)
  if (rowIndices.length === 0) return null

  const cellValue = selection.column ? result.rows[selection.rowIndex]?.[selection.column] : undefined
  const isCell = rowIndices.length === 1 && !!selection.column
  const limit = isCell ? AI_CONTEXT_LIMITS.maxSelectedCellChars : 2000
  const rows = rowIndices.slice(0, AI_CONTEXT_LIMITS.maxSelectedRows).map((idx) => {
    const out: Record<string, unknown> = { __row_index: idx + 1 }
    for (const col of result.columns) out[col] = sanitizeCell(result.rows[idx]?.[col], limit)
    return out
  })
  const lines = [
    ...sqlMetaLines(snapshot),
    '',
    '## 当前 SQL',
    '```sql',
    clipText(snapshot.selectedSql?.trim() || snapshot.sql.trim() || '（空）', 8000),
    '```',
    '',
    `## 结果区选区（结果 ${snapshot.activeIdx + 1}）`,
    `- 选中行数：${rowIndices.length}${rowIndices.length > AI_CONTEXT_LIMITS.maxSelectedRows ? `（仅放入前 ${AI_CONTEXT_LIMITS.maxSelectedRows} 行）` : ''}`,
    `- 行号（从 1 开始）：${rowIndices.map((i) => i + 1).join(', ')}`
  ]
  if (isCell && selection.column) {
    lines.push(`- 选中单元格：列 ${selection.column}（行 ${selection.rowIndex + 1}）`, '', `单元格内容：`, '```text', clipText(valueToText(cellValue), AI_CONTEXT_LIMITS.maxSelectedCellChars), '```', '', '选中行 JSON：', '```json', JSON.stringify(rows, null, 2), '```')
  } else {
    lines.push('', '选中行 JSON：', '```json', JSON.stringify(rows, null, 2), '```')
  }
  return {
    title: isCell ? `选中结果：结果 ${snapshot.activeIdx + 1} · ${selection.column}` : `选中结果：结果 ${snapshot.activeIdx + 1}（${rowIndices.length} 行）`,
    module: 'database',
    key: `sql:${snapshot.tabId}:selection`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** 表数据页上下文：筛选、排序、分页、当前页数据与选中行（选项 7） */
export function formatTableDataContext(snapshot: TableDataTabSnapshot & { revision?: number }): AiContextSection {
  const lines = [
    `连接：${snapshot.connectionName ?? '（未知）'}${snapshot.dialect ? `（${snapshot.dialect}）` : ''}`,
    `库 / Schema：${[snapshot.database, snapshot.schema].filter(Boolean).join(' / ') || '（默认）'}`,
    `表：${snapshot.table}`,
    '',
    '## 当前筛选条件',
    ...(snapshot.filters.length > 0
      ? snapshot.filters.map((f) => `- ${f.column} ${f.op}${f.op === 'IS NULL' || f.op === 'IS NOT NULL' ? '' : ` ${f.value}`}`)
      : ['- （无筛选，查询全部数据）']),
    `排序：${snapshot.orderBy && snapshot.orderBy.length > 0 ? snapshot.orderBy.map((o) => `${o.column} ${o.direction}`).join(', ') : '（无）'}`,
    `分页：第 ${snapshot.page} 页，每页 ${snapshot.pageSize} 行`,
    snapshot.error ? `错误：${snapshot.error}` : ''
  ].filter(Boolean)

  if (snapshot.result) {
    const r = snapshot.result
    lines.push('', '## 当前页结果', `- 总行数：${r.total ?? '未知'}`, `- 本页行数：${r.rows.length}`, `- 耗时：${r.durationMs}ms`, `- 实际查询 SQL：`, '```sql', clipText(r.query, 4000), '```')
    const cols = r.columns.map((c) => c.name)
    if (cols.length > 0) {
      const fakeResult: QueryResult = {
        index: 0,
        statement: r.query,
        kind: 'SELECT',
        columns: cols,
        rows: r.rows,
        rowCount: r.rows.length,
        affectedRows: null,
        durationMs: r.durationMs
      }
      const { text, shown, omitted } = formatRowsJson(fakeResult, 100, AI_CONTEXT_LIMITS.maxCellChars)
      lines.push('', `本页数据（前 ${shown} 行，JSON）：`, '```json', text || '[]', '```')
      if (omitted > 0) lines.push(`（本页另有 ${omitted} 行未放入上下文）`)
      if (snapshot.selectedRowIndex !== null && r.rows[snapshot.selectedRowIndex]) {
        const selected = r.rows[snapshot.selectedRowIndex]
        const out: Record<string, unknown> = {}
        for (const c of cols) out[c] = sanitizeCell(selected[c], 2000)
        lines.push('', `## 当前选中行（本页第 ${snapshot.selectedRowIndex + 1} 行）`, '```json', JSON.stringify(out, null, 2), '```')
      }
    }
  } else if (!snapshot.error) {
    lines.push('', '当前页数据尚未加载完成。')
  }

  return {
    title: `表数据：${snapshot.table}${snapshot.filters.length ? `（${snapshot.filters.length} 个筛选条件）` : ''}`,
    module: 'database',
    key: `table:${snapshot.tabId}:data`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

function redisConnLine(s: { connectionName?: string; host?: string; port?: number; db?: number }): string {
  return `${s.connectionName ?? 'Redis'}（${s.host ?? '?'}:${s.port ?? '?'}/${s.db ?? 0}）`
}

/** Redis 浏览器：当前筛选 + 选中 Key 的类型/TTL/值 */
export function formatRedisBrowserContext(snapshot: RedisBrowserSnapshot & { revision?: number }): AiContextSection {
  const lines = [
    `连接：${redisConnLine(snapshot)}`,
    `当前匹配模式：${snapshot.pattern || '*'}`,
    `类型筛选：${snapshot.typeFilter || '全部'}`,
    snapshot.dbsize !== null ? `DBSIZE：${snapshot.dbsize}` : '',
    `已扫描 Key 数：${snapshot.keys.length}`,
    ''
  ].filter(Boolean)

  if (!snapshot.selectedKey) {
    lines.push('## 当前 Key 列表（未选中具体 Key）')
    const sample = snapshot.keys.slice(0, 100)
    if (sample.length === 0) lines.push('（当前没有匹配的 Key）')
    else {
      lines.push(...sample.map((k) => `- ${k.key}（type=${k.type}${k.ttl > 0 ? `，ttl=${k.ttl}s` : k.ttl === -1 ? '，ttl=永久' : ''}）`))
      if (snapshot.keys.length > sample.length) lines.push(`（另有 ${snapshot.keys.length - sample.length} 个 Key 未放入上下文）`)
    }
  } else {
    const d = snapshot.detail
    lines.push('## 当前选中的 Key', `- Key：${snapshot.selectedKey}`, snapshot.detailErr ? `- 读取失败：${snapshot.detailErr}` : '')
    if (d) {
      lines.push(
        `- 类型：${d.type}`,
        `- TTL：${d.ttl > 0 ? `${d.ttl} 秒` : d.ttl === -1 ? '永久' : d.ttl === -2 ? '已过期' : String(d.ttl)}`,
        d.size !== undefined ? `- 占用内存：${d.size} 字节` : '',
        d.truncated ? '- 注意：值过大，页面已截断显示' : ''
      )
      lines.push('', '### Key 值')
      const v = d.value
      if (v.kind === 'string') lines.push('```text', clipText(v.value, 12000), '```')
      else if (v.kind === 'hash') lines.push('```text', clipText(v.entries.map((e) => `${e.field} = ${e.value}`).join('\n') || '(空 Hash)', 12000), '```')
      else if (v.kind === 'list') lines.push('```text', clipText(v.items.map((it, i) => `[${i}] ${it}`).join('\n') || '(空 List)', 12000), '```')
      else if (v.kind === 'set') lines.push('```text', clipText(v.members.join('\n') || '(空 Set)', 12000), '```')
      else if (v.kind === 'zset') lines.push('```text', clipText(v.members.map((m) => `${m.score}\t${m.member}`).join('\n') || '(空 ZSet)', 12000), '```')
      else if (v.kind === 'stream') lines.push('```json', clipText(JSON.stringify(v.entries, null, 2), 12000), '```')
      else lines.push('（该类型暂不支持可视化查看，可通过命令控制台查询）')
    }
  }

  const title = snapshot.selectedKey ? `Redis Key：${snapshot.selectedKey}` : `Redis 浏览：${snapshot.pattern || '*'}`
  return {
    title,
    module: 'redis',
    key: `redis-browser:${snapshot.tabId}:primary`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** Redis 命令控制台：输入命令 + 最近执行结果 + Lua 脚本状态 */
export function formatRedisCommandContext(snapshot: RedisCommandSnapshot & { revision?: number }): AiContextSection {
  const recent = snapshot.results.slice(-5)
  const latest = recent[recent.length - 1]
  let title = 'Redis 命令控制台'
  if (latest) title = latest.ok ? 'Redis 命令 + 结果' : latest.needsConfirm ? 'Redis 命令 + 待确认' : 'Redis 命令 + 报错'
  if (snapshot.script?.script?.trim()) title += ' / Lua 脚本'

  const lines = [`连接：${redisConnLine(snapshot)}`, '', '## 当前输入框内容', '```redis', snapshot.input.trim() || '（空）', '```', '', `## 最近执行结果（共 ${snapshot.results.length} 条，以下为最近 ${recent.length} 条）`]
  if (recent.length === 0) lines.push('（尚未执行命令）')
  for (const r of recent) {
    lines.push('', `### 命令：${r.command}`, `- 状态：${r.blocked ? '已拦截' : r.needsConfirm ? '需要确认' : r.ok ? '成功' : '失败'}`, `- 返回类型：${r.type || '未知'}`, `- 耗时：${r.durationMs}ms`)
    if (r.blocked) lines.push(`- 拦截原因：${r.blockReason || r.error || ''}`)
    else if (r.needsConfirm) lines.push(`- 确认原因：${r.confirmReason || ''}`)
    lines.push('```text', clipText(r.blocked ? r.blockReason || r.error || '' : r.ok ? r.formatted || '(empty)' : r.error || r.formatted || '执行失败', 6000), '```')
  }
  if (snapshot.script?.script?.trim()) {
    lines.push(
      '',
      '## 当前 Lua 脚本（弹窗中的草稿/已生成脚本）',
      '```lua',
      clipText(snapshot.script.script, 12000),
      '```',
      `KEYS：${snapshot.script.keys.trim() || '（未设置）'}`,
      `ARGV：${snapshot.script.argv.trim() || '（未设置）'}`
    )
    if (snapshot.script.execError) lines.push('', `最近执行报错：`, '```text', clipText(snapshot.script.execError, 4000), '```')
    if (snapshot.script.explanation) lines.push('', `脚本说明：${clipText(snapshot.script.explanation, 4000)}`)
  }
  return {
    title,
    module: 'redis',
    key: `redis-command:${snapshot.tabId}:primary`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** Elasticsearch DSL 控制台：DSL + 报错/结果摘要 */
export function formatEsDslContext(snapshot: EsDslSnapshot & { revision?: number }): AiContextSection {
  const result = snapshot.result
  let title = 'ES DSL'
  if (snapshot.error) title = 'ES DSL + 报错'
  else if (result) title = `ES DSL + 结果（${result.hits.length} 条命中）`

  const lines = [
    `连接：${snapshot.connectionName ?? 'Elasticsearch'}`,
    `索引：${snapshot.index.trim() || '（全部索引 / *）'}`,
    `分页：第 ${snapshot.page} 页，每页 ${snapshot.pageSize} 条`,
    snapshot.durationMs !== null && snapshot.durationMs !== undefined ? `往返耗时：${snapshot.durationMs}ms` : '',
    '',
    '## 当前 DSL',
    '```json',
    clipText(snapshot.dsl, 16000),
    '```',
    ''
  ].filter(Boolean)

  if (snapshot.error) {
    lines.push('## 执行报错', '```text', clipText(snapshot.error, 4000), '```')
  } else if (result) {
    lines.push(
      '## 执行结果',
      `- total：${result.total ?? '未知'}${result.totalRelation ? `（${result.totalRelation}）` : ''}`,
      `- took：${result.took}ms${result.timedOut ? '（timed_out=true）' : ''}`,
      `- 返回命中：${result.hits.length} 条`
    )
    const hits = result.hits.slice(0, 20).map((h) => ({
      _index: h._index,
      _id: h._id,
      _score: h._score,
      _source: sanitizeCell(h._source, 1500),
      ...(h.highlight ? { highlight: sanitizeCell(h.highlight, 800) } : {})
    }))
    lines.push('', `命中样本（前 ${hits.length} 条，JSON）：`, '```json', clipText(JSON.stringify(hits, null, 2), 14000), '```')
    if (result.aggregations && Object.keys(result.aggregations).length > 0) {
      lines.push('', '聚合结果：', '```json', clipText(JSON.stringify(result.aggregations, null, 2), 10000), '```')
    }
  } else {
    lines.push('## 执行结果', '（尚未执行 DSL）')
  }

  return {
    title,
    module: 'elasticsearch',
    key: `es-dsl:${snapshot.tabId}:primary`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** Elasticsearch 索引页：Mapping + 当前搜索/结果/聚合/当前查看文档 */
export function formatEsIndexContext(snapshot: EsIndexSnapshot & { revision?: number }): AiContextSection {
  const mapping = snapshot.detail?.mappings ?? {}
  const lines = [
    `连接：${snapshot.connectionName ?? 'Elasticsearch'}`,
    `索引：${snapshot.index}`,
    `当前查看子页：${snapshot.innerTab}`,
    snapshot.detailErr ? `索引详情错误：${snapshot.detailErr}` : '',
    '',
    '## 索引 Mapping',
    '```json',
    clipText(JSON.stringify(mapping, null, 2), 14000),
    '```'
  ].filter(Boolean)

  if (snapshot.innerTab === 'search') {
    lines.push('', '## 当前搜索条件', `- 搜索关键词 / JSON 查询：${snapshot.q.trim() || '（空，等价 match_all）'}`, `- 分页：第 ${snapshot.page} 页，每页 ${snapshot.pageSize} 条`)
    if (snapshot.searchErr) lines.push('', '## 搜索报错', '```text', clipText(snapshot.searchErr, 4000), '```')
    if (snapshot.result) {
      const r = snapshot.result
      lines.push('', '## 当前搜索结果', `- total：${r.total ?? '未知'}${r.totalRelation ? `（${r.totalRelation}）` : ''}`, `- took：${r.took}ms${r.timedOut ? '（timed_out=true）' : ''}`, `- 返回命中：${r.hits.length} 条`)
      const hits = r.hits.slice(0, 20).map((h) => ({ _id: h._id, _score: h._score, _source: sanitizeCell(h._source, 1500) }))
      lines.push('', `命中样本（前 ${hits.length} 条，JSON）：`, '```json', clipText(JSON.stringify(hits, null, 2), 14000), '```')
      if (r.aggregations && Object.keys(r.aggregations).length > 0) {
        lines.push('', '聚合结果：', '```json', clipText(JSON.stringify(r.aggregations, null, 2), 10000), '```')
      }
    } else if (!snapshot.searchErr) {
      lines.push('', '（尚未加载搜索结果）')
    }
  } else if (snapshot.innerTab === 'settings') {
    const settings = (snapshot.detail?.settings ?? {}) as Record<string, unknown>
    const indexSettings = ((settings[snapshot.index] as Record<string, unknown>)?.settings ?? settings) as Record<string, unknown>
    lines.push('', '## Settings', '```json', clipText(JSON.stringify(indexSettings, null, 2), 12000), '```')
  } else if (snapshot.innerTab === 'stats') {
    lines.push('', '## Stats', '```json', clipText(JSON.stringify(snapshot.detail?.stats ?? {}, null, 2), 12000), '```')
  }
  if (snapshot.openDoc) {
    lines.push('', `## 当前查看的文档（_id=${snapshot.openDoc.id}）`, '```json', clipText(snapshot.openDoc.source, 12000), '```')
  }

  return {
    title: `ES 索引：${snapshot.index}${snapshot.innerTab === 'search' ? ' · 搜索结果' : ` · ${snapshot.innerTab}`}`,
    module: 'elasticsearch',
    key: `es-index:${snapshot.tabId}:primary`,
    tabId: snapshot.tabId,
    sourceRevision: snapshot.revision,
    updatedAt: Date.now(),
    content: clipText(lines.join('\n'), AI_CONTEXT_LIMITS.maxTotalChars)
  }
}

/** 数据库对象（存储过程/函数/视图/触发器）定义上下文 */
export function formatObjectDefinitionContext(args: {
  connectionId: string
  connectionName?: string
  dialect?: string
  database?: string
  schema?: string
  type: DbObjectType
  name: string
  definition: string | null
}): AiContextSection {
  const typeLabel: Record<DbObjectType, string> = { view: '视图', procedure: '存储过程', function: '函数', trigger: '触发器' }
  const lines = [
    `连接：${args.connectionName ?? '（未知）'}${args.dialect ? `（${args.dialect}）` : ''}`,
    `库 / Schema：${[args.database, args.schema].filter(Boolean).join(' / ') || '（默认）'}`,
    `对象类型：${typeLabel[args.type]}（${args.type}）`,
    `对象名称：${args.name}`,
    '',
    '## 对象定义',
    args.definition
      ? `\`\`\`sql\n${clipText(args.definition, AI_CONTEXT_LIMITS.maxDdlCellChars)}\n\`\`\``
      : '（未能读取到对象定义；可能是权限不足、对象类型不受支持或数据库未返回定义）'
  ]
  return {
    title: `${typeLabel[args.type]}：${args.name}`,
    module: 'database',
    key: `object:${args.connectionId}:${args.database ?? ''}:${args.type}:${args.name}`,
    updatedAt: Date.now(),
    content: lines.join('\n')
  }
}

export function formatTabSnapshotContext(snapshot: StoredTabContextSnapshot): AiContextSection | null {
  switch (snapshot.kind) {
    case 'sql':
      return formatSqlContext(snapshot)
    case 'table-data':
      return formatTableDataContext(snapshot)
    case 'redis-browser':
      return formatRedisBrowserContext(snapshot)
    case 'redis-command':
      return formatRedisCommandContext(snapshot)
    case 'es-dsl':
      return formatEsDslContext(snapshot)
    case 'es-index':
      return formatEsIndexContext(snapshot)
    default:
      return null
  }
}

export function isContextStale(section: AiContextSection, snapshots: Record<string, StoredTabContextSnapshot>): boolean {
  if (!section.tabId || section.sourceRevision === undefined) return false
  const snap = snapshots[section.tabId]
  if (!snap) return false
  return snap.revision !== section.sourceRevision
}