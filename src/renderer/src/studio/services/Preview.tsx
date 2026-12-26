import { CONNECTION_KIND_META } from '@shared/types'
import { useState } from 'react'
import { groupResources, validateResource, linkKey, type Resource } from '@shared/resources'
import { useApp } from '../../store/appStore'
import { api } from '../../lib/utils'
import { tr } from '../../lib/dbText'
import { load, studio, useStudio } from '../state'
import { useAction } from '../Manage'
import { useLinks } from './useLinks'

export function Preview({ rows, env, project, onClose }: { rows: Resource[]; env: string | null; project: string; onClose: () => void }) {
  const connections = useApp((s) => s.connections)
  const name = useApp((s) => s.environments.find((e) => e.id === env)?.name)
  const projects = useStudio((s) => s.library.projects)
  const links = useLinks()
  const [items, set] = useState(rows)
  const [editing, modify] = useState<{ original: Resource; value: Resource }>()
  const [excluded, skip] = useState<Resource[]>([])
  const [choices, select] = useState<Record<string, string>>({})
  const [passwords, password] = useState<Record<string, string>>({})
  const { out, go, busy } = useAction()
  const groups = groupResources(items, env, connections).map((g) => ({
    ...g,
    target: choices[g.key] ?? g.defaultId,
    selected: g.resources.filter((r) => !excluded.includes(r))
  }))
  const pending = groups.filter((g) => g.selected.length)
  const count = pending.reduce((n, g) => n + g.selected.length, 0)
  const add = pending.filter((g) => g.target === 'new').length
  const invalid = pending.some((g) => !g.target || g.selected.some((r) => !validateResource(r)))
  function edit(r: Resource, patch: Partial<Resource>) {
    const next = { ...r, ...patch }
    set(items.map((x) => (x === r ? next : x)))
    skip(excluded.map((x) => (x === r ? next : x)))
  }
  async function submit() {
    const result = await api.resources.import({
      project,
      environmentId: env,
      groups: pending.map((g) => ({
        resources: g.selected,
        existingId: g.target === 'new' ? undefined : g.target,
        existingVersion: g.matches.find((c) => c.id === g.target)?.updatedAt,
        password: g.target === 'new' ? passwords[g.key] : undefined
      }))
    })
    if (project) await load()
    await useApp.getState().refreshConnections()
    useApp
      .getState()
      .toast('success', tr('新建连接 ', 'New connections ') + result.created + tr(' · 新增关联 ', ' · New links ') + result.added)
    onClose()
    studio('resources')
  }
  return (
    <section className="service-preview">
      <div className="row">
        <b>
          {tr('确认导入', 'Review import')} · {projects.find((p) => p.id === project)?.name || tr('个人', 'Personal')} /{' '}
          {name || tr('未分配环境', 'Unassigned')}
        </b>
        <button onClick={() => skip([])}>{tr('全选', 'All')}</button>
        <button onClick={() => skip(items)}>{tr('清空选择', 'None')}</button>
      </div>
      <p>
        {tr(
          '仅写入本地连接和关联。请核对账号、环境与 TLS。新连接默认直连，密码需单独填写。',
          'Local changes only. Check users, environment and TLS. New connections are direct. Enter passwords separately.'
        )}
      </p>
      {groups.map(({ resources, matches, target, key, defaultId }) => {
        const first = resources[0]
        return (
          <div className="service-group" key={key}>
            <div className="row">
              <strong>
                {CONNECTION_KIND_META[first.kind].label} · {first.host}
                {first.kind !== 'kafka' && ':' + first.port} {first.tls ? ' · TLS' : ''}
              </strong>
              <select value={target} onChange={(e) => select({ ...choices, [key]: e.target.value })}>
                {!defaultId && <option value="">{tr('选择已有连接', 'Choose existing connection')}</option>}
                {defaultId === 'new' && <option value="new">＋ {tr('新建直连', 'New direct connection')}</option>}
                {matches.map((c) => (
                  <option key={c.id} value={c.id}>
                    {tr('复用', 'Reuse')} · {c.name} {c.config.sshTunnel?.enabled ? 'SSH ' + c.config.sshTunnel.host : ''}
                  </option>
                ))}
              </select>
              {target === 'new' && first.kind !== 'kafka' && (
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={tr('密码，可稍后补充', 'Password (optional)')}
                  value={passwords[key] || ''}
                  onChange={(e) => password({ ...passwords, [key]: e.target.value })}
                />
              )}
            </div>
            {resources.map((r, i) => (
              <div key={i} className="service-candidate">
                <input
                  type="checkbox"
                  checked={!excluded.includes(r)}
                  onChange={(e) => skip(e.target.checked ? excluded.filter((x) => x !== r) : [...excluded, r])}
                />
                <div>
                  <b>{r.database || r.kind}</b>
                  <small>
                    {r.dataId} · {r.property}
                  </small>
                </div>
                <span>
                  <small>{tr('服务', 'Service')}</small>
                  {r.service || '—'}
                </span>
                <button disabled={!!editing} onClick={() => modify({ original: r, value: r })}>
                  {r.username ? tr('账号 ', 'User ') + r.username : tr('编辑', 'Edit')} ✎
                </button>
                <small>
                  {!validateResource(r)
                    ? tr('待补全', 'Incomplete')
                    : links.some((l) => l.id === linkKey(r, project, target))
                      ? tr('已关联', 'Linked')
                      : tr('新增', 'New')}
                </small>
                {editing?.original === r && (
                  <div className="service-edit row">
                    {(['service', 'host', 'port', 'username', 'database'] as const)
                      .filter((k) =>
                        r.kind === 'kafka' ? ['service', 'host'].includes(k) : r.kind !== 'elasticsearch' || k !== 'database'
                      )
                      .map((k) => (
                        <label key={k}>
                          {k}
                          <input
                            aria-label={k}
                            value={editing.value[k]}
                            type={k === 'port' ? 'number' : 'text'}
                            onChange={(e) =>
                              modify({
                                ...editing,
                                value: { ...editing.value, [k]: k === 'port' ? Number(e.target.value) : e.target.value }
                              })
                            }
                          />
                        </label>
                      ))}
                    <label>
                      <input
                        type="checkbox"
                        checked={editing.value.tls}
                        onChange={(e) => modify({ ...editing, value: { ...editing.value, tls: e.target.checked } })}
                      />{' '}
                      TLS
                    </label>
                    <button
                      className="action"
                      disabled={!validateResource(editing.value)}
                      onClick={() => {
                        edit(r, editing.value)
                        modify(undefined)
                      }}
                    >
                      {tr('应用并重新匹配', 'Apply & match')}
                    </button>
                    <button onClick={() => modify(undefined)}>{tr('取消', 'Cancel')}</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      })}
      <div className="row">
        <button className="action" disabled={!count || invalid || busy || !!editing} onClick={() => void go(submit)}>
          {tr('导入', 'Import')} {count}
        </button>
        <span>
          {tr('新建连接', 'New')} {add} · {tr('复用', 'Reuse')} {pending.length - add}
        </span>
        <button disabled={busy} onClick={onClose}>
          {tr('取消', 'Cancel')}
        </button>
        <small>{out}</small>
      </div>
    </section>
  )
}
