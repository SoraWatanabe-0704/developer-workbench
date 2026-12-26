import { lookup } from './semanticLookup'
import { suggestJoins } from '@shared/semantic/joins'
import { uiText } from './i18n'
import type { editor, IDisposable, languages, Position } from 'monaco-editor'
import { sqlScope, ident } from '@shared/sqlTools'
import { structure, type Context } from './sqlInsight'
import { api } from './utils'
import { monaco } from './monaco'

export interface SqlCompletionContext extends Context {
  connectionId: string
  database?: string
  databases: string[]
  tables: string[]
  views: string[]
}

const KEYWORDS: string[] = [
  'SELECT',
  'DISTINCT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS NULL',
  'IS NOT NULL',
  'BETWEEN',
  'LIKE',
  'EXISTS',
  'JOIN',
  'INNER JOIN',
  'LEFT JOIN',
  'RIGHT JOIN',
  'FULL JOIN',
  'CROSS JOIN',
  'ON',
  'USING',
  'GROUP BY',
  'ORDER BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'ASC',
  'DESC',
  'UNION',
  'UNION ALL',
  'INSERT INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE FROM',
  'REPLACE INTO',
  'INSERT IGNORE',
  'CREATE TABLE',
  'CREATE INDEX',
  'CREATE VIEW',
  'ALTER TABLE',
  'DROP TABLE',
  'DROP INDEX',
  'DROP VIEW',
  'TRUNCATE TABLE',
  'PRIMARY KEY',
  'FOREIGN KEY',
  'REFERENCES',
  'UNIQUE',
  'DEFAULT',
  'AUTO_INCREMENT',
  'CONSTRAINT',
  'IF EXISTS',
  'IF NOT EXISTS',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'AS',
  'WITH',
  'OVER',
  'PARTITION BY',
  'WINDOW',
  'SHOW TABLES',
  'SHOW DATABASES',
  'SHOW CREATE TABLE',
  'DESCRIBE',
  'EXPLAIN',
  'USE',
  'ANALYZE',
  'BEGIN',
  'START TRANSACTION',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'LOCK TABLES',
  'UNLOCK TABLES',
  'NULL',
  'TRUE',
  'FALSE',
  'TABLE',
  'DATABASE',
  'SCHEMA',
  'INDEX',
  'COLUMN'
]

const FUNCTIONS: string[] = [
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'GROUP_CONCAT',
  'STRING_AGG',
  'ARRAY_AGG',
  'CONCAT',
  'CONCAT_WS',
  'SUBSTRING',
  'SUBSTR',
  'LEFT',
  'RIGHT',
  'LENGTH',
  'CHAR_LENGTH',
  'LOWER',
  'UPPER',
  'TRIM',
  'LTRIM',
  'RTRIM',
  'REPLACE',
  'INSTR',
  'LOCATE',
  'POSITION',
  'LPAD',
  'RPAD',
  'REVERSE',
  'FORMAT',
  'SPLIT_PART',
  'REGEXP_REPLACE',
  'COALESCE',
  'IFNULL',
  'NULLIF',
  'IF',
  'GREATEST',
  'LEAST',
  'CAST',
  'CONVERT',
  'NOW',
  'CURDATE',
  'CURTIME',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CURRENT_TIMESTAMP',
  'DATE',
  'TIME',
  'YEAR',
  'MONTH',
  'DAY',
  'HOUR',
  'MINUTE',
  'SECOND',
  'DATE_FORMAT',
  'STR_TO_DATE',
  'DATEDIFF',
  'TIMESTAMPDIFF',
  'DATE_ADD',
  'DATE_SUB',
  'DATE_TRUNC',
  'EXTRACT',
  'UNIX_TIMESTAMP',
  'FROM_UNIXTIME',
  'ROUND',
  'CEIL',
  'CEILING',
  'FLOOR',
  'ABS',
  'MOD',
  'POW',
  'POWER',
  'SQRT',
  'RAND',
  'SIGN',
  'TRUNCATE',
  'JSON_EXTRACT',
  'JSON_OBJECT',
  'JSON_ARRAY',
  'JSON_CONTAINS',
  'JSON_LENGTH',
  'JSON_SET',
  'JSON_UNQUOTE',
  'ROW_NUMBER',
  'RANK',
  'DENSE_RANK',
  'LAG',
  'LEAD',
  'NTILE',
  'FIRST_VALUE',
  'LAST_VALUE',
  'NTH_VALUE',
  'MD5',
  'SHA1',
  'SHA2',
  'UUID',
  'INET_ATON',
  'INET_NTOA'
]

type CtxGetter = () => SqlCompletionContext

const getters = new Map<string, CtxGetter>()
let registered = false

function registerProvider(): void {
  if (registered) return
  registered = true
  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position) {
      const getter = getters.get(model.uri.toString())
      if (!getter) return { suggestions: [] }
      const ctx = getter()
      const line = model.getLineContent(position.lineNumber)
      const beforeCursor = line.slice(0, position.column - 1)
      // 注释 / 字符串里不打扰
      if (/--/.test(beforeCursor)) return { suggestions: [] }
      if ((beforeCursor.match(/'/g)?.length ?? 0) % 2 === 1) return { suggestions: [] }
      if ((beforeCursor.match(/"/g)?.length ?? 0) % 2 === 1) return { suggestions: [] }
      const openBlock = beforeCursor.lastIndexOf('/*')
      const closeBlock = beforeCursor.lastIndexOf('*/')
      if (openBlock > closeBlock) return { suggestions: [] }

      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn
      }
      const beforeWord = line.slice(0, word.startColumn - 1)
      const qualMatch = /(?:^|[^\w$`"])([`"]?)([\w$]+)\1\s*\.\s*$/.exec(beforeWord)
      const qualifier = qualMatch ? qualMatch[2] : null

      const suggestions: languages.CompletionItem[] = []
      const seen = new Set<string>()
      const add = (item: Omit<languages.CompletionItem, 'range'>): void => {
        const key = String(item.label).toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        suggestions.push({ ...item, range } as languages.CompletionItem)
      }
      const { refs } = sqlScope(model.getValue(), model.getOffsetAt(position), ctx.dialect)
      const relevant = qualifier
        ? refs.filter((t) => [t.alias.toLowerCase(), t.table.toLowerCase()].includes(qualifier.toLowerCase()))
        : refs
      if (qualifier && !relevant.length && ctx.tables.includes(qualifier))
        relevant.push({ table: qualifier, alias: qualifier, from: 0, end: 0 })
      const [meta, semantic] = await Promise.all([
        Promise.all(relevant.slice(0, 12).map(async (ref) => ({ ref, st: await structure(ctx, ref).catch(() => undefined) }))),
        lookup(ctx.connectionId, ctx.database)
      ])
      const definitions = new Map(semantic?.tables.map((t) => [t.name, t]))
      const quote = (v: string) => (/^[a-z_]\w*$/i.test(v) && !(ctx.dialect === 'postgres' && /[A-Z]/.test(v)) ? v : ident(v, ctx.dialect))
      for (const { ref, st } of meta)
        for (const col of st?.columns ?? []) {
          const name = col.name
          const field = ref.schema || ref.database ? undefined : definitions.get(ref.table)?.columns.find((c) => c.name === name)
          const duplicate = meta.filter((m) => m.st?.columns.some((c) => c.name === name)).length > 1
          const insertText = (duplicate ? quote(ref.alias) + '.' : '') + quote(name)
          add({
            label: duplicate ? insertText : name,
            insertText,
            filterText: [name, col.comment, field?.businessName, ...(field?.synonyms ?? [])].filter(Boolean).join(' '),
            kind: monaco.languages.CompletionItemKind.Field,
            detail: [col.primaryKey ? 'PK' : '', col.dataType, ref.alias, field?.businessName, col.comment].filter(Boolean).join(' · '),
            sortText: '0_' + name
          })
        }
      if (qualifier) {
        if (!relevant.length && (ctx.databases.includes(qualifier) || ['postgres', 'sqlserver'].includes(ctx.dialect))) {
          const bySchema = ['postgres', 'sqlserver'].includes(ctx.dialect)
          const objects = await api.db
            .listObjects(ctx.connectionId, bySchema ? ctx.database : qualifier, bySchema ? qualifier : undefined)
            .catch(() => undefined)
          for (const name of [...(objects?.tables ?? []), ...(objects?.views ?? [])])
            add({ label: name, insertText: quote(name), kind: monaco.languages.CompletionItemKind.Struct })
        }
        return { suggestions }
      }
      const joining = /\bjoin\s+$/i.test(beforeWord)
      if (joining) {
        const occupied = new Set(refs.flatMap((r) => [r.table, r.alias]))
        const available = new Set(ctx.tables)
        for (const { ref, st } of meta) {
          if (semantic && st && !ref.schema && !ref.database) {
            for (const suggestion of suggestJoins(semantic, ref.table, ref.alias, available, occupied, quote)) {
              const { target, sql, path, detail } = suggestion
              add({
                label: sql,
                insertText: sql,
                filterText: [target, definitions.get(target)?.businessName, sql].join(' '),
                detail: path.join(' → ') + ' · ' + detail,
                sortText: '0' + path.length + target,
                kind: monaco.languages.CompletionItemKind.Snippet
              })
            }
          }
          const links = st?.foreignKeys ?? []
          for (const link of links) {
            const t = link.refTable
            if (!link.columns.length || link.columns.length !== link.refColumns.length) continue
            const on = link.columns
              .map((col, i) => quote(ref.alias) + '.' + quote(col) + ' = ' + quote(t) + '.' + quote(link.refColumns[i]))
              .join(' AND ')
            if (!on) continue
            const sql = quote(t) + ' ON ' + on
            add({ label: sql, insertText: sql, sortText: '00' + sql, kind: monaco.languages.CompletionItemKind.Snippet })
          }
        }
      }
      const pushTables = (sortBase = '1'): void => {
        for (const t of ctx.tables) {
          const cols = meta.find((m) => m.ref.table === t)?.st?.columns.map((c) => c.name) || []
          add({
            label: t,
            kind: monaco.languages.CompletionItemKind.Struct,
            filterText: [t, definitions.get(t)?.businessName, ...(definitions.get(t)?.synonyms ?? [])].filter(Boolean).join(' '),
            detail: definitions.get(t)?.businessName || uiText('Feedback.Table'),
            documentation: cols.length ? uiText('Feedback.Columns', cols.join(', ')) : undefined,
            sortText: `${sortBase}_${t.toLowerCase()}`,
            insertText: quote(t)
          })
        }
        for (const v of ctx.views) {
          add({
            label: v,
            kind: monaco.languages.CompletionItemKind.Interface,
            detail: uiText('Feedback.View'),
            sortText: `${sortBase}_${v.toLowerCase()}`,
            insertText: v
          })
        }
      }

      if (/\b(from|join|update|into)\s+$/i.test(beforeWord)) {
        pushTables('01')
        return { suggestions }
      }
      for (const k of KEYWORDS) {
        add({
          label: k,
          kind: monaco.languages.CompletionItemKind.Keyword,
          detail: uiText('Feedback.Keyword'),
          sortText: '4_' + k.toLowerCase(),
          insertText: k
        })
      }
      for (const fn of [
        ...FUNCTIONS,
        ...{
          postgres: ['JSONB_AGG', 'TO_CHAR'],
          mysql: ['JSON_EXTRACT', 'IF'],
          sqlite: ['STRFTIME', 'TOTAL'],
          sqlserver: ['GETDATE', 'ISNULL'],
          oracle: ['NVL', 'TO_DATE']
        }[ctx.dialect]
      ]) {
        add({
          label: fn,
          kind: monaco.languages.CompletionItemKind.Function,
          detail: uiText('Feedback.Function'),
          sortText: '3_' + fn.toLowerCase(),
          insertText: `${fn}($0)`,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        })
      }
      for (const db of ctx.databases) {
        add({
          label: db,
          kind: monaco.languages.CompletionItemKind.Module,
          detail: uiText('Feedback.Database'),
          sortText: '2_' + db.toLowerCase(),
          insertText: db
        })
      }
      pushTables('1')

      return { suggestions }
    }
  })
}

/** 为某个编辑器 model 绑定 SQL 补全上下文；返回释放函数（编辑器销毁时调用） */
export function registerSqlCompletion(editorInstance: editor.IStandaloneCodeEditor, getter: CtxGetter): IDisposable {
  registerProvider()
  const model = editorInstance.getModel()
  const key = model?.uri.toString()
  if (!key) return { dispose: () => undefined }
  getters.set(key, getter)
  const disposeModel = model ? model.onWillDispose(() => getters.delete(key)) : null
  return {
    dispose: () => {
      getters.delete(key)
      disposeModel?.dispose()
    }
  }
}

export type { Position }
