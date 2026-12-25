import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useState, useEffect } from 'react'
import { type Snapshot, type Schedule, type Action, type LocalService, mask } from '@shared/studio'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { api } from '../lib/utils'
import { tr } from '../lib/dbText'
import { aiDraft, pretty, error, run, save, studio, useStudio, useScope } from './state'
import { CONNECTION_KIND_META, type AiUsageStats, type SqlJob, type PortForwardStatus } from '@shared/types'
export function useAction() {
  const [out, set] = useState(''),
    [busy, wait] = useState(false)
  async function go(fn: () => Promise<unknown>) {
    if (busy) return
    wait(true)
    try {
      const data = await fn()
      if (data !== undefined) set(pretty(data))
    } catch (e) {
      set(mask(String(e)))
      error(e)
    } finally {
      wait(false)
    }
  }
  return { out, set, go, busy }
}
export function Management({ page }: { page: string }) {
  const [sqlJobs, updateJobs] = useState<SqlJob[]>([])
  const { connections } = useScope()
  const collect = async () =>
    updateJobs((await Promise.all(connections.filter((c) => CONNECTION_KIND_META[c.kind].isDatabase).map((c) => api.db.jobs(c.id)))).flat())
  useEffect(() => {
    if (page === 'schedule') void collect().catch(error)
  }, [page, connections])
  const transfers = useStudio((s) => s.transfers)
  const [forwards, changeForwards] = useState<PortForwardStatus[]>([])
  useEffect(() => {
    if (page !== 'tasks') return
    void api.ssh.forwardList().then(changeForwards).catch(error)
    return api.ssh.onForward(changeForwards)
  }, [page])
  const [data, update] = useState<Snapshot>(),
    [id, track] = useState(''),
    [logs, show] = useState('')
  const [s, change] = useState<Schedule>({ id: '', cron: '0 9 * * *', kind: 'backup', port: 8080 })
  const { go, out, busy } = useAction()
  const [text, set] = useState(pretty({ name: 'web', cwd: '', command: 'npm', args: ['run', 'dev'], env: {}, port: 5173, deps: [] }))
  const [status, health] = useState('')
  const { library } = useStudio()
  useEffect(() => {
    let alive = true,
      timer: number
    const refresh = async () => {
      try {
        const d = await run<Snapshot>({ type: 'status' })
        const t = id ? await run({ type: 'read', id }) : ''
        if (alive) {
          update(d)
          show(t)
        }
      } catch (e) {
        if (alive) error(e)
      } finally {
        if (alive) timer = window.setTimeout(refresh, 1800)
      }
    }
    void refresh()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id])
  const exec = (a: Action) =>
    go(async () => {
      const res = await run(a)
      if (a.type === 'service') track(res)
      return res
    })
  if (!data) return <p>…</p>
  return (
    <>
      {page === 'backup' && (
        <>
          <section>
            <b>{tr('本机加密快照', 'Encrypted local snapshots')}</b>
            <p>保留最近 10 份。包含凭证、项目、片段和 API 配置。使用同一台设备的密钥恢复。</p>
            <div className="row">
              <button className="action" disabled={busy} onClick={() => void exec({ type: 'backup' })}>
                {tr('立即备份', 'Back up')}
              </button>
              <button onClick={() => studio('schedule')}>{tr('配置自动备份', 'Schedule')}</button>
            </div>
            {data.backups.map((f) => (
              <div key={f} className="row">
                <span>{new Date(+f.slice(0, 13)).toLocaleString()}</span>
                <button disabled={busy} onClick={() => void exec({ type: 'restore', id: f })}>
                  {tr('合并恢复', 'Restore')}
                </button>
              </div>
            ))}
          </section>
          <section>
            <b>
              {tr('应用更新', 'Updates')} · {data.update}
            </b>
            {!data.feed ? (
              <p>需在打包版本配置 WORKBENCH_UPDATE_URL（HTTPS）</p>
            ) : (
              <div className="row">
                {(['update', 'install'] as const).map((type) => (
                  <button key={type} disabled={busy} onClick={() => void exec({ type })}>
                    {type === 'update' ? '检查更新' : '下载并重启'}
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {page === 'schedule' && (
        <section>
          <b>{tr('本地时间 · 应用运行时执行', 'Local time · while app is running')}</b>
          <div className="row">
            <select value={s.kind} onChange={(e) => change({ ...s, kind: e.target.value as Schedule['kind'] })}>
              <option value="backup">自动备份</option>
              <option value="port">本机端口健康检查</option>
              <option value="update">检查更新</option>
            </select>
            {s.kind === 'port' && <input type="number" value={s.port} onChange={(e) => change({ ...s, port: +e.target.value })} />}
            <input value={s.cron} title="Cron" onChange={(e) => change({ ...s, cron: e.target.value })} />
            <button
              className="action"
              disabled={busy}
              onClick={() => void exec({ type: 'schedule', schedule: { ...s, id: crypto.randomUUID() } })}
            >
              ＋
            </button>
          </div>
          {data.schedules.map((x) => (
            <div className="row" key={x.id}>
              <b>
                {x.kind}
                {x.kind === 'port' ? ' ' + x.port : ''}
              </b>
              {x.cron}
              <span>{x.paused ? '—' : new Date(x.next!).toLocaleString()}</span>
              <small>{x.last}</small>
              <button onClick={() => void exec({ type: 'schedule', schedule: { ...x, paused: !x.paused } })}>
                {x.paused ? '恢复' : '暂停'}
              </button>
              <button onClick={() => void exec({ type: 'unschedule', id: x.id })}>×</button>
            </div>
          ))}
        </section>
      )}
      {page === 'schedule' && (
        <section>
          <div className="row">
            <b>SQL · SELECT</b>
            <button onClick={() => void collect().catch(error)}>刷新</button>
          </div>
          {sqlJobs.map((j) => (
            <div key={j.id} className="row">
              <span>{connections.find((c) => c.id === j.connectionId)?.name}</span>
              <code title={mask(j.sql)}>{mask(j.sql).slice(0, 80)}</code>
              <small>
                {j.minutes} min · {j.last || '—'}
              </small>
              <button onClick={() => void api.db.jobs(j.connectionId, { toggle: j.id }).then(collect).catch(error)}>
                {j.enabled ? '暂停' : '恢复'}
              </button>
            </div>
          ))}
        </section>
      )}
      {page === 'service' && (
        <section>
          <div className="row">
            <b>Process · JSON</b>
            <select value="" onChange={(e) => set(e.target.value)}>
              <option value="">已保存的服务</option>
              {library.clips
                .filter((c) => c.kind === 'Service')
                .map((c) => (
                  <option key={c.id} value={c.body}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <textarea value={text} onChange={(e) => set(e.target.value)} />
          <div className="row">
            <button
              disabled={busy}
              className="action"
              onClick={() =>
                void go(async () => {
                  track(await run({ type: 'service', service: JSON.parse(text) }))
                })
              }
            >
              启动
            </button>
            <button
              onClick={() =>
                void go(async () => {
                  const s = JSON.parse(text) as LocalService
                  await save((l) => ({
                    clips: [
                      { name: s.name, project: '', kind: 'Service', tags: '', id: crypto.randomUUID(), versions: [], body: text },
                      ...l.clips.filter((c) => c.kind !== 'Service' || c.name !== s.name)
                    ]
                  }))
                })
              }
            >
              保存配置
            </button>
            <button
              onClick={() =>
                void go(async () => {
                  const port = JSON.parse(text).port
                  health((await api.ssh.forwardCheck(port)) ? '未监听' : '已监听')
                })
              }
            >
              检查端口
            </button>
            {status}
          </div>
        </section>
      )}
      {out && <pre>{out}</pre>}
      {['tasks', 'service', 'schedule'].includes(page) && (
        <>
          <div className="row">
            <b>
              {tr('后台任务', 'Jobs')} · {data.jobs.filter((j) => j.state === 'running').length}
            </b>
            <small>
              RSS · {data.memory} MiB / {useApp.getState().tabs.length} tabs
            </small>
            <button
              onClick={() => useApp.getState().closeTabs((t) => !t.pinned && t.type === 'studio' && t.id !== useApp.getState().activeTabId)}
            >
              关闭其他未固定工具
            </button>
          </div>
          {page === 'tasks' && (
            <>
              {transfers.map((t) => (
                <div className="row" key={t.id}>
                  {t.direction} · {t.fileName} · {t.percent}% · {t.status}
                  {t.status === 'running' && <button onClick={() => void api.sftp.cancelTransfer(t.id).catch(error)}>取消</button>}
                </div>
              ))}
              {forwards
                .filter((f) => f.status !== 'stopped')
                .map((f) => (
                  <div className="row" key={f.id}>
                    SSH · {f.name} · {f.status}
                    <button
                      onClick={async () => {
                        if (await useApp.getState().confirm({ title: '停止转发？', message: f.name }))
                          void api.ssh.forwardStop(f.id).catch(error)
                      }}
                    >
                      停止
                    </button>
                  </div>
                ))}
            </>
          )}
          {id && <pre>{logs || '…'}</pre>}
          {data.jobs.map((j) => (
            <section key={j.id}>
              <div className="row">
                <button onClick={() => track(j.id)}>{j.name}</button>
                <small>{new Date(j.time).toLocaleTimeString()}</small>
                <strong className={j.state === 'error' ? 'text-destructive' : 'text-primary'}>{j.state}</strong>
                {j.stop && <button onClick={() => void exec({ type: 'stop', id: j.id })}>停止</button>}
              </div>
              {j.detail && <pre>{j.detail}</pre>}
            </section>
          ))}
        </>
      )}
    </>
  )
}
export function AI() {
  const { library } = useStudio()
  const providers = useAiStore((s) => s.providers)
  const [stats, update] = useState<AiUsageStats>(),
    [limit, set] = useState(useApp.getState().settings.aiMonthlyTokenBudget)
  const [routes, change] = useState(library.routes),
    [usd, budget] = useState(library.limit)
  useEffect(() => {
    void api.ai.usage().then(update).catch(error)
  }, [])
  return (
    <>
      <section>
        <b>
          本月 · {stats?.monthTokens} tokens / $ {stats?.monthCostUsd.toFixed(4)}
        </b>
        <div className="row">
          <label>
            Token <input type="number" min="0" value={limit} onChange={(e) => set(+e.target.value)} />
          </label>
          <label>
            USD <input type="number" min="0" value={usd} onChange={(e) => budget(+e.target.value)} />
          </label>
        </div>
        <p>0 不限制。按本地记录的估算成本检查，未配置价格的模型可能为 0。</p>
      </section>
      <section>
        <b>AI 对话 · 按模块选择模型</b>
        {['database', 'servers', 'terminal', 'redis', 'kafka', 'api', 'elasticsearch', 'studio'].map((k) => (
          <div className="row" key={k}>
            <span className="w-32">{k}</span>
            <select value={routes[k] || ''} onChange={(e) => change({ ...routes, [k]: e.target.value })}>
              <option value="">当前模型</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.model}
                </option>
              ))}
            </select>
          </div>
        ))}
        <button
          className="action"
          onClick={() =>
            void save(() => ({ routes, limit: Math.max(0, usd) }))
              .then(() => useApp.getState().updateSettings({ aiMonthlyTokenBudget: Math.max(0, limit || 0) }))
              .catch(error)
          }
        >
          保存
        </button>
      </section>
      <pre>{pretty(stats?.byModel)}</pre>
    </>
  )
}
export function Local({ git }: { git: boolean }) {
  const [target, set] = useState(''),
    [ssh, choose] = useState('')
  const { connections } = useScope(),
    { out, busy, go } = useAction()
  return (
    <>
      <div className="row">
        {!git && (
          <select value={ssh} onChange={(e) => choose(e.target.value)}>
            <option value="">Local</option>
            {connections
              .filter((c) => c.kind === 'ssh')
              .map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        )}
        <input placeholder={git ? '本地仓库绝对路径' : '容器名 / ID'} value={target} onChange={(e) => set(e.target.value)} />
      </div>
      <div className="row">
        {(git
          ? ['status', 'log', 'branches', 'diff', 'staged']
          : ['ps', 'stats', 'images', 'network', 'volume', 'compose', 'logs', 'start', 'stop', 'restart']
        ).map((k) => (
          <button disabled={busy} key={k} onClick={() => void go(() => run({ type: git ? 'git' : 'docker', target, ssh, args: [k] }))}>
            {k}
          </button>
        ))}
        {!git && (
          <button
            disabled={!/^[\w][\w.-]*$/.test(target)}
            onClick={() => void navigator.clipboard.writeText('docker exec -it ' + target + ' sh')}
          >
            复制 Shell 命令
          </button>
        )}
        {out && <AiAction size="xs" onClick={() => aiDraft((git ? '生成英文 commit message\n' : '分析容器状态\n') + out)}>{aiText(git ? 'AI.commit' : 'AI.container')}</AiAction>}
      </div>
      <pre>{out}</pre>
    </>
  )
}
