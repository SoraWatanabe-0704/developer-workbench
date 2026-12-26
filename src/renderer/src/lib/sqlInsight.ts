import { lookup as semanticLookup } from './semanticLookup'
import { ruleText } from '@shared/semantic/review'
import { current, sqlScope, tokens, type Source } from '@shared/sqlTools'
import type { DbDialect, QueryResult, TableStructure } from '@shared/types'
import type { editor, Position, IDisposable } from 'monaco-editor'
import { clearObjectCache } from './tableIndex'
import { monaco } from './monaco'
import { useApp } from '../store/appStore'
import { api, copyText, errMsg } from './utils'

export type Context = { connectionId: string; database?: string; dialect: DbDialect }
import { tr } from './dbText'
export { tr }
const cache = new Map<string, { expires: number; value: Promise<TableStructure> }>()
export function invalidateStructures() {
  cache.clear()
  clearObjectCache()
  window.dispatchEvent(new Event('sql-schema-change'))
}
export function structure(c: Context, ref: Pick<Source, 'table' | 'schema' | 'database'>) {
  const db = ref.database ?? c.database
  const key = JSON.stringify([c.connectionId, useApp.getState().connOf(c.connectionId)?.updatedAt, db, ref.schema, ref.table])
  const entry = cache.get(key)
  if (entry && entry.expires > Date.now()) return entry.value
  const value = api.db.tableStructure(c.connectionId, db, ref.table, ref.schema)
  cache.set(key, { expires: Date.now() + 120000, value })
  if (cache.size > 256) cache.delete(cache.keys().next().value!)
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key)
  })
  return value
}
export async function inspect(c: Context, sql: string, at: number) {
  const scope = sqlScope(sql, at, c.dialect)
  const { hit, ref, column } = scope
  if (!hit || !c.connectionId || !['identifier', 'word'].includes(hit.kind)) return
  if ((!column && !ref) || (!ref && scope.refs.length > 12)) return
  if (!ref && scope.ts[scope.ts.indexOf(hit) - 1]?.raw === '.') return
  if (column && /^(from|select|order|by|limit|group|where|join|on|left|and|as|or|desc|asc|null|inner|outer)$/i.test(hit.raw)) return
  const matches = await Promise.all(
    (ref ? [ref] : scope.refs.slice(0, 12)).map(async (source) => {
      const st = await structure(c, source)
      if (!st.columns.length) return
      const col = st.columns.find((v) => v.name === column) ?? st.columns.find((v) => v.name.toLowerCase() === column?.toLowerCase())
      if (column && !col) return
      return { st, col, source, hit }
    })
  )
  const found = matches.filter(Boolean)
  return found.length === 1 ? found[0] : undefined
}

export type Insight = NonNullable<Awaited<ReturnType<typeof inspect>>>
const stack: string[] = []
export function goBack() {
  const app = useApp.getState()
  while (stack.length) {
    const id = stack.pop()!
    if (app.tabs.some((t) => t.id === id)) {
      app.setActiveTab(id)
      return
    }
  }
}
export function openSource(c: Context, x: Insight, data = false) {
  const app = useApp.getState()
  if (app.activeTabId) stack.push(app.activeTabId)
  if (stack.length > 50) stack.shift()
  const type = data ? 'table-data' : 'table-structure'
  const { table, schema, database = c.database } = x.source
  app.openTab({
    type,
    title: data ? table : tr('结构 · ', 'Schema · ') + table,
    params: { connectionId: c.connectionId, database, schema, table, focusColumn: x.col?.name, nonce: Date.now() },
    dedupeKey: [type, c.connectionId, database, schema, table].join(':')
  })
}

export function markError(ed: editor.IStandaloneCodeEditor, result?: QueryResult, offset = 0) {
  const model = ed.getModel()
  if (!model) return
  monaco.editor.setModelMarkers(model, 'sql', [])
  const err = result?.error
  if (!result || !err) return
  const start = model.getValue().indexOf(result.statement, offset)
  if (start < 0) return
  const base = model.getPositionAt(start)
  const point =
    err.position != null
      ? model.getPositionAt(start + Math.max(0, err.position - 1))
      : err.line
        ? model.validatePosition({
            lineNumber: base.lineNumber + err.line - 1,
            column: (err.line === 1 ? base.column - 1 : 0) + (err.column || 1)
          })
        : base
  const word = model.getWordAtPosition(point)
  const end =
    !err.line && err.position == null
      ? model.getPositionAt(start + result.statement.length)
      : { lineNumber: point.lineNumber, column: word?.endColumn ?? model.getLineMaxColumn(point.lineNumber) }
  monaco.editor.setModelMarkers(model, 'sql', [
    {
      message: err.message,
      severity: monaco.MarkerSeverity.Error,
      startLineNumber: point.lineNumber,
      startColumn: word?.startColumn ?? point.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column
    }
  ])
  ed.revealPositionInCenterIfOutsideViewport(point)
  ed.setPosition(point)
}
export function installInsight(
  ed: editor.IStandaloneCodeEditor,
  get: () => Context,
  show: (x: Insight, dto?: boolean) => void,
  actions: Record<string, () => void>
) {
  const model = ed.getModel()!
  const subs: IDisposable[] = []
  const decoration = ed.createDecorationsCollection()
  const link = ed.createDecorationsCollection()
  const report = (e: unknown) => useApp.getState().toast('error', errMsg(e))
  const lookup = async (p: Position, action: string) => {
    const version = model.getVersionId()
    const c = get()
    const x = await inspect(c, model.getValue(), model.getOffsetAt(p))
    if (model.isDisposed() || model.getVersionId() !== version || get().connectionId !== c.connectionId || get().database !== c.database)
      return
    if (!x) return useApp.getState().toast('warning', tr('无法唯一定位该对象', 'Cannot uniquely resolve this object'))
    if (action === 'peek' || action === 'dto') show(x, action === 'dto')
    else if (action === 'ddl') x.st.ddl ? await copyText(x.st.ddl) : show(x)
    else if (action === 'locate')
      window.dispatchEvent(
        new CustomEvent('sql-locate', { detail: { ...x.source, connectionId: c.connectionId, database: x.source.database || c.database } })
      )
    else openSource(c, x, action === 'data')
  }
  const update = () => {
    if (model.isDisposed()) return
    const sel = ed.getSelection()
    const s = current(model.getValue(), model.getOffsetAt(ed.getPosition()!), get().dialect)
    decoration.set(
      s && sel?.isEmpty()
        ? [
            {
              range: monaco.Range.fromPositions(model.getPositionAt(s.start), model.getPositionAt(s.end)),
              options: { inlineClassName: 'sql-current', linesDecorationsClassName: 'sql-execution-line' }
            }
          ]
        : []
    )
  }
  let timer: ReturnType<typeof setTimeout>
  subs.push(
    ed.onDidChangeCursorSelection(() => {
      clearTimeout(timer)
      timer = setTimeout(update, 90)
    }),
    ed.onDidChangeModelContent(() => markError(ed))
  )
  update()
  const run = (op: string, p = ed.getPosition()) => {
    if (p) void lookup(p, op).catch(report)
  }
  subs.push(
    ed.onMouseDown((e) => {
      if (
        (e.event.ctrlKey || e.event.metaKey) &&
        e.event.leftButton &&
        e.target.position &&
        e.target.type === monaco.editor.MouseTargetType.CONTENT_TEXT
      ) {
        e.event.preventDefault()
        run('schema', e.target.position)
      }
    }),
    ed.onMouseMove((e) => {
      const p = e.target.position,
        w = p && model.getWordAtPosition(p)
      link.set(
        p && w && (e.event.ctrlKey || e.event.metaKey)
          ? [{ range: new monaco.Range(p.lineNumber, w.startColumn, p.lineNumber, w.endColumn), options: { inlineClassName: 'sql-link' } }]
          : []
      )
    }),
    ed.onKeyUp(() => link.clear()),
    ed.onMouseLeave(() => link.clear())
  )
  subs.push(
    monaco.languages.registerHoverProvider('sql', {
      async provideHover(m, p) {
        if (m !== model) return
        const x = await inspect(get(), model.getValue(), model.getOffsetAt(p)).catch(() => undefined)
        if (!x) return
        const { st, col, hit } = x
        const lines = (col ? [col] : st.columns.slice(0, 10)).map((f) =>
          [
            f.primaryKey ? 'PK' : '  ',
            f.name,
            f.dataType,
            f.nullable ? '' : 'NOT NULL',
            f.defaultValue != null ? '= ' + f.defaultValue : '',
            f.comment
          ]
            .filter(Boolean)
            .join('  ')
        )
        const c = get()
        const modelData = x.source.schema ? undefined : await semanticLookup(c.connectionId, x.source.database ?? c.database)
        const table = modelData?.tables.find((t) => t.name === st.table)
        const field = table?.columns.find((f) => f.name === col?.name)
        const business = col ? field : table
        const notes = [
          business?.businessName,
          business?.description,
          business?.synonyms?.join(' · '),
          field?.unit,
          field?.enums?.map((e) => e.value + '=' + e.label).join(' · '),
          !col && table?.grain,
          !col && table?.filters,
          ...(modelData?.rules
            ?.filter((r) => r.enabled !== false && r.table === st.table && (!col || r.column === col.name))
            .map(ruleText) ?? [])
        ].filter(Boolean)
        const title = [st.schema, st.table].filter(Boolean).join('.') + '  ·  ' + st.columns.length + '   ' + (st.comment || '')
        const content = {
          value:
            '```sql\n' +
            [title, ...notes, ...lines].join('\n').replaceAll('`', '') +
            '\n```\n' +
            tr('F12 查看结构 · Alt+F12 预览', 'F12 Definition · Alt+F12 Peek')
        }
        return {
          range: monaco.Range.fromPositions(model.getPositionAt(hit.at), model.getPositionAt(hit.at + hit.raw.length)),
          contents: [content]
        }
      }
    })
  )
  const K = monaco.KeyCode,
    M = monaco.KeyMod
  const add = (id: string, label: string, fn: () => void, keys?: number[]) =>
    subs.push(
      ed.addAction({ id: 'workbench.' + id, label, run: fn, keybindings: keys, contextMenuGroupId: '1_sql', contextMenuOrder: subs.length })
    )
  add('schema', tr('查看表结构', 'Go to schema'), () => run('schema'), [K.F12])
  add('peek', tr('快速预览', 'Peek definition'), () => run('peek'), [M.Alt | K.F12])
  add('data', tr('查看表数据', 'Browse rows'), () => run('data'))
  add('dto', tr('生成 Java DTO', 'Generate Java DTO'), () => run('dto'))
  add('locate', tr('在数据库树定位', 'Reveal in explorer'), () => run('locate'))
  add('ddl', tr('复制建表语句', 'Copy DDL'), () => run('ddl'))
  const transform = async (mode: string) => {
    const selection = ed.getSelection()
    const range = selection && !selection.isEmpty() ? selection : model.getFullModelRange()
    const input = model.getValueInRange(range)
    const version = model.getVersionId()
    const cfg = useApp.getState().settings
    const dialect = get().dialect
    const formatted =
      mode === 'format' || mode === 'compact'
        ? (await import('sql-formatter')).format(input, {
            language: ({ mysql: 'mysql', postgres: 'postgresql', oracle: 'plsql', sqlserver: 'transactsql', sqlite: 'sqlite' } as const)[
              dialect
            ],
            keywordCase: cfg.sqlLowercase ? 'lower' : 'upper',
            tabWidth: cfg.sqlIndent || 2,
            paramTypes: { named: [':'] }
          })
        : input
    let text = formatted
    if (mode !== 'format') {
      let last = 0
      text = ''
      for (const t of tokens(formatted, dialect)) {
        if (mode === 'compact' && t.kind === 'comment' && !t.raw.startsWith('/*'))
          throw Error(tr('单行注释不能安全压缩', 'Cannot compact line comments'))
        text +=
          (t.at > last ? (mode === 'compact' ? ' ' : formatted.slice(last, t.at)) : '') +
          (t.kind !== 'word' ? t.raw : mode === 'upper' ? t.raw.toUpperCase() : mode === 'lower' ? t.raw.toLowerCase() : t.raw)
        last = t.at + t.raw.length
      }
      text += formatted.slice(last)
    }
    if (model.isDisposed() || model.getVersionId() !== version) return
    ed.pushUndoStop()
    ed.executeEdits('format', [{ range, text }])
    ed.pushUndoStop()
  }
  for (const [id, label] of Object.entries({
    format: tr('格式化 SQL', 'Format SQL'),
    compact: tr('压缩 SQL', 'Compact SQL'),
    upper: tr('大写', 'Uppercase'),
    lower: tr('小写', 'Lowercase')
  }))
    add(id, label, () => void transform(id).catch(report), id === 'format' ? [M.CtrlCmd | M.Alt | K.KeyL] : undefined)
  Object.entries(actions).forEach(([label, fn], i) => add('cmd' + i, label, fn))
  ed.onDidDispose(() => {
    clearTimeout(timer)
    subs.forEach((s) => s.dispose())
  })
}
