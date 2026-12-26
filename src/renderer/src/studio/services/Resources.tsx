import { useState } from 'react'
import { discover } from '@shared/discovery'
import type { Resource, ResourceLink } from '@shared/resources'
import { wire, type Drawing } from '@shared/diagram'
import { useApp } from '../../store/appStore'
import { tr } from '../../lib/dbText'
import { api } from '../../lib/utils'
import { aiDraft, studio, useStudio } from '../state'
import { useAction } from '../Manage'
import { Preview } from './Preview'
import { useLinks } from './useLinks'

async function diagram(links: ResourceLink[]) {
  const { shape, arrange } = await import('../../diagram/generate')
  const { createPage, resource } = await import('../../diagram/resources')
  const { connOf } = useApp.getState()
  const nodes = new Map<string, Drawing['nodes'][number]>()
  const edges = new Map<string, Drawing['edges'][number]>()
  const join = (a: string, b: string) => {
    const key = a + '_' + b
    edges.set(key, wire(key, a, b))
  }
  for (const l of links) {
    const c = connOf(l.connectionId)!
    const scope = JSON.stringify([l.project, c.environmentId, l.profileId, l.namespace, l.service])
    if (!nodes.has(scope)) nodes.set(scope, shape('service', 's' + nodes.size, l.service, l.namespace || l.group))
    const from = nodes.get(scope)!.id
    if (!nodes.has(c.id)) nodes.set(c.id, resource(c))
    const target = nodes.get(c.id)!.id
    if (l.database) {
      const db = JSON.stringify([c.id, l.database])
      if (!nodes.has(db))
        nodes.set(db, { ...shape('database', 'd' + nodes.size, l.database, l.kind), link: { connectionId: c.id, database: l.database } })
      join(from, nodes.get(db)!.id)
      join(nodes.get(db)!.id, target)
    } else join(from, target)
  }
  await createPage({
    ...arrange({ nodes: [...nodes.values()], edges: [...edges.values()] }),
    title: tr('服务依赖', 'Service dependencies')
  })
}

export default function Resources({ focus }: { focus?: string }) {
  const { current, env } = useStudio()
  const envs = useApp((s) => s.environments)
  const connections = useApp((s) => s.connections)
  const links = useLinks()
  const [filter, query] = useState('')
  const [scope, select] = useState(focus)
  const [environment, setEnv] = useState(env)
  const [dataId, name] = useState('')
  const [text, edit] = useState('')
  const [rows, show] = useState<Resource[]>([])
  const { out, go, busy } = useAction()
  const visible = links.filter(
    (l) =>
      (!scope || scope === JSON.stringify([l.connectionId, l.database])) &&
      [l.service, l.database, l.dataId, l.group, l.host, l.namespace].join(' ').toLowerCase().includes(filter.toLowerCase())
  )
  function scan() {
    show([])
    const result = discover(text, { profileId: '', group: '', namespace: '', dataId })
    show(result.resources)
    return (
      tr('已识别 ', 'Detected ') +
      result.resources.length +
      (result.skipped.length ? tr(' · 跳过 ', ' · Skipped ') + result.skipped.join(', ') : '')
    )
  }
  async function unlink(l: ResourceLink) {
    if (
      await useApp.getState().confirm({
        title: tr('解除关联？', 'Remove link?'),
        message: l.service + ' → ' + l.database + ' · ' + tr('保留连接和远端数据', 'Keeps connections and remote data')
      })
    )
      await api.resources.unlink(l.id)
  }
  const summary = visible.map((l) => ({
    service: l.service,
    namespace: l.namespace,
    dataId: l.dataId,
    property: l.property,
    kind: l.kind,
    instance: connections.find((c) => c.id === l.connectionId)?.name,
    database: l.database
  }))
  return (
    <>
      <div className="row">
        <button className="action" onClick={() => studio('nacos')}>
          {tr('从 Nacos 扫描', 'Scan Nacos')}
        </button>
        <input
          placeholder={tr('服务、数据库、主机或配置', 'Service, database, host or Data ID')}
          value={filter}
          onChange={(e) => query(e.target.value)}
        />
        {scope && <button onClick={() => select(undefined)}>{tr('所有库', 'All databases')} ×</button>}
        <button disabled={!visible.length || busy} onClick={() => void go(() => diagram(visible))}>
          {tr('生成依赖图', 'Create diagram')}
        </button>
        <button
          disabled={!visible.length}
          onClick={() => aiDraft('分析以下服务、配置和实例之间的依赖、共享风险与排查顺序。只给出建议。\n' + JSON.stringify(summary))}
        >
          {tr('AI 诊断草稿', 'AI diagnosis draft')}
        </button>
      </div>
      <details className="service-paste" open={!links.length || undefined}>
        <summary>{tr('粘贴 YAML、Properties、JSON 或 JDBC URL', 'Paste YAML, Properties, JSON or a JDBC URL')}</summary>
        <div className="row">
          <input
            placeholder="Data ID / Service"
            value={dataId}
            onChange={(e) => {
              name(e.target.value)
              show([])
            }}
          />
          <select
            disabled={!!env}
            value={environment}
            onChange={(e) => {
              setEnv(e.target.value)
              show([])
            }}
          >
            <option value="">{tr('未分配环境', 'Unassigned')}</option>
            {envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <button disabled={!text.trim() || busy} onClick={() => void go(async () => scan())}>
            {tr('识别资源', 'Discover')}
          </button>
        </div>
        <textarea
          spellCheck={false}
          value={text}
          onChange={(e) => {
            edit(e.target.value)
            show([])
          }}
          placeholder="spring.datasource.url=jdbc:mysql://db.internal:3306/app_db&#10;spring.datasource.username=app"
        />
      </details>
      {out && <p>{out}</p>}
      {!!rows.length && (
        <Preview
          key={JSON.stringify(rows)}
          rows={rows}
          env={environment || null}
          project={current}
          onClose={() => {
            show([])
            edit('')
          }}
        />
      )}
      <p>
        {new Set(visible.map((l) => l.connectionId)).size} {tr('个连接', 'connections')} · {visible.length} {tr('条关联', 'links')}
      </p>
      {connections.map((c) => {
        const items = visible.filter((l) => l.connectionId === c.id)
        if (!items.length) return null
        return (
          <section key={c.id}>
            <div className="row">
              <b>{c.name}</b>
              <small>
                {envs.find((e) => e.id === c.environmentId)?.name} · {c.config.sshTunnel?.enabled ? 'SSH' : tr('直连', 'Direct')}
              </small>
            </div>
            {items.map((l) => (
              <div className="row service-link" key={l.id}>
                <button
                  onClick={() =>
                    void go(async () => {
                      const { launch } = await import('../../diagram/resources')
                      launch({ connectionId: c.id, database: l.database || undefined })
                    })
                  }
                >
                  {l.database || l.kind}
                </button>
                <strong>{l.service}</strong>
                <small title={new Date(l.updatedAt).toLocaleString()}>
                  {[l.namespace, l.group, l.dataId, l.property].filter(Boolean).join(' / ')}
                </small>
                {l.profileId && <button onClick={() => studio('nacos', undefined, l.id)}>{tr('来源', 'Source')}</button>}
                <button onClick={() => void go(() => unlink(l))}>{tr('解除关联', 'Unlink')}</button>
              </div>
            ))}
          </section>
        )
      })}
    </>
  )
}
