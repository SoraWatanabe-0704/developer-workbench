import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useEffect, useState, useRef } from 'react'
import type { ApiCollection, ApiItem, ApiRequestConfig } from '@shared/types'
import { expand, mask, type Rule } from '@shared/studio'
import { api } from '../lib/utils'
import { useApp } from '../store/appStore'
import { useField, aiDraft, download, error, inspect, pretty, run, studio, useScope, useStudio } from './state'
import { read, delta } from './transforms'
import { useAction } from './Manage'
import { tr } from '../lib/dbText'
const seed: Rule[] = [{ method: 'GET', path: '/ping', status: 200, delay: 50, query: {}, body: { ok: true, id: '{{uuid}}', time: '{{now}}' } }]
interface Step {
  id: string
  name: string
  status: number
  extract: Record<string, string>
}
export function Http({ page, tabId }: { page: string; tabId: string }) {
  const { p, env: scopeEnv } = useScope()
  const [cols, setCols] = useState<ApiCollection[]>([]),
    [col, setCol] = useField(tabId, 'col', '')
  const [items, requests] = useField<ApiItem[]>(tabId, 'items', [])
  const proxy = page === 'proxy',
    server = proxy || page === 'mock',
    docs = page === 'openapi'
  const [text, set] = useField(tabId, 'text', server ? pretty(proxy ? [] : seed) : ''),
    [port, listen] = useField(tabId, 'port', proxy ? 9080 : 9081),
    [url, base] = useField(tabId, 'url', '')
  const [id, track] = useField(tabId, 'job', ''),
    [q, search] = useState('')
  const { out, go, busy, set: show } = useAction()
  const stop = useRef(false)
  useEffect(
    () => () => {
      stop.current = true
    },
    []
  )
  useEffect(() => {
    void api.api.listCollections().then(setCols).catch(error)
  }, [])
  useEffect(() => {
    if (!id) return
    const refresh = async () => {
      const data = await run<import('@shared/studio').Snapshot>({ type: 'status' })
      if (!data.jobs.find((j) => j.id === id)?.stop) track('')
      show(await run({ type: 'read', id }))
    }
    const timer = setInterval(() => void refresh().catch(error), 1500)
    return () => clearInterval(timer)
  }, [id])
  async function load(cid: string) {
    const rows = (await api.api.listItems(cid)).filter((r) => r.type === 'request')
    requests(rows)
    if (docs) set(await api.api.generateOpenApi(cid))
    else if (server)
      set(
        pretty(
          rows.map((r) => {
            const cfg = r.data as ApiRequestConfig
            return { ...seed[0], method: cfg.method, path: cfg.url.replace(/^(?:https?:\/\/[^/]+|\{\{[^}]+\}\})/, '').split('?')[0] || '/' }
          })
        )
      )
    else set(pretty(rows.map((r) => ({ name: r.name, id: r.id, status: 200, extract: {} }))))
  }
  async function scenario() {
    stop.current = false
    const steps: Step[] = JSON.parse(text)
    if (!Array.isArray(steps) || !steps.length) throw Error('请先选择集合')
    const env = p?.apiEnvs?.[scopeEnv] || (await api.api.getActiveEnv())
    const envs = await api.api.listEnvironments()
    const collection = cols.find((c) => c.id === col)
    const order = steps.map((s) => {
      const item = items.find((i) => i.id === s.id)
      if (!item) throw Error('请求已失效')
      return item
    })
    if (
      !(await useApp.getState().confirm({
        title: '按顺序执行请求及脚本？',
        message: envs.find((e) => e.id === env)?.name || '—',
        details: order.map((i) => {
          const c = i.data as ApiRequestConfig
          return c.method + ' ' + mask(c.url)
        }),
        requireCheck: envs.find((e) => e.id === env)?.isProduction ? '已核对生产环境请求' : undefined
      }))
    )
      return
    const vars: Record<string, string> = { ...p?.variables }
    const report = []
    for (const [index, s] of steps.entries()) {
      if (stop.current) break
      const request = JSON.parse(JSON.stringify(order[index].data, (_, v) => (typeof v === 'string' ? expand(v, vars) : v))) as ApiRequestConfig
      const r = await api.api.send({
        request,
        collectionId: col,
        environmentId: env,
        requestId: s.id,
        inheritedAuth: collection?.auth,
        collectionVariables: collection?.variables,
        recipeName: s.name
      })
      const row = {
        name: s.name,
        ms: r.durationMs,
        status: r.status,
        passed: r.status === s.status && r.tests.every((t) => t.passed),
        tests: r.tests,
        error: r.error
      }
      report.push(row)
      show(mask(pretty(report)))
      if (!row.passed) break
      for (const [k, path] of Object.entries(s.extract || {})) {
        const values = read(r.bodyText, path) as unknown[]
        if (!values.length) throw Error('未匹配 ' + path)
        vars[k] = String(values[0])
      }
    }
    return mask(pretty(report))
  }
  return (
    <>
      <div className="row">
        <select
          value={col}
          onChange={(e) => {
            const id = e.target.value
            setCol(id)
            void go(() => load(id))
          }}
          disabled={busy || !!id}
        >
          <option value="" disabled>
            {tr('从集合生成', 'From collection')}
          </option>
          {cols
            .filter((c) => !p || p.collections.includes(c.id))
            .map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        {server ? (
          <>
            <span>127.0.0.1</span>
            <input type="number" value={port} disabled={!!id} onChange={(e) => listen(+e.target.value)} />
            {proxy && <input placeholder="https://api.example.com" value={url} disabled={!!id} onChange={(e) => base(e.target.value)} />}
            <button
              className="action"
              disabled={busy}
              onClick={() =>
                void go(async () => {
                  if (id) {
                    await run({ type: 'stop', id })
                    track('')
                  } else {
                    track(await run({ type: proxy ? 'proxy' : 'mock', port, url, rules: JSON.parse(text) }))
                    show('')
                  }
                })
              }
            >
              {id ? '停止' : '启动'}
            </button>
            <button onClick={() => studio('tasks')}>后台任务</button>
          </>
        ) : docs ? (
          <>
            <input value={q} placeholder="Search" onChange={(e) => search(e.target.value)} />
            <button onClick={() => download('openapi.json', mask(text))}>JSON ↓</button>
            <button onClick={() => studio('compare', text)}>Diff</button>
          </>
        ) : (
          <>
            <button className="action" disabled={busy} onClick={() => void go(scenario)}>
              运行场景
            </button>
            <button onClick={() => (stop.current = true)}>本步后停止</button>
          </>
        )}
      </div>
      {docs ? (
        <section>
          {items
            .filter((i) => (i.name + (i.data as ApiRequestConfig).url).toLowerCase().includes(q.toLowerCase()))
            .map((i) => (
              <div className="row" key={i.id}>
                <b>{(i.data as ApiRequestConfig).method}</b>
                <button
                  onClick={() => useApp.getState().openTab({ type: 'api', title: i.name, params: { requestId: i.id, collectionId: col } })}
                >
                  {i.name}
                </button>
                <code>{mask((i.data as ApiRequestConfig).url)}</code>
              </div>
            ))}
          <pre>{mask(text)}</pre>
        </section>
      ) : (
        <>
          <p>
            {server
              ? '规则按顺序匹配 method、path、query 和 contains。响应可用 {{uuid}}、{{now}}、{{查询参数}}。' +
                (proxy ? ' 未匹配请求转发至固定目标。' : '')
              : '按数组顺序执行。extract 示例 {"userId":"$.id"}，下一步使用 {{userId}}。状态或断言失败时停止。'}
          </p>
          <textarea value={text} disabled={busy || !!id} onChange={(e) => set(e.target.value)} spellCheck={false} />
          <button onClick={() => studio('clips', text)}>保存为片段</button>
        </>
      )}
      {out && (
        <>
          <button onClick={() => download('result.txt', out)}>↓</button>
          <pre>{out}</pre>
        </>
      )}
    </>
  )
}
const routes: Record<string, Record<string, string>> = {
  rabbit: {
    Overview: '/api/overview',
    Queues: '/api/queues',
    Exchanges: '/api/exchanges',
    Bindings: '/api/bindings',
    Consumers: '/api/consumers'
  },
  rocket: {
    Cluster: '/cluster/list.query',
    Topics: '/topic/list.query',
    Consumers: '/consumer/groupList.query',
    Brokers: '/cluster/brokerServerList.query'
  },
  nacos: {
    Namespaces: '/v1/console/namespaces',
    Config: '/v1/cs/configs',
    History: '/v1/cs/history',
    Services: '/v1/ns/service/list',
    Instances: '/v1/ns/instance/list'
  }
}
export function Middleware({ page }: { page: string }) {
  const nacos = page === 'nacos',
    rabbit = page === 'rabbit'
  const [url, base] = useState(nacos ? 'http://127.0.0.1:8848/nacos' : rabbit ? 'http://127.0.0.1:15672' : 'http://127.0.0.1:8080')
  const [auth, token] = useState(''),
    [ns, namespace] = useState(''),
    [group, setGroup] = useState('DEFAULT_GROUP'),
    [key, name] = useState(''),
    [draft, set] = useState(''),
    [old, original] = useState(''),
    [q, search] = useState('')
  const { out, go, busy } = useAction()
  const [source, sourceOf] = useState('')
  const [rows, table] = useState<Record<string, string>[]>([])
  const [vhost, host] = useState('/')
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 10)
  const [visible, reveal] = useState(false)
  const params = () => ({ tenant: ns, group, dataId: key })
  const request = async (kind: string, publish = false) => {
    table([])
    const path =
      kind === 'Queue'
        ? '/api/queues/' + encodeURIComponent(vhost) + '/' + encodeURIComponent(key)
        : kind === 'TopicStats'
          ? '/topic/stats.query'
          : routes[page][kind]
    const query =
      kind === 'TopicStats'
        ? { topic: key }
        : kind === 'Services'
          ? { pageNo: '1', pageSize: '100', namespaceId: ns, groupName: group }
          : kind === 'Instances'
            ? { namespaceId: ns, groupName: group, serviceName: key }
            : kind === 'History'
              ? { ...params(), pageNo: '1', pageSize: '50', search: 'accurate' }
              : kind === 'Config'
                ? params()
                : {}
    const dest = url.replace(/\/$/, '') + path
    const post = async (write: boolean) =>
      run({
        type: 'request',
        url: dest + (write ? '' : '?' + new URLSearchParams(query as Record<string, string>)),
        method: write ? 'POST' : 'GET',
        headers: { ...(auth ? { Authorization: auth } : {}), ...(write ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
        body: write ? new URLSearchParams({ ...params(), content: draft }).toString() : undefined
      })
    if (publish) {
      if (source !== dest + pretty(params()) || !key || old === draft) throw Error('请读取当前配置后修改')
      if (
        !(await useApp.getState().confirm({
          title: '发布 Nacos 配置？',
          message: dest + ' ' + ns + ' ' + group,
          requireText: key,
          details: [mask(delta(old, draft)).slice(0, 3000)]
        }))
      )
        return
      if ((await post(false)) !== old) throw Error('远端已变化，请重新读取')
      if ((await post(true)).trim() !== 'true') throw Error('发布失败')
      original(draft)
      return 'OK'
    }
    const data = await post(false)
    if (kind === 'Config') {
      set(data)
      original(data)
      sourceOf(dest + pretty(params()))
      return mask(data)
    }
    try {
      const v = JSON.parse(data)
      const list = Array.isArray(v) ? v : Array.isArray(v?.data) ? v.data : v?.data?.topicList || v?.pageItems || v?.hosts
      if (Array.isArray(list)) {
        const names =
          kind === 'Bindings'
            ? ['source', 'routing_key', 'destination', 'destination_type', 'vhost']
            : kind === 'Queues'
              ? ['name', 'vhost', 'state', 'messages', 'messages_ready', 'messages_unacknowledged', 'consumers']
              : null
        table(
          list.slice(0, 500).map((item) => {
            if (!item || typeof item !== 'object') return { name: String(item) }
            return Object.fromEntries(
              (
                names ||
                Object.keys(item)
                  .filter((k) => typeof item[k] !== 'object')
                  .slice(0, 10)
              ).map((k) => [k, /secret|password|token|cookie|content/i.test(k) ? '•••' : mask(String(item[k] ?? '—')).slice(0, 200)])
            )
          })
        )
      }
      if (kind === 'Bindings' && Array.isArray(v))
        return v
          .map((b) => (b.source || '(default)') + '  →  [' + b.routing_key + ']  →  ' + b.destination + ' · ' + b.destination_type)
          .join('\n')
      return mask(pretty(v))
    } catch {
      return mask(data)
    }
  }
  return (
    <>
      <b>{nacos ? 'Nacos v1' : rabbit ? 'RabbitMQ Management' : 'RocketMQ Dashboard'} · HTTP</b>
      <div className="row">
        <input
          value={url}
          onChange={(e) => {
            base(e.target.value)
            token('')
            sourceOf('')
          }}
        />
        <input type="password" value={auth} onChange={(e) => token(e.target.value)} placeholder="Authorization · Basic / Bearer" />
      </div>
      {nacos && (
        <div className="row">
          <input value={ns} placeholder="Namespace" onChange={(e) => namespace(e.target.value)} />
          <input value={group} onChange={(e) => setGroup(e.target.value)} />
          <input value={key} placeholder="Data ID / Service" onChange={(e) => name(e.target.value)} />
          <button onClick={() => studio('notes', pretty({ url, ns, group, key }))}>★</button>
        </div>
      )}
      <div className="row">
        {Object.keys(routes[page]).map((k) => (
          <button key={k} disabled={busy} onClick={() => void go(() => request(k))}>
            {k}
          </button>
        ))}
      </div>
      {!nacos && (
        <div className="row">
          {rabbit && <input value={vhost} onChange={(e) => host(e.target.value)} placeholder="vhost" />}
          <input placeholder={rabbit ? 'Queue' : 'Topic'} value={key} onChange={(e) => name(e.target.value)} />
          <button disabled={!key || busy} onClick={() => void go(() => request(rabbit ? 'Queue' : 'TopicStats'))}>
            详情
          </button>
        </div>
      )}
      {source && (
        <section>
          <button onClick={() => reveal(!visible)}>{visible ? '隐藏' : '显示原文并编辑'}</button>
          {visible && <textarea value={draft} onChange={(e) => set(e.target.value)} />}
          <button disabled={!visible || busy || old === draft} onClick={() => void go(() => request('Config', true))}>
            发布
          </button>
        </section>
      )}
      <div className="row">
        <input value={q} placeholder="Filter" onChange={(e) => search(e.target.value)} />
        <button onClick={() => inspect(out)}>JSON</button>
        <AiAction size="xs" onClick={() => aiDraft(out)}>{aiText('AI.ask')}</AiAction>
      </div>
      {!!rows.length && (
        <section>
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((row) => Object.values(row).join(' ').toLowerCase().includes(q.toLowerCase()))
                .map((row, i) => (
                  <tr
                    key={i}
                    onDoubleClick={() => {
                      name(row.name || row.dataId || '')
                      if (row.vhost) host(row.vhost)
                    }}
                  >
                    {columns.map((c) => (
                      <td key={c}>{row[c]}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      )}
      <pre>
        {out
          .split('\n')
          .filter((s) => s.toLowerCase().includes(q.toLowerCase()))
          .join('\n')}
      </pre>
    </>
  )
}
