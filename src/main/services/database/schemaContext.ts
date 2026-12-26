import { ruleText } from '../../../shared/semantic/review'
import type { SemanticModel, SemanticTable, TableStructure } from '../../../shared/types'
import { selectSchemaTables } from './semanticSelection'
import type { DbAdapter } from './types'

type Metadata = Pick<DbAdapter, 'dialect' | 'listObjects' | 'currentDatabase' | 'getTableStructure'>
export const SCHEMA_LIMIT = 26000

function clip(text: string, limit: number) {
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text
}

function tableBlock(st: TableStructure, table: SemanticTable | undefined, name: string, budget: number, restricted: boolean) {
  const columns = new Map(table?.columns.map((c) => [c.name, c]))
  const indexes = new Map(table?.indexes.map((i) => [i.name, i]))
  const fields = new Set<string>()
  let block = ''
  const append = (line: string) => {
    if (block.length + line.length + 1 > budget) return false
    block += line + '\n'
    return true
  }
  const comment = st.comment || table?.comment
  if (!append(`-- ===== 表 ${name}${comment ? ' ｜ 表注释：' + clip(comment, 240) : ''} =====`)) return
  let semantic = false
  const note = (label: string, value?: string) => {
    if (value && append('-- ' + label + '：' + clip(value, 500))) semantic = true
  }
  note('业务名', table?.businessName)
  note('说明', table?.description)
  note('同义词/别名', table?.synonyms?.join('、'))
  note('行粒度', table?.grain)
  note('常用过滤/注意事项', table?.filters)
  for (const col of st.columns) {
    const sc = columns.get(col.name)
    if (sc?.enabled === false) continue
    const details = [
      sc?.businessName && '业务名：' + sc.businessName,
      sc?.description,
      sc?.synonyms?.length && '同义词：' + sc.synonyms.join('、'),
      sc?.enums?.length && '枚举：' + sc.enums.map((e) => e.value + '=' + e.label).join('、'),
      sc?.unit && '单位：' + sc.unit
    ].filter(Boolean)
    const hasNotes = details.length > 0
    if (col.comment) details.push('注释：' + col.comment)
    const sql = `${col.name} ${col.dataType}${col.primaryKey ? ' PK' : ''}${col.nullable ? '' : ' NOT NULL'}`
    if (!append('--   ' + sql + (details.length ? ' — ' + clip(details.join('；'), 700) : ''))) {
      append('-- ...（其余字段因长度限制省略）')
      break
    }
    fields.add(col.name)
    semantic ||= hasNotes
  }
  if (!fields.size) return
  for (const idx of st.indexes) {
    const info = indexes.get(idx.name)
    if (idx.primary || info?.enabled === false || !idx.columns.every((c) => fields.has(c))) continue
    const note = info?.note ? ' — ' + clip(info.note, 240) : ''
    if (!append(`-- 索引（仅供性能参考） ${idx.name}${idx.unique ? ' UNIQUE' : ''} (${idx.columns.join(', ')})${note}`)) break
    semantic ||= !!note
  }
  // Raw DDL can contain disabled columns, constraints, indexes or references to other tables.
  if (!restricted && !semantic && st.ddl && st.ddl.length <= 3000) append(st.ddl.trim())
  return { fields, block, semantic }
}

export async function buildSchemaContext(adapter: Metadata, model: SemanticModel, database?: string, maxTables = 40, question?: string) {
  const objects = await adapter.listObjects(database)
  const { tables, definitions, glossary, relations, evidence: matches } = selectSchemaTables(objects.tables, model, maxTables, question)
  const restricted = model.tables.some(
    (t) => t.enabled === false || t.columns.some((c) => c.enabled === false) || t.indexes.some((i) => i.enabled === false)
  )
  const views = objects.views.filter((v) => definitions.get(v)?.enabled !== false)
  let header = `数据库方言：${adapter.dialect}\n当前数据库/模式：${clip(adapter.currentDatabase() ?? database ?? '默认', 256)}\n`
  if (views.length) header += '视图：' + clip(views.slice(0, 20).join(', '), 600) + '\n'
  const fields = new Map<string, Set<string>>()
  const foreignKeys = new Map<string, TableStructure['foreignKeys']>()
  let blocks = ''
  let semanticTableCount = 0
  const relationBudget = 2400
  const knowledgeBudget = glossary.length || model.rules?.length ? 4200 : 0
  const budget = SCHEMA_LIMIT - header.length - relationBudget - knowledgeBudget - 220
  for (const name of tables) {
    const remaining = budget - blocks.length
    if (remaining < 200) {
      blocks += '-- ...（其余表因长度限制省略）\n'
      break
    }
    let st: TableStructure
    try {
      st = await adapter.getTableStructure(database, name)
    } catch {
      const failure = `-- 表 ${name}（结构读取失败）\n`
      if (failure.length <= remaining) blocks += failure
      continue
    }
    const result = tableBlock(st, definitions.get(name), name, Math.min(remaining, tables.length > 1 ? 8500 : budget), restricted)
    if (!result) continue
    blocks += result.block
    fields.set(name, result.fields)
    foreignKeys.set(name, st.foreignKeys)
    if (result.semantic) semanticTableCount++
  }

  // Only reference columns that survived visibility checks, schema drift and truncation.
  const has = (name: string, cols: string[]) => fields.has(name) && cols.every((col) => fields.get(name)?.has(col))
  let knowledge = ''
  const evidence = Array.from(fields.keys(), (table) => ({ table, matches: matches.get(table) ?? [], rules: [] as string[] }))
  for (const r of model.rules ?? []) {
    if (r.enabled === false || !has(r.table, [r.column])) continue
    const rule = ruleText(r) + (r.label ? ' · ' + r.label : '')
    const line = '- WHERE ' + rule + '\n'
    if (knowledge.length + line.length > knowledgeBudget) continue
    knowledge += line
    evidence.find((t) => t.table === r.table)!.rules.push(rule)
  }
  for (const g of glossary) {
    if (g.table && !has(g.table, g.column ? [g.column] : [])) continue
    const binding = g.table ? ' → ' + g.table + (g.column ? '.' + g.column : '') : ''
    const line = '- ' + (g.match ? '★ ' : '') + g.term + binding + '：' + g.definition + '\n'
    if (knowledge.length + line.length <= knowledgeBudget) knowledge += line
  }
  if (knowledge) header += '【业务规则与术语（★ 匹配项，WHERE 为业务约束，参数保留占位符）】\n' + knowledge
  let links = ''
  let relationCount = 0
  for (const r of relations) {
    if (!has(r.leftTable, r.leftColumns) || !has(r.rightTable, r.rightColumns)) continue
    const custom = r.condition?.trim()
    if (custom && restricted) continue
    if (!custom && (!r.leftColumns.length || r.leftColumns.length !== r.rightColumns.length)) continue
    const condition = custom || r.leftColumns.map((c, i) => `${r.leftTable}.${c} = ${r.rightTable}.${r.rightColumns[i]}`).join(' AND ')
    const line = `- ${condition}（${r.leftTable} → ${r.rightTable}${r.cardinality ? '，关系 ' + r.cardinality : ''}${r.description ? '，含义：' + r.description : ''}）\n`
    if (links.length + line.length > relationBudget) continue
    links += line
    relationCount++
  }
  for (const [name, keys] of foreignKeys) {
    for (const fk of keys) {
      if (!has(name, fk.columns) || !has(fk.refTable, fk.refColumns)) continue
      const line = `-- 外键：${name}(${fk.columns.join(',')}) -> ${fk.refTable}(${fk.refColumns.join(',')})\n`
      if (links.length + line.length <= relationBudget) links += line
    }
  }
  if (links) header += '【表间关系（优先采用用户指定的关联条件）】\n' + links
  header += semanticTableCount ? '【业务语义字典（优先参考用户维护的语义，生成 SQL 使用物理表名与列名）】\n' : '【数据库 Schema】\n'
  return {
    evidence,
    version: model.updatedAt,
    text: header + blocks,
    tableCount: fields.size,
    dialect: adapter.dialect,
    semanticTableCount,
    relationCount
  }
}
