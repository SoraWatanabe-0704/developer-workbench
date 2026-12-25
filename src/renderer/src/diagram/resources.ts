import { page, type Binding, type Drawing, type Item, type Kind, type Page } from '@shared/diagram'
import type { Connection, WorkspaceTabType, TableStructure } from '@shared/types'
import { monitorCommand, sampleMetrics } from '@shared/terminal'
import { useApp } from '../store/appStore'
import { api, uid } from '../lib/utils'
import { tr } from '../lib/dbText'
import { openSshTerminal } from '../lib/terminal'
import { er, shape } from './generate'
import { openDiagram } from './open'

export async function createPage(data: Partial<Page>) {
  const doc = page({ ...data, id: uid('diagram_'), revision: 0, project: data.project ?? useApp.getState().scope.current, shelf: false })
  await api.diagram.save(doc, true)
  openDiagram(doc.id, doc.title, doc.project)
}
export async function readER(b: Binding, subset?: string[]): Promise<Drawing> {
  const { connectionId: id, database, schema } = b
  const names = subset ?? (await api.db.listObjects(id, database, schema)).tables
  if (names.length > 200) throw Error(tr('超过 200 张表，请在资源面板分批选择', 'Over 200 tables. Select a subset in Resources.'))
  const tables = []
  for (let i = 0; i < names.length; i += 4)
    tables.push(...(await Promise.all(names.slice(i, i + 4).map((name) => api.db.tableStructure(id, database, name, schema)))))
  return er(tables, b)
}
export async function newER(b: Binding, existing?: TableStructure[]) {
  const st = useApp.getState()
  const scene = existing ? er(existing, b) : await readER(b)
  await createPage({ ...scene, origin: b, title: 'ER · ' + (b.schema || b.database || st.connOf(b.connectionId)?.name || 'DB') })
}
export function resource(c: Connection) {
  const kind: Kind = c.kind === 'redis' ? 'cache' : c.kind === 'kafka' ? 'queue' : c.kind === 'ssh' ? 'server' : 'database'
  return { ...shape(kind, uid('r_'), c.name, c.kind.toUpperCase()), link: { connectionId: c.id } }
}
export function resolve(n: Item, env: string) {
  if (!env) return n.link
  const ref = n.bindings?.[env] || n.link
  const c = useApp.getState().connOf(ref?.connectionId)
  return c?.environmentId === env ? ref : undefined
}
export function launch(b: Binding, action?: WorkspaceTabType) {
  const app = useApp.getState(),
    c = app.connOf(b.connectionId)
  if (!c) throw Error(tr('连接已不存在', 'Missing connection'))
  if (c.kind === 'ssh' && !action) return openSshTerminal(c)
  const type =
    action ||
    (b.table
      ? 'table-structure'
      : c.kind === 'redis'
        ? 'redis-browser'
        : c.kind === 'kafka'
          ? 'kafka'
          : c.kind === 'elasticsearch'
            ? 'es-dsl'
            : 'sql')
  app.openTab({ type, title: b.table || c.name, params: { ...b, ...(type === 'sftp' ? { path: '.' } : {}) } })
}
export type Signal = { text: string; level: 'ok' | 'warn' | 'bad' | 'idle' }
export async function measure(c: Connection, database?: string, sshMetrics = false): Promise<Signal> {
  const start = performance.now()
  let text = '',
    level: Signal['level'] = 'ok'
  if (c.kind === 'ssh') {
    if (!sshMetrics)
      return await api.ssh
        .status(c.id)
        .then((s) => (s.connected ? { text: tr('已连接', 'Connected'), level: 'ok' } : { text: tr('未连接', 'Offline'), level: 'idle' }))
    const res = await api.ssh.exec(c.id, monitorCommand, true, false)
    const m = sampleMetrics(res.stdout)
    if (m.cpu === null && m.ram === null && m.disk === null) throw Error('Linux metrics unavailable')
    text = 'CPU ' + (m.cpu ?? '–') + '% · RAM ' + (m.ram ?? '–') + '% · / ' + (m.disk ?? '–') + '%'
    if (Math.max(m.cpu || 0, m.disk || 0, m.ram || 0) >= 85) level = 'warn'
  } else if (c.kind === 'redis') {
    const values = new Map((await api.redis.info(c.id)).sections.flatMap((s) => s.entries.map((x) => [x.key, x.value] as const)))
    text = (values.get('used_memory_human') || '–') + ' · ' + (values.get('connected_clients') || 0) + ' clients'
  } else if (c.kind === 'elasticsearch') {
    const result = await api.es.clusterInfo(c.id)
    text = result.status + ' · ' + result.nodes + ' nodes'
    level = !result.ok || result.status === 'red' ? 'bad' : result.status === 'yellow' ? 'warn' : 'ok'
  } else if (c.kind === 'kafka') {
    const result = await api.kafka.cluster(c.id)
    text = result.brokers.length + ' brokers · ' + result.topics.length + ' topics'
    if (result.topics.some((t) => t.unhealthy)) level = 'warn'
  } else if (c.kind === 'sqlite') text = (await api.db.listObjects(c.id, database)).tables.length + ' tables'
  else text = String(Object.values((await api.db.monitor(c.id, database, 'sessionCount'))[0] || {})[0] ?? '–') + ' sessions'
  return { text: text + ' · ' + Math.round(performance.now() - start) + ' ms', level }
}
