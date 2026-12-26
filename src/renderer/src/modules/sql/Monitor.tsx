import { Panel } from './Panel'
import { useEffect, useState } from 'react'
import { monitoring, endSession } from '@shared/dbStudio'
import { type Context, tr } from '../../lib/sqlInsight'
import { api, errMsg, fmtTime } from '../../lib/utils'
import { Button, Checkbox, Input } from '../../components/ui'
import { DataGrid } from '../../components/DataGrid'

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
export function Monitor({ c, open }: { c: Context; open: (sql: string) => void }) {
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
