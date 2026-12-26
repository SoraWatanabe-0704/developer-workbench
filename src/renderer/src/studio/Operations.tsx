import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceTab } from '@shared/types'
import { mask } from '@shared/studio'
import { useApp } from '../store/appStore'
import { api } from '../lib/utils'
import { aiDraft, download, inspect, pretty, studio, useScope, useField, useDraft, error } from './state'
import { useAction } from './Manage'
import Runner from './worker?worker'
const linux =
  'LC_ALL=C; export LC_ALL; uptime; top -bn1 | head -5; cat /proc/loadavg; free -m; df -h /; cat /proc/net/dev; ps -eo pid,comm,%cpu,%mem --sort=-%cpu | head -16; command -v jps >/dev/null && jps || true'
export function Operations({ tab }: { tab: WorkspaceTab }) {
  const page = tab.params.path,
    es = page === 'es',
    logs = page === 'logs',
    batch = page === 'batch',
    redis = page === 'redis'
  const { connections } = useScope()
  const draft = useDraft(tab)
  const all = useApp((s) => s.connections)
  const kind = es ? 'elasticsearch' : redis ? 'redis' : 'ssh'
  const [id, choose] = useField(
    'connection',
    all.find((c) => c.id === tab.params.title && c.kind === kind)?.id || connections.find((c) => c.kind === kind)?.id || ''
  )
  const [other, target] = useField('other', ''),
    [group, setGroup] = useField('group', ''),
    [ttl, expire] = useField('ttl', 3600)
  const [picked, pick] = useField<string[]>('picked', [])
  const [text, set] = useField('text', draft?.text ?? (batch ? 'uptime' : es ? 'logs-*' : '')),
    [q, query] = useField('q', ''),
    [level, filter] = useField('level', ''),
    [mins, range] = useField('mins', 15)
  const [regex, pattern] = useField('regex', ''),
    [matched, hits] = useState(''),
    [follow, watch] = useState(false)
  const [samples, sample] = useField<number[]>('samples', []),
    [threshold, alert] = useField('threshold', 85)
  const { go, busy, out, set: show } = useAction(true)
  const stop = useRef(false)
  useEffect(
    () => () => {
      stop.current = true
    },
    []
  )
  const output = useRef<HTMLPreElement>(null)
  const lines = text.split('\n').filter(Boolean)
  const options = all
    .filter((c) => c.kind === kind && (connections.some((x) => x.id === c.id) || c.id === id))
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
  const confirm = useApp((s) => s.confirm)
  useEffect(() => {
    if (!logs || !follow) return
    let alive = true,
      timer: number,
      history = ''
    const files = lines.slice(0, 8)
    const offsets = new Map<string, { pos: number; mtime: number | null }>()
    async function poll() {
      try {
        for (const path of files) {
          if (!alive) return
          const stat = await api.sftp.stat(id, path),
            last = offsets.get(path)
          if (last && last.pos === stat.size && last.mtime === stat.mtime) continue
          const start = last && last.pos < stat.size ? last.pos : Math.max(0, stat.size - 65536)
          const chunk = await api.sftp.readFile(id, path, start, 65536)
          if (chunk.binary) throw Error('二进制文件')
          offsets.set(path, { pos: chunk.offset + chunk.length, mtime: chunk.mtime })
          history = (
            history +
            (last && start !== last.pos ? '\n↻ ' + path + '\n' : '') +
            (files.length > 1 ? '\n── ' + path + ' ──\n' : '') +
            chunk.content
          ).slice(-300000)
        }
        if (alive) {
          show(mask(history))
          timer = window.setTimeout(poll, 1800)
        }
      } catch (e) {
        if (alive) {
          error(e)
          watch(false)
        }
      }
    }
    void poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [follow, text, id])
  const visible = out
    .split(/\n(?=\S)(?!Caused by:)/)
    .filter((s) => s.toLowerCase().includes(q.toLowerCase()) && s.toUpperCase().includes(level))
    .join('\n')
  useEffect(() => {
    if (follow && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [visible, follow])
  useEffect(() => {
    if (!regex) {
      hits('')
      return
    }
    const w = new Runner()
    const t = setTimeout(() => {
      w.terminate()
      hits('Regex timeout')
    }, 2500)
    w.onmessage = (e) => {
      clearTimeout(t)
      hits(e.data.error || e.data.value)
    }
    w.postMessage(['Regex', visible, regex])
    return () => {
      clearTimeout(t)
      w.terminate()
    }
  }, [regex, visible])
  async function execute() {
    if (batch) {
      stop.current = false
      if (
        !(await confirm({
          title: '批量执行 SSH？',
          message: text,
          details: connections.filter((c) => picked.includes(c.id)).map((c) => c.name)
        }))
      )
        return
      const report = []
      for (const cid of picked) {
        if (stop.current) break
        try {
          const res = await api.ssh.exec(cid, text, true, false)
          report.push({ name: all.find((c) => c.id === cid)?.name, ...res })
        } catch (e) {
          report.push({ id: cid, error: String(e) })
        }
        show(mask(pretty(report)))
      }
      return
    }
    if (es) {
      const data = await api.es.searchDocs(
        id,
        text,
        {
          query: {
            bool: {
              must: q ? [{ multi_match: { query: q, fields: ['message', 'traceId', 'trace.id', 'log.level'] } }] : [],
              filter: [{ range: { '@timestamp': { gte: 'now-' + Math.max(1, Math.floor(mins)) + 'm' } } }]
            }
          },
          sort: [{ '@timestamp': 'desc' }]
        },
        1,
        200
      )
      return mask(data.hits.map((h) => JSON.stringify(h._source)).join('\n'))
    }
    const res = await api.ssh.exec(id, linux, true, false)
    const mem = res.stdout.match(/Mem:\s+(\d+)\s+(\d+)/)
    if (mem) {
      const percent = Math.round((+mem[2] * 100) / +mem[1])
      sample((prev) => [...prev, percent].slice(-60))
      if (percent >= threshold) useApp.getState().toast('warning', 'RAM ' + percent + '%')
    }
    return mask(res.stdout + res.stderr)
  }
  async function redisAction(action: string) {
    const key = lines[0]
    if (!key) throw Error('请输入 Key')
    const source = all.find((c) => c.id === id),
      dest = all.find((c) => c.id === other)
    const prod = (cid?: string | null) =>
      useApp.getState().environments.some((e) => e.id === cid && (e.isProduction || e.type === 'production'))
    if (action === 'TTL') {
      if (!Number.isInteger(ttl) || ttl < 1 || lines.length > 100) throw Error('TTL 需为正整数，最多 100 个 Key')
      if (
        !(await confirm({
          title: '批量设置 TTL · ' + source?.name,
          message: ttl + ' s',
          details: lines,
          requireText: prod(source?.environmentId) ? source?.name : undefined
        }))
      )
        return
      const done = []
      for (const k of lines) {
        await api.redis.setTtl(id, k, ttl)
        done.push(k)
        show(pretty(done))
      }
      return
    }
    if (action === 'Compare' || action === 'Copy') {
      if (!dest || other === id) throw Error('请选择不同的目标连接')
      const src = await api.redis.getKey(id, key)
      if (action === 'Compare') {
        const dst = await api.redis.getKey(other, key)
        studio('compare', pretty(src.value), undefined, { right: pretty(dst.value) })
        return
      }
      if (prod(dest.environmentId) || src.value.kind !== 'string' || src.truncated || src.ttl === 0)
        throw Error('仅支持完整字符串复制到非生产环境')
      await api.redis.copyString(id, other, key)
      return 'OK'
    }
    if (!/^[\w:./-]+$/.test(key) || (action === 'Create group' && !/^[\w.-]+$/.test(group))) throw Error('请输入有效 Key / 消费组')
    if (action === 'Create group' && !(await confirm({ title: '创建 Stream 消费组？', message: key + ' → ' + group }))) return
    const command =
      action === 'Groups'
        ? 'XINFO GROUPS ' + key
        : action === 'Memory'
          ? 'MEMORY USAGE ' + key
          : 'XGROUP CREATE ' + key + ' ' + group + ' $'
    const res = await api.redis.executeCommand(id, command, true)
    return mask(res.formatted || res.error || '')
  }
  return (
    <>
      <div className="row">
        {batch ? (
          connections
            .filter((c) => c.kind === 'ssh')
            .map((c) => (
              <button
                key={c.id}
                aria-pressed={picked.includes(c.id)}
                onClick={() => pick(picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id])}
              >
                {c.name}
              </button>
            ))
        ) : (
          <select
            value={id}
            disabled={busy || follow}
            onChange={(e) => {
              choose(e.target.value)
              show('')
              sample([])
            }}
          >
            <option value="">Connection</option>
            {options}
          </select>
        )}
        {es && (
          <>
            <input value={text} onChange={(e) => set(e.target.value)} />
            <input type="number" value={mins} onChange={(e) => range(+e.target.value)} />
            min
          </>
        )}
        {page === 'monitor' && (
          <>
            <span>Linux · RAM 告警 %</span>
            <input type="number" value={threshold} onChange={(e) => alert(+e.target.value)} />
          </>
        )}
        {!redis && !logs && (
          <button className="action" disabled={busy || (batch ? !picked.length : !id)} onClick={() => void go(execute)}>
            {es ? '搜索' : batch ? '执行' : '采样'}
          </button>
        )}
        {batch && busy && <button onClick={() => (stop.current = true)}>停止后续</button>}
        {logs && (
          <button className="action" disabled={!id || !text} onClick={() => watch(!follow)}>
            {follow ? '暂停' : '跟随'}
          </button>
        )}
      </div>
      {(batch || logs || redis) && (
        <textarea
          disabled={follow || busy}
          placeholder={logs ? '远程路径，每行一个，最多 8 个' : redis ? 'Key · 批量 TTL 每行一个' : 'Shell'}
          value={text}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {redis && (
        <div className="row">
          <select value={other} onChange={(e) => target(e.target.value)}>
            <option value="">目标 Redis</option>
            {all
              .filter((c) => c.kind === 'redis')
              .map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <input type="number" title="TTL" value={ttl} onChange={(e) => expire(+e.target.value)} />
          <input placeholder="Stream group" value={group} onChange={(e) => setGroup(e.target.value)} />
          {['Compare', 'Copy', 'TTL', 'Memory', 'Groups', 'Create group'].map((a) => (
            <button key={a} disabled={busy || !id} onClick={() => void go(() => redisAction(a))}>
              {a}
            </button>
          ))}
        </div>
      )}
      {samples.length > 0 && (
        <section>
          RAM · {samples.at(-1)}%
          <div className="flex h-24 items-end gap-1">
            {samples.map((n, i) => (
              <span
                key={i}
                className={'w-4 rounded-t ' + (n >= threshold ? 'bg-red-500' : 'bg-primary')}
                style={{ height: n + '%' }}
                title={n + '%'}
              />
            ))}
          </div>
        </section>
      )}
      <div className="row">
        <input value={q} onChange={(e) => query(e.target.value)} placeholder="Text / TraceId" />
        <select value={level} onChange={(e) => filter(e.target.value)}>
          <option value="">Level</option>
          {['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input placeholder="Regex" value={regex} onChange={(e) => pattern(e.target.value)} />
        <button onClick={() => download('logs.txt', visible)}>↓</button>
        <button onClick={() => inspect(visible)}>JSON</button>
        <AiAction size="xs" onClick={() => aiDraft('分析以下输出\n' + visible)}>
          {aiText('AI.output')}
        </AiAction>
      </div>
      {matched && <pre>{matched}</pre>}
      <pre ref={output}>{visible}</pre>
    </>
  )
}
