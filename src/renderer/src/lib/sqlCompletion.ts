import { uiText } from './i18n'
import type { editor, IDisposable, languages, Position } from 'monaco-editor'
import { monaco } from './monaco'

export interface SqlCompletionContext {
  connectionId: string
  database?: string
  databases: string[]
  tables: string[]
  views: string[]
  /** 表名 → 列名列表 */
  columns: Record<string, string[]>
}

const KEYWORDS: string[] = [
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'BETWEEN', 'LIKE', 'EXISTS',
  'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN', 'ON', 'USING',
  'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'ASC', 'DESC', 'UNION', 'UNION ALL',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'REPLACE INTO', 'INSERT IGNORE',
  'CREATE TABLE', 'CREATE INDEX', 'CREATE VIEW', 'ALTER TABLE', 'DROP TABLE', 'DROP INDEX', 'DROP VIEW', 'TRUNCATE TABLE',
  'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'UNIQUE', 'DEFAULT', 'AUTO_INCREMENT', 'CONSTRAINT', 'IF EXISTS', 'IF NOT EXISTS',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AS', 'WITH', 'OVER', 'PARTITION BY', 'WINDOW',
  'SHOW TABLES', 'SHOW DATABASES', 'SHOW CREATE TABLE', 'DESCRIBE', 'EXPLAIN', 'USE', 'ANALYZE',
  'BEGIN', 'START TRANSACTION', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'LOCK TABLES', 'UNLOCK TABLES',
  'NULL', 'TRUE', 'FALSE', 'TABLE', 'DATABASE', 'SCHEMA', 'INDEX', 'COLUMN'
]

const FUNCTIONS: string[] = [
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'GROUP_CONCAT', 'STRING_AGG', 'ARRAY_AGG',
  'CONCAT', 'CONCAT_WS', 'SUBSTRING', 'SUBSTR', 'LEFT', 'RIGHT', 'LENGTH', 'CHAR_LENGTH', 'LOWER', 'UPPER', 'TRIM', 'LTRIM', 'RTRIM',
  'REPLACE', 'INSTR', 'LOCATE', 'POSITION', 'LPAD', 'RPAD', 'REVERSE', 'FORMAT', 'SPLIT_PART', 'REGEXP_REPLACE',
  'COALESCE', 'IFNULL', 'NULLIF', 'IF', 'GREATEST', 'LEAST', 'CAST', 'CONVERT',
  'NOW', 'CURDATE', 'CURTIME', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'DATE', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
  'DATE_FORMAT', 'STR_TO_DATE', 'DATEDIFF', 'TIMESTAMPDIFF', 'DATE_ADD', 'DATE_SUB', 'DATE_TRUNC', 'EXTRACT', 'UNIX_TIMESTAMP', 'FROM_UNIXTIME',
  'ROUND', 'CEIL', 'CEILING', 'FLOOR', 'ABS', 'MOD', 'POW', 'POWER', 'SQRT', 'RAND', 'SIGN', 'TRUNCATE',
  'JSON_EXTRACT', 'JSON_OBJECT', 'JSON_ARRAY', 'JSON_CONTAINS', 'JSON_LENGTH', 'JSON_SET', 'JSON_UNQUOTE',
  'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LAG', 'LEAD', 'NTILE', 'FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE',
  'MD5', 'SHA1', 'SHA2', 'UUID', 'INET_ATON', 'INET_NTOA'
]

type CtxGetter = () => SqlCompletionContext

const getters = new Map<string, CtxGetter>()
let registered = false

function registerProvider(): void {
  if (registered) return
  registered = true
  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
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
      const lowerMap = (map: Record<string, string[]>): Map<string, string[]> => {
        const m = new Map<string, string[]>()
        for (const [t, cols] of Object.entries(map)) m.set(t.toLowerCase(), cols)
        return m
      }
      const colsMap = lowerMap(ctx.columns)
      const tablesLower = new Map(ctx.tables.map((t) => [t.toLowerCase(), t]))
      const viewsLower = new Map(ctx.views.map((v) => [v.toLowerCase(), v]))
      const dbsLower = new Map(ctx.databases.map((d) => [d.toLowerCase(), d]))

      // 解析 FROM/JOIN 中的别名：FROM orders o / JOIN order_item AS oi
      const fullText = model.getValue()
      const aliasToTable = new Map<string, string>()
      const re = /\b(?:from|join|update|into)\s+([`"]?)([\w$]+)\1(?:\s+(?:as\s+)?([a-zA-Z_][\w$]*))?/gi
      for (const m of fullText.matchAll(re)) {
        const table = m[2]
        if (m[3] && !/^(where|on|join|inner|left|right|full|cross|group|order|having|limit|union|set|values|using)$/i.test(m[3])) {
          aliasToTable.set(m[3].toLowerCase(), table)
        }
        aliasToTable.set(table.toLowerCase(), table)
      }

      const pushColumns = (table: string): void => {
        const cols = colsMap.get(table.toLowerCase())
        if (!cols) return
        for (const c of cols) {
          add({
            label: c,
            kind: monaco.languages.CompletionItemKind.Field,
            detail: uiText('Feedback.Column', table),
            sortText: '0_' + c.toLowerCase(),
            insertText: c
          })
        }
      }
      const pushTables = (sortBase = '1'): void => {
        for (const t of ctx.tables) {
          const cols = ctx.columns[t] || []
          add({
            label: t,
            kind: monaco.languages.CompletionItemKind.Struct,
            detail: uiText('Feedback.Table'),
            documentation: cols.length ? uiText('Feedback.Columns', cols.join(', ')) : undefined,
            sortText: `${sortBase}_${t.toLowerCase()}`,
            insertText: t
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

      if (qualifier) {
        const q = qualifier.toLowerCase()
        // 1) 别名 → 对应表的列
        const aliased = aliasToTable.get(q)
        if (aliased && colsMap.has(aliased.toLowerCase())) {
          pushColumns(aliased)
          return { suggestions }
        }
        // 2) 表名 / 视图名 → 列
        if (colsMap.has(q)) {
          pushColumns(tablesLower.get(q) ?? viewsLower.get(q) ?? qualifier)
          return { suggestions }
        }
        // 3) 库名 → 该库的表 / 视图
        if (dbsLower.has(q)) {
          pushTables('1')
          return { suggestions }
        }
        // 4) 未识别的限定符：用户可能是 alias 写法特殊，回退到普通补全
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
      for (const fn of FUNCTIONS) {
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

      // 列名去重：同名列合并展示所属表
      const colTables = new Map<string, { name: string; tables: string[] }>()
      for (const [t, cols] of Object.entries(ctx.columns)) {
        for (const c of cols) {
          const k = c.toLowerCase()
          const cur = colTables.get(k)
          if (cur) {
            if (!cur.tables.includes(t)) cur.tables.push(t)
          } else colTables.set(k, { name: c, tables: [t] })
        }
      }
      for (const { name, tables } of colTables.values()) {
        const shown = tables.slice(0, 4).join(', ') + (tables.length > 4 ? uiText('Feedback.TotalTables', tables.length) : '')
        add({
          label: name,
          kind: monaco.languages.CompletionItemKind.Field,
          detail: uiText('Feedback.Column', shown),
          documentation: uiText('Feedback.Tables', tables.join(', ')),
          sortText: '0_' + name.toLowerCase(),
          insertText: name
        })
      }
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
