import { randomUUID } from 'node:crypto'
import type { SqlJob, DbDialect } from '../../shared/types'
import { tokens, parameters } from '../../shared/sqlTools'
import { analyzeSql } from './sqlClassifier'
import type { DatabaseService } from './databaseService'
import type { SettingsService } from './settingsService'

export function verifyJob(sql: string, dialect: DbDialect) {
  const a = analyzeSql(sql, dialect, { mode: 'mixed' })
  const words = tokens(sql, dialect)
  if (
    a.length !== 1 ||
    a[0].kind !== 'SELECT' ||
    a[0].risk !== 'safe' ||
    a[0].crossDatabase ||
    parameters(sql, dialect).names.length ||
    !/^select$/i.test(words[0]?.raw) ||
    words.some(
      (t, i) =>
        t.kind === 'comment' ||
        /^(into|outfile|insert|update|delete|merge|exec|execute|call|load_file|openrowset|openquery|nextval|for|lock|set|sleep|benchmark|create|drop|truncate|alter)$/i.test(
          t.raw
        ) ||
        (t.raw === '(' && !/^(count|min|max|avg|sum|coalesce|round|in|where|and|or|not|select)$/i.test(words[i - 1]?.raw))
    )
  )
    throw Error('定时任务只支持单条简单 SELECT，限基础聚合，不支持参数、注释或跨库')
}
export class SqlJobs {
  private timer?: NodeJS.Timeout
  // Reports are deliberately kept out of persisted job settings.
  private reports = new Map<string, string>()
  private running = false
  private jobs: SqlJob[]
  constructor(
    private settings: SettingsService,
    private db: DatabaseService
  ) {
    this.jobs = settings.getSettingRaw<SqlJob[]>('db.jobs', [])
    this.timer = setInterval(() => void this.tick().catch(() => {}), 15000)
    this.timer.unref()
  }
  close() {
    clearInterval(this.timer)
  }
  private save() {
    this.settings.setSettingRaw('db.jobs', this.jobs)
  }
  async update(connectionId: string, cmd?: { add?: string; database?: string; minutes?: number; toggle?: string; remove?: string }) {
    if (cmd?.add) {
      const minutes = Number(cmd.minutes)
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 525600) throw Error('1 – 525600 min')
      const adapter = await this.db.getAdapter(connectionId)
      verifyJob(cmd.add, adapter.dialect)
      this.jobs.push({
        connectionId,
        database: cmd.database,
        id: randomUUID(),
        sql: cmd.add,
        enabled: true,
        minutes,
        next: Date.now() + minutes * 60000
      })
    }
    if (cmd?.toggle) {
      const j = this.jobs.find((j) => j.id === cmd.toggle && j.connectionId === connectionId)
      if (j) {
        j.enabled = !j.enabled
        j.next = Date.now() + j.minutes * 60000
      }
    }
    if (cmd?.remove && this.jobs.some((j) => j.id === cmd.remove && j.connectionId === connectionId)) this.reports.delete(cmd.remove)
    if (cmd?.remove) this.jobs = this.jobs.filter((j) => j.connectionId !== connectionId || j.id !== cmd.remove)
    if (cmd) this.save()
    return this.jobs.filter((j) => j.connectionId === connectionId).map((j) => ({ ...j, sample: this.reports.get(j.id) }))
  }
  async tick() {
    if (this.running || !this.jobs.some((j) => j.enabled && j.next <= Date.now())) return
    this.running = true
    try {
      for (const j of this.jobs) {
        if (!j.enabled || j.next > Date.now()) continue
        j.next = Date.now() + j.minutes * 60000
        const time = new Date().toLocaleString()
        try {
          const adapter = await this.db.getAdapter(j.connectionId)
          if (!j.enabled || !this.jobs.includes(j)) continue
          verifyJob(j.sql, adapter.dialect)
          const res = await this.db.execute({ connectionId: j.connectionId, database: j.database, sql: j.sql, maxRows: 100, confirmed: true })
          const r = res.results?.[0]
          if (!r || r.error) throw Error(r?.error?.message || res.error || res.status)
          if (!this.jobs.includes(j)) continue
          const report = JSON.stringify({ time, columns: r.columns, rows: r.rows, truncated: !!r.truncated }, null, 2)
          this.reports.delete(j.id)
          if (report.length <= 500000) this.reports.set(j.id, report)
          if (this.reports.size > 10) this.reports.delete(this.reports.keys().next().value!)
          j.last = time + ' · ' + r.durationMs + ' ms · ' + r.rowCount + (r.truncated ? '+' : '') + ' rows'
        } catch (e) {
          this.reports.delete(j.id)
          j.last = time + ' · ' + (e as Error).message
          j.enabled = false
        }
      }
      this.save()
    } finally {
      this.running = false
    }
  }
}
