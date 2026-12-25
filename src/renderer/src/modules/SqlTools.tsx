import { useEffect, useState } from 'react'
import { DB_KINDS, type DbPolicy, type SqlJob, type WorkspaceTab, type TableStructure, type DbDialect } from '@shared/types'
import { sqlScope, ident, reference, literal } from '@shared/sqlTools'
import { generate, mock, dictionary, monitoring, endSession } from '@shared/dbStudio'
import { compareRows, copyGrid } from '@shared/resultTools'
import { type Context, tr, structure, invalidateStructures } from '../lib/sqlInsight'
import { api, copyText, downloadText, errMsg, fmtTime, cn } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Button, Checkbox, Input, Modal, Select, Textarea, Field } from '../components/ui'
import { DataGrid } from '../components/DataGrid'
import { SemanticLayerModal } from './SemanticLayerModal'
import { TransferDataModal, SchemaCompareModal, ErDiagramModal } from '../components/DbDialogs'
import './SqlTools.css'

type Draft = {
  id: string
  connectionId?: string
  database?: string
  title: string
  sql: string
  time: number
  closed?: boolean
  aiGenerated?: boolean
}
const read = <T,>(key: string, initial: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
  } catch {
    return initial
  }
}
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
const draftKey = 'db.drafts'
export function saveDraft(tab: WorkspaceTab, sql: string, aiGenerated: boolean, closed = false) {
  if (sql.length > 500000) return
  const list = read<Draft[]>(draftKey, []).filter((t) => t.id !== tab.id)
  if (sql.trim())
    list.unshift({
      id: tab.id,
      connectionId: tab.params.connectionId,
      database: tab.params.database,
      title: tab.title,
      sql,
      time: Date.now(),
      closed,
      aiGenerated
    })
  store(draftKey, list.slice(0, 25))
}

export function SqlParams({
  names,
  scope,
  close,
  submit
}: {
  names: string[]
  scope: string
  close: () => void
  submit: (values: Record<string, string | number | null>) => void
}) {
  const key = 'db.parameters.' + JSON.stringify([scope, names])
  const [saved] = useState<Record<string, { type: string; value: string }>>(() => read(key, {}))
  const [remember, setRemember] = useState(Object.keys(saved).length > 0)
  const [fields, setFields] = useState(() =>
    Object.fromEntries(names.map((n) => [n, Object.hasOwn(saved, n) ? saved[n] : { type: 'text', value: '' }]))
  )
  return (
    <Modal
      open
      onClose={close}
      title={tr('绑定查询参数', 'Bind parameters')}
      footer={
        <Button
          variant="primary"
          onClick={() => {
            const entries = names.map((k) => {
              const { value, type } = fields[k]
              return [k, type === 'null' ? null : type === 'number' ? Number(value) : value] as const
            })
            if (entries.some(([k, v]) => typeof v === 'number' && (!fields[k].value.trim() || !Number.isFinite(v))))
              return useApp.getState().toast('error', tr('请输入数字', 'Number required'))
            store(key, remember ? fields : {})
            submit(Object.fromEntries(entries))
          }}
        >
          {tr('继续执行', 'Continue')}
        </Button>
      }
    >
      <div className="space-y-3">
        {names.map((n) => (
          <div key={n} className="grid grid-cols-[1fr_100px_2fr] items-center gap-2 text-xs">
            <span className="truncate font-mono">:{n}</span>
            <Select value={fields[n].type} onChange={(e) => setFields({ ...fields, [n]: { ...fields[n], type: e.target.value } })}>
              <option>text</option>
              <option>number</option>
              <option>null</option>
            </Select>
            <Input
              disabled={fields[n].type === 'null'}
              value={fields[n].value}
              onChange={(e) => setFields({ ...fields, [n]: { ...fields[n], value: e.target.value } })}
            />
          </div>
        ))}
        <Checkbox checked={remember} onChange={setRemember} label={tr('在本机明文记住参数', 'Remember values on this device in plain text')} />
      </div>
    </Modal>
  )
}
function Panel({ children }: { children: React.ReactNode }) {
  return <div className="space-y-3 rounded-lg border border-border bg-panel p-3">{children}</div>
}
function monitorTitle(k: string) {
  return (
    {
      sessionCount: tr('会话总数','Session count'),
      sessions: tr('数据库会话', 'Sessions'),
      metrics: tr('性能指标', 'Metrics'),
      locks: tr('锁等待', 'Lock waits'),
      deadlocks: tr('死锁', 'Deadlocks'),
      slow: tr('服务端慢查询', 'Server slow SQL'),
      local: tr('本地慢查询', 'Local slow SQL')
    } as Record<string, string>
  )[k]
}
function Monitor({ c, open }: { c: Context; open: (sql: string) => void }) {
  const [mode, select] = useState('local')
  const [threshold, setThreshold] = useState(500)
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(false)
  const [status, setStatus] = useState('')
  const [sid, setSid] = useState('')
  const [time, setTime] = useState('')
  const query = monitoring[c.dialect][mode]
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>
    setRows([])
    setSid('')
    const run = async () => {
      setBusy(true)
      try {
        const result =
          mode === 'local'
            ? (await api.db.sqlHistory(c.connectionId, 1000))
                .filter((r) => (r.durationMs || 0) >= threshold)
                .sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0))
                .map((r) => ({ ms: r.durationMs, status: r.status, sql: r.sql, time: fmtTime(r.createdAt) }))
            : await api.db.monitor(c.connectionId, c.database, mode)
        if (active) {
          setRows(result)
          setTime(new Date().toLocaleTimeString())
          setStatus('')
        }
      } catch (e) {
        if (active) {
          setStatus(errMsg(e))
          setAuto(false)
        }
      } finally {
        if (active) {
          setBusy(false)
          if (auto) timer = setTimeout(run, 10000)
        }
      }
    }
    void run()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [mode, auto, threshold])
  const s = rows[Number(sid)]
  const pid = s?.pid ?? s?.Id ?? s?.session_id
  return (
    <>
      <div className="flex flex-wrap gap-1">
        {['local', ...Object.keys(monitoring[c.dialect])].map((v) => (
          <Button size="xs" key={v} variant={v === mode ? 'primary' : 'outline'} onClick={() => select(v)}>
            {monitorTitle(v)}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {mode === 'local' && (
          <>
            <Input className="max-w-24" type="number" min="0" value={threshold} onChange={(e) => setThreshold(+e.target.value)} />
            ms
          </>
        )}
        <Checkbox checked={auto} onChange={setAuto} label={tr('每 10 秒刷新', 'Refresh every 10s')} />
        <span>{busy ? '…' : time + ' · ' + rows.length}</span>
        {mode === 'sessions' && sid && pid != null && c.dialect !== 'oracle' && (
          <Button variant="danger" onClick={() => open(endSession(c.dialect, String(pid)))}>
            {tr('生成终止语句', 'Prepare termination')} #{String(pid)}
          </Button>
        )}
      </div>
      {c.dialect === 'sqlite' && mode === 'locks' && <p>SQLite · busy_timeout (ms)</p>}
      {status && <p className="text-destructive">{status}</p>}
      {rows.length > 0 && (
        <div className="h-64">
          <DataGrid
            dense
            columns={Object.keys(rows[0])}
            rows={rows}
            onRowClick={(_, i) => setSid(String(i))}
            selectedIndex={sid ? Number(sid) : null}
          />
        </div>
      )}
      {mode === 'metrics' && rows[0] && (
        <div className="grid grid-cols-3 gap-2">
          {Object.entries(rows[0])
            .slice(0, 9)
            .map(([k, v]) => (
              <Panel key={k}>
                <span className="text-muted-foreground">{k}</span>
                <div className="truncate text-base">{String(v)}</div>
              </Panel>
            ))}
        </div>
      )}
      {sid && s && (
        <>
          <pre>{JSON.stringify(s, null, 2)}</pre>
          {typeof s.sql === 'string' && <Button onClick={() => open(String(s.sql))}>SQL →</Button>}
        </>
      )}
      {query && <pre>{query}</pre>}
    </>
  )
}

export function SqlTools({ c, sql, full, close }: { c: Context; sql: string; full: string; close: () => void }) {
  const app = useApp.getState()
  const settings = useApp((s) => s.settings)
  const { connectionId: id, database, dialect: d } = c
  const [page, select] = useState('editor')
  const [modal, setModal] = useState('')
  const [policy, setPolicy] = useState<DbPolicy & { locked: boolean; prod: boolean; until: number }>()
  const [jobs, setJobs] = useState<SqlJob[]>([])
  const [minutes, setMinutes] = useState(15)
  const [drafts, setDrafts] = useState<Draft[]>(() => read(draftKey, []))
  const [tables, setTables] = useState<string[]>([])
  const first = sqlScope(sql, 0, d).refs[0]
  const [schema, setSchema] = useState(first?.schema)
  const [schemas, setSchemas] = useState<string[]>([])
  const [table, setTable] = useState(first?.table || '')
  const [meta, setMeta] = useState<TableStructure>()
  const [format, setFormat] = useState('TypeScript')
  const [pack, setPack] = useState('')
  const [template, setTemplate] = useState(() => read('db.template', 'interface {class} {\n{fields}\n}'))
  const [count, setCount] = useState(10)
  const [cols, setCols] = useState<string[]>([])
  const [where, setWhere] = useState('')
  const [op, setOp] = useState('=')
  const [value, setValue] = useState('')
  const [order, setOrder] = useState('')
  const [direction, setDirection] = useState('ASC')
  const [limit, setLimit] = useState(100)
  const [join, setJoin] = useState('')
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState('')
  const [db, setDb] = useState('')
  const [pk, setPk] = useState('')
  const [docs, setDocs] = useState<string[]>([])
  const scope = 'db.scripts.' + JSON.stringify([id, database])
  const [scripts, setScripts] = useState<Draft[]>(() => read(scope, []))
  const [title, setTitle] = useState('')
  const fail = (e: unknown) => setStatus(errMsg(e))
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setStatus('')
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const open = (sql: string, conn = id, base = database, aiGenerated = false) => {
    app.openTab({
      type: 'sql',
      title: 'SQL · ' + (app.connOf(conn)?.name || 'Query'),
      params: { connectionId: conn, database: base, sql, aiGenerated }
    })
    close()
  }
  useEffect(() => {
    if (!id) return
    let live = true
    void api.db
      .protect(id)
      .then((v) => {
        if (live) setPolicy(v)
      })
      .catch(fail)
    if (['postgres', 'sqlserver'].includes(d))
      void api.db
        .schemas(id, database)
        .then((v) => {
          if (live) setSchemas(v)
        })
        .catch(fail)
    return () => {
      live = false
    }
  }, [id, database])
  useEffect(() => {
    if (!id) return
    let live = true
    void api.db
      .listObjects(id, database, schema)
      .then((o) => {
        if (live) {
          setTables(o.tables)
          setTable((t) => (o.tables.includes(t) ? t : o.tables[0] || ''))
        }
      })
      .catch(fail)
    return () => {
      live = false
    }
  }, [schema, id, database])
  useEffect(() => {
    let live = true
    setMeta(undefined)
    setCols([])
    setOrder('')
    setWhere('')
    setJoin('')
    setText('')
    setPk('')
    if (table && ['builder', 'compare', 'code', 'mock', 'docs'].includes(page))
      void structure(c, { table, schema })
        .then((st) => {
          if (live) {
            setMeta(st)
            setPk(st.columns.find((f) => f.primaryKey)?.name || '')
          }
        })
        .catch(fail)
    if (page === 'jobs') void api.db.jobs(id).then(setJobs).catch(fail)
    return () => {
      live = false
    }
  }, [table, schema, page])
  const nav = [
    ['editor', tr('编辑与草稿', 'Editor & drafts')],
    ['protect', tr('写入保护', 'Write protection')],
    ['builder', tr('查询构建器', 'Query builder')],
    ['monitor', tr('会话与性能', 'DB monitor')],
    ['compare', tr('数据对比与同步', 'Compare & sync')],
    ['versions', tr('变更脚本', 'Migrations')],
    ['code', tr('代码生成', 'Code generation')],
    ['mock', tr('模拟数据', 'Mock rows')],
    ['docs', tr('数据库文档', 'Data dictionary')],
    ['jobs', tr('定时查询', 'Schedules')],
    ['semantic', tr('AI 知识库', 'AI knowledge')]
  ]
  const field = (s: string) => ident(s, d)
  const source = reference({ table, schema }, d)
  const query =
    'SELECT ' +
    (d === 'sqlserver' ? 'TOP ' + limit + ' ' : '') +
    (cols.length ? cols.map((k) => source + '.' + field(k)).join(', ') : source + '.*') +
    '\nFROM ' +
    source +
    (join ? '\n' + join : '') +
    (where ? '\nWHERE ' + source + '.' + field(where) + ' ' + op + (op.includes('NULL') ? '' : ' ' + literal(value, d)) : '') +
    (order ? '\nORDER BY ' + source + '.' + field(order) + ' ' + direction : '') +
    (d === 'sqlserver' ? '' : d === 'oracle' ? '\nFETCH FIRST ' + limit + ' ROWS ONLY' : '\nLIMIT ' + limit) +
    ';'
  const savePolicy = (action: DbPolicy | 'grant' | 'revoke') =>
    run(async () => {
      if (
        action === 'grant' &&
        !(await app.confirm({
          title: tr('临时授权生产写入', 'Temporarily allow production writes'),
          message: app.connOf(id)?.name + ' · 5 min',
          tone: 'danger',
          requireCheck: tr('我已核对环境和目标连接', 'I verified the environment and connection')
        }))
      )
        return
      setPolicy(await api.db.protect(id, action))
      app.toast('success', tr('权限已更新', 'Permissions updated'))
    })
  const queue = (cmd?: Parameters<typeof api.db.jobs>[1]) => run(async () => setJobs(await api.db.jobs(id, cmd)))
  const options = meta?.columns.map((f) => <option key={f.name}>{f.name}</option>)
  const preview = (content: string, filename: string, canRun = false) => (
    <>
      <div className="flex items-center gap-2">
        <Button disabled={!content} onClick={() => void copyText(content)}>
          {tr('复制', 'Copy')}
        </Button>
        <Button disabled={!content} onClick={() => downloadText(filename, content)}>
          {tr('导出', 'Export')}
        </Button>
        {canRun && (
          <Button variant="primary" disabled={!content} onClick={() => open(content)}>
            {tr('新建 SQL 草稿', 'New SQL draft')}
          </Button>
        )}
      </div>
      <pre>{content}</pre>
    </>
  )
  const hasTable = ['code', 'mock', 'docs', 'builder', 'compare'].includes(page)
  return (
    <Modal
      open
      width={960}
      title={tr('SQL 工具', 'SQL tools') + '　 /　' + (app.connOf(id)?.name || '') + '　' + (database || '')}
      onClose={close}
    >
      <div className="db-studio flex gap-5 text-xs">
        <nav className="w-40 shrink-0 space-y-1 overflow-auto">
          {nav.map(([k, v]) => (
            <button
              key={k}
              data-tool={k}
              disabled={busy || (!id && k !== 'editor')}
              className={cn(
                'block w-full rounded-md px-3 py-2 text-left disabled:opacity-40',
                page === k ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-muted'
              )}
              onClick={() => {
                select(k)
                setStatus('')
                setText('')
              }}
            >
              {v}
            </button>
          ))}
        </nav>
        <section className="min-w-0 flex-1 space-y-3 overflow-auto pr-2">
          <h2 className="font-semibold text-sm">{nav.find((a) => a[0] === page)?.[1]}</h2>
          {status && <p className="rounded border border-destructive/40 p-2 text-destructive">{status}</p>}
          {hasTable && (
            <div className="flex gap-2">
              {schemas.length > 0 && (
                <Select
                  value={schema || (d === 'postgres' ? 'public' : 'dbo')}
                  onChange={(e) => {
                    setSchema(e.target.value)
                    setTable('')
                    setTables([])
                    setDocs([])
                  }}
                >
                  {schemas.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
              )}
              <Select value={table} onChange={(e) => setTable(e.target.value)}>
                {tables.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
              <Button
                onClick={() => {
                  invalidateStructures()
                  setTable('')
                  void api.db
                    .listObjects(id, database, schema)
                    .then((o) => {
                      setTables(o.tables)
                      setTable(o.tables[0] || '')
                    })
                    .catch(fail)
                }}
              >
                ↻
              </Button>
            </div>
          )}
          {page === 'editor' && (
            <>
              <Panel>
                <Checkbox
                  checked={!!settings.sqlLegacyRun}
                  onChange={(sqlLegacyRun) => void app.updateSettings({ sqlLegacyRun })}
                  label={tr('兼容模式 · 未选中时执行全部语句', 'Legacy mode · Run all when nothing is selected')}
                />
                <Checkbox
                  checked={!!settings.sqlLowercase}
                  onChange={(sqlLowercase) => void app.updateSettings({ sqlLowercase })}
                  label={tr('格式化时使用小写关键字', 'Lowercase formatted keywords')}
                />
                <label>
                  {tr('缩进', 'Indent')}　
                  <select value={settings.sqlIndent || 2} onChange={(e) => void app.updateSettings({ sqlIndent: +e.target.value })}>
                    {[2, 4, 8].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <p>Ctrl / ⌘ + Click · F12 · Alt + F12 · Alt + ←　 /　 Ctrl / ⌘ + Alt + L</p>
              </Panel>
              <p>
                {tr(
                  '本机自动保存最近 25 份 SQL 草稿，含已关闭标签。每份最多 50 万字符。',
                  'Latest 25 local drafts, including closed tabs. Up to 500k characters each.'
                )}
              </p>
              {drafts.map((v) => (
                <Panel key={v.id}>
                  <div className="flex items-center gap-2">
                    <strong>{v.title}</strong>
                    <span>{fmtTime(v.time)}</span>
                    <Button className="ml-auto" onClick={() => open(v.sql, v.connectionId, v.database, v.aiGenerated)}>
                      {tr('恢复', 'Restore')}
                    </Button>
                    <Button
                      onClick={() => {
                        const next = drafts.filter((s) => s !== v)
                        store(draftKey, next)
                        setDrafts(next)
                      }}
                    >
                      ×
                    </Button>
                  </div>
                  <div className="truncate font-mono">{v.sql}</div>
                </Panel>
              ))}
            </>
          )}
          {page === 'protect' && policy && (
            <Panel>
              <strong>{policy.locked ? tr('当前只读', 'Read only') : tr('允许写入', 'Writes enabled')}</strong>
              <Checkbox
                checked={policy.readOnly}
                onChange={(readOnly) => setPolicy({ ...policy, readOnly })}
                label={tr('连接只读', 'Read-only connection')}
              />
              <Field label={tr('SQL 编辑器单条数据修改行数上限，0 不限制', 'Editor DML row limit per statement, 0 unlimited')}>
                <Input type="number" min="0" value={policy.maxRows} onChange={(e) => setPolicy({ ...policy, maxRows: +e.target.value })} />
              </Field>
              <Field
                label={tr(
                  '查询超时 ms，0 使用驱动默认值。SQLite 不支持中断',
                  'Query timeout in ms, 0 for driver default. SQLite cannot interrupt'
                )}
              >
                <Input type="number" min="0" value={policy.timeoutMs} onChange={(e) => setPolicy({ ...policy, timeoutMs: +e.target.value })} />
              </Field>
              <Button variant="primary" onClick={() => void savePolicy(policy)}>
                {tr('保存', 'Save')}
              </Button>
              {policy.prod && (
                <Button disabled={policy.readOnly} onClick={() => void savePolicy(policy.until > Date.now() ? 'revoke' : 'grant')}>
                  {policy.until > Date.now() ? tr('撤销授权', 'Revoke') : tr('临时授权写入 5 分钟', 'Allow writes for 5 min')}
                </Button>
              )}
              <p>
                {tr(
                  '应用内防误操作。权限请通过数据库账号控制。影响行数保护依赖事务表，适用于编辑器中的 DML。',
                  'App guardrails. Enforce privileges on the database. Row limits require transactional tables and apply to editor DML.'
                )}
              </p>
            </Panel>
          )}
          {page === 'monitor' && <Monitor c={c} open={open} />}
          {page === 'builder' && meta && (
            <>
              <Panel>
                <div className="grid max-h-40 grid-cols-3 gap-2 overflow-auto">
                  {meta.columns.map((f) => (
                    <Checkbox
                      key={f.name}
                      checked={cols.includes(f.name)}
                      label={f.name}
                      onChange={(yes) => setCols(yes ? [...cols, f.name] : cols.filter((k) => k !== f.name))}
                    />
                  ))}
                </div>
                {meta.foreignKeys.length > 0 && (
                  <Select value={join} onChange={(e) => setJoin(e.target.value)}>
                    <option value="">JOIN</option>
                    {meta.foreignKeys.map((f) => (
                      <option key={f.name}>
                        {'LEFT JOIN ' +
                          field(f.refTable) +
                          ' ON ' +
                          f.columns
                            .map((col, i) => source + '.' + field(col) + ' = ' + field(f.refTable) + '.' + field(f.refColumns[i]))
                            .join(' AND ')}
                      </option>
                    ))}
                  </Select>
                )}
                <div className="flex gap-2">
                  <Select value={where} onChange={(e) => setWhere(e.target.value)}>
                    <option value="">WHERE</option>
                    {options}
                  </Select>
                  <Select value={op} onChange={(e) => setOp(e.target.value)}>
                    {['=', '!=', '>', '>=', '<', '<=', 'LIKE', 'IS NULL', 'IS NOT NULL'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                  <Input disabled={op.includes('NULL')} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" />
                </div>
                <div className="flex items-center gap-2">
                  <Select value={order} onChange={(e) => setOrder(e.target.value)}>
                    <option value="">ORDER BY</option>
                    {options}
                  </Select>
                  <Select value={direction} onChange={(e) => setDirection(e.target.value)}>
                    <option>ASC</option>
                    <option>DESC</option>
                  </Select>
                  LIMIT
                  <Input value={limit} type="number" min="1" onChange={(e) => setLimit(Math.max(1, Math.floor(+e.target.value)))} />
                </div>
              </Panel>
              {preview(query, 'select.sql', true)}
            </>
          )}
          {page === 'code' && meta && (
            <>
              <div className="flex gap-2">
                <Select value={format} onChange={(e) => setFormat(e.target.value)}>
                  {[
                    'TypeScript',
                    'Go',
                    'Python',
                    'Kotlin',
                    'Lombok',
                    'JavaBean',
                    'Record',
                    'Entity',
                    'Swagger VO',
                    'MyBatis',
                    'Mapper XML',
                    'MyBatis-Plus',
                    'Plus Entity',
                    'Plus Service',
                    'Service',
                    'Spring Boot',
                    'SQL',
                    'Custom'
                  ].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </Select>
                <Input placeholder="Java package" value={pack} onChange={(e) => setPack(e.target.value)} />
              </div>
              {format === 'Custom' && (
                <>
                  <p>{'{class}  {table}  {columns}  {fields}'}</p>
                  <Textarea
                    value={template}
                    onChange={(e) => {
                      setTemplate(e.target.value)
                      store('db.template', e.target.value)
                    }}
                  />
                </>
              )}
              {preview(
                generate(meta, format, d, pack, template),
                table +
                  '.' +
                  ((
                    { TypeScript: 'ts', 'Mapper XML': 'xml', Go: 'go', Python: 'py', Kotlin: 'kt', SQL: 'sql', Custom: 'txt' } as Record<
                      string,
                      string
                    >
                  )[format] || 'java'),
                format === 'SQL'
              )}
            </>
          )}
          {page === 'mock' && meta && (
            <>
              <Field label={tr('模拟行数 1–500 · 请检查外键、唯一性和约束', 'Rows 1–500 · Review foreign keys, uniqueness and constraints')}>
                <Input type="number" value={count} onChange={(e) => setCount(Math.min(500, Math.max(1, +e.target.value)))} />
              </Field>
              {meta.columns.some((f) => !f.autoIncrement) && preview(mock(meta, d, count), table + '.sql', true)}
            </>
          )}
          {page === 'docs' && (
            <>
              <p>{tr('默认导出当前表，可多选', 'Current table by default, or select multiple tables')}</p>
              <div className="grid max-h-36 grid-cols-3 gap-2 overflow-auto">
                {tables.map((t) => (
                  <Checkbox
                    key={t}
                    label={t}
                    checked={docs.includes(t)}
                    onChange={(yes) => setDocs(yes ? [...docs, t] : docs.filter((x) => x !== t))}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setDocs(docs.length ? [] : tables)}>{docs.length ? tr('清空', 'Clear') : tr('全选', 'All')}</Button>
                <Button onClick={() => setModal('er')}>ER</Button>
                {['Markdown', 'HTML', 'Excel', 'Word'].map((v) => (
                  <Button
                    disabled={busy || !table}
                    key={v}
                    onClick={() =>
                      void run(async () => {
                        const list: TableStructure[] = []
                        for (const t of docs.length ? docs : [table]) list.push(await structure(c, { table: t, schema }))
                        const office = v === 'Word' || v === 'Excel'
                        setText(
                          dictionary(list, 'Markdown') +
                            '\n\n' +
                            tr('缺少注释', 'Missing comments') +
                            '\n' +
                            list.flatMap((t) => t.columns.filter((f) => !f.comment).map((f) => t.table + '.' + f.name)).join(', ')
                        )
                        if (office) {
                          const { officeDictionary } = await import('@shared/officeDictionary')
                          const bytes = officeDictionary(list, v === 'Word')
                          const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
                          const a = document.createElement('a')
                          a.download = v === 'Word' ? 'dictionary.docx' : 'dictionary.xlsx'
                          a.href = url
                          a.click()
                          setTimeout(() => URL.revokeObjectURL(url), 2000)
                        } else downloadText(v === 'Markdown' ? 'dictionary.md' : 'dictionary.html', dictionary(list, v))
                      })
                    }
                  >
                    {v}
                  </Button>
                ))}
              </div>
              {text && <pre>{text}</pre>}
            </>
          )}
          {page === 'versions' && (
            <>
              <Panel>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="V001__add_column" />
                <pre>{full}</pre>
                <Button
                  disabled={!title.trim() || !full.trim()}
                  onClick={() => {
                    const next = [{ id: crypto.randomUUID(), title, sql: full, time: Date.now() }, ...scripts]
                    if (!store(scope, next)) return fail('Storage full')
                    setScripts(next)
                    setTitle('')
                  }}
                >
                  {tr('保存当前脚本版本', 'Snapshot editor script')}
                </Button>{' '}
                <Button onClick={() => setModal('schema')}>{tr('对比结构', 'Compare schemas')}</Button>
              </Panel>
              {scripts.map((s) => (
                <Panel key={s.id}>
                  <div className="flex items-center gap-2">
                    {s.title} · {fmtTime(s.time)}
                    <Button onClick={() => open(s.sql)}>{tr('打开', 'Open')}</Button>
                    <Button
                      onClick={() =>
                        setText(
                          s.sql
                            .split('\n')
                            .map((line, i) => (line === full.split('\n')[i] ? '  ' + line : '- ' + line + '\n+ ' + (full.split('\n')[i] || '')))
                            .concat(
                              full
                                .split('\n')
                                .slice(s.sql.split('\n').length)
                                .map((l) => '+ ' + l)
                            )
                            .join('\n')
                        )
                      }
                    >
                      {tr('对比当前', 'Diff current')}
                    </Button>
                    <Button onClick={() => downloadText(s.title + '.sql', s.sql)}>{tr('导出', 'Export')}</Button>
                  </div>
                </Panel>
              ))}
              {text && <pre>{text}</pre>}
            </>
          )}
          {page === 'compare' && meta && (
            <>
              <Panel>
                <p>
                  {tr(
                    '同名表按唯一列对比，每侧最多 5000 行。同步草稿只插入目标缺失的记录、更新变化的字段，不删除行。',
                    'Compare same-name tables by a unique key, up to 5000 rows per side. Draft inserts and updates only.'
                  )}
                </p>
                <div className="flex gap-2">
                  <Select
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value)
                      setText('')
                    }}
                  >
                    <option value="">{tr('目标连接', 'Target')}</option>
                    {app.connections
                      .filter((a) => DB_KINDS.includes(a.kind as DbDialect))
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} · {app.envOf(a.environmentId)?.name}
                        </option>
                      ))}
                  </Select>
                  <Input
                    value={db}
                    placeholder={tr('目标库', 'Target DB')}
                    onChange={(e) => {
                      setDb(e.target.value)
                      setText('')
                    }}
                  />
                  <Select
                    value={pk}
                    onChange={(e) => {
                      setPk(e.target.value)
                      setText('')
                    }}
                  >
                    <option value="">Key</option>
                    {options}
                  </Select>
                </div>
                <Button
                  disabled={!target || !pk || busy}
                  onClick={() =>
                    void run(async () => {
                      const to = app.connOf(target)!.kind as DbDialect
                      const fetchRows = (connectionId: string, database?: string) =>
                        api.db.tableData({ connectionId, database, schema, table, page: 0, pageSize: 5000, filters: [] })
                      const [a, b] = await Promise.all([fetchRows(id, database), fetchRows(target, db || undefined)])
                      if ([a, b].some((r) => r.total == null || r.total > r.rows.length))
                        throw Error(tr('数据未完整加载，已停止同步', 'Cannot sync incomplete data'))
                      const changes = compareRows(b.rows, a.rows, pk)
                      const names = a.columns.map((f) => f.name)
                      const dest = reference({ table, schema }, to)
                      const cells = [...a.rows, ...b.rows].flatMap((row) => Object.values(row))
                      const exact = cells.every(
                        (v) =>
                          v == null ||
                          typeof v === 'boolean' ||
                          (typeof v === 'string' && !/^<BLOB |^0x[0-9a-f]+$/i.test(v)) ||
                          (typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)))
                      )
                      const safe =
                        exact && b.primaryKeys.length === 1 && b.primaryKeys[0] === pk && names.every((k) => b.columns.some((f) => f.name === k))
                      const script = safe
                        ? changes
                            .flatMap((change) => {
                              const { before, after } = change
                              if (!after) return []
                              if (!before) return [copyGrid('INSERT', [after], names, to, dest)]
                              const changed = names.filter((k) => k !== pk && JSON.stringify(after[k]) !== JSON.stringify(before[k]))
                              if (!changed.length) return []
                              const guard = [pk, ...changed]
                                .map((k) => ident(k, to) + (before[k] == null ? ' IS NULL' : ' = ' + literal(before[k], to)))
                                .join(' AND ')
                              return [
                                'UPDATE ' +
                                  dest +
                                  ' SET ' +
                                  changed.map((k) => ident(k, to) + ' = ' + literal(after[k], to)).join(', ') +
                                  ' WHERE ' +
                                  guard +
                                  ';'
                              ]
                            })
                            .join('\n')
                        : ''
                      setText(JSON.stringify({ summary: changes.length, changes, script, safe }))
                    })
                  }
                >
                  {tr('开始对比', 'Compare')}
                </Button>{' '}
                <Button onClick={() => setModal('transfer')}>{tr('整表迁移', 'Transfer table')}</Button>
              </Panel>
              {text &&
                (() => {
                  const diff = JSON.parse(text)
                  return (
                    <>
                      <p>
                        Δ {diff.summary}{' '}
                        {!diff.safe &&
                          tr('仅预览，目标需要单列主键和兼容字段', 'Preview only. Target needs a single primary key and compatible columns.')}
                      </p>
                      <div className="h-44">
                        <DataGrid columns={['key', 'change', 'before', 'after']} rows={diff.changes} />
                      </div>
                      {diff.script && (
                        <>
                          <Button onClick={() => open(diff.script, target, db || '')}>
                            {tr('打开目标库同步草稿', 'Open target SQL draft')}
                          </Button>
                          <pre>{diff.script}</pre>
                        </>
                      )}
                    </>
                  )
                })()}
            </>
          )}
          {page === 'jobs' && (
            <>
              <Panel>
                <p>
                  {tr(
                    '仅在应用运行时执行简单 SELECT。SQL 明文保存在本机，失败自动暂停。请使用只读账号。',
                    'Simple SELECT while the app runs. SQL is stored locally in plain text. Errors pause the job. Use a read-only account.'
                  )}
                </p>
                <pre>{sql}</pre>
                <div className="flex items-center gap-2">
                  <Input type="number" min="1" className="max-w-24" value={minutes} onChange={(e) => setMinutes(+e.target.value)} /> min{' '}
                  <Button disabled={busy || !sql.trim()} onClick={() => void queue({ add: sql, database, minutes })}>
                    {tr('确认创建并启用', 'Create and enable')}
                  </Button>
                  <Button onClick={() => void queue()}>↻</Button>
                </div>
              </Panel>
              {jobs.map((j) => (
                <Panel key={j.id}>
                  <p>
                    {j.database} · {j.minutes} min · {j.enabled ? fmtTime(j.next) : '⏸'}
                  </p>
                  <div className="truncate font-mono">{j.sql}</div>
                  <p>{j.last}</p>
                  {j.sample && (
                    <Button onClick={() => downloadText('query-report.json', j.sample!, 'application/json')}>
                      {tr('下载最近结果', 'Download last report')}
                    </Button>
                  )}
                  <Button onClick={() => void queue({ toggle: j.id })}>{j.enabled ? 'Ⅱ' : '▶'}</Button>
                  <Button onClick={() => void queue({ remove: j.id })}>{tr('删除', 'Delete')}</Button>
                </Panel>
              ))}
            </>
          )}
          {page === 'semantic' && (
            <Panel>
              <p>
                {tr(
                  '维护字段别名、枚举、业务术语和逻辑外键。检索时可预览 Text2SQL 将使用的上下文。',
                  'Maintain aliases, enums, business terms and logical foreign keys. Preview the context for Text2SQL.'
                )}
              </p>
              <Button onClick={() => setModal('semantic')}>{tr('维护知识库', 'Edit knowledge')}</Button>
              <Input value={title} placeholder={tr('输入业务问题', 'Ask a business question')} onChange={(e) => setTitle(e.target.value)} />
              <Button onClick={() => void run(async () => setText((await api.db.schemaContext(id, database, title)).text))}>
                {tr('本地检索', 'Search locally')}
              </Button>
              <Button
                onClick={() => {
                  app.openTab({ type: 'text2sql', title: 'Text2SQL', params: { connectionId: id, database } })
                  close()
                }}
              >
                Text2SQL →
              </Button>
              {text && <pre>{text}</pre>}
            </Panel>
          )}
        </section>
      </div>
      {modal === 'semantic' && <SemanticLayerModal open connectionId={id} database={database} onClose={() => setModal('')} />}
      {modal === 'er' && <ErDiagramModal open connectionId={id} database={database} schema={schema} onClose={() => setModal('')} />}
      {modal === 'schema' && <SchemaCompareModal open defaultConnectionId={id} onClose={() => setModal('')} />}
      {modal === 'transfer' && <TransferDataModal open source={{ connectionId: id, database, schema, table }} onClose={() => setModal('')} />}
    </Modal>
  )
}
