import { useEffect, useState } from 'react'
import type { Profile, ResourceLink } from '@shared/resources'
import { api } from '../../lib/utils'
import { tr } from '../../lib/dbText'
import { useApp } from '../../store/appStore'
import { useAction } from '../Manage'
import { studio, useStudio, error } from '../state'
import { Browser } from './Browser'

export default function Nacos({ focus }: { focus?: string }) {
  const { current, env } = useStudio()
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const empty: Profile = {
    id: '',
    name: 'Nacos',
    api: 'v1',
    url: 'http://127.0.0.1:8848/nacos',
    project: current,
    environmentId: env || null,
    sshId: '',
    namespace: ''
  }
  const [profiles, list] = useState<Profile[]>([])
  const [source, origin] = useState<ResourceLink>()
  const [p, set] = useState(empty)
  const [auth, credential] = useState('')
  const [clear, reset] = useState(false)
  const [editing, edit] = useState(false)
  const [dirty, change] = useState(false)
  const { busy, out, go, set: message } = useAction()
  function choose(next: Profile, src?: ResourceLink) {
    set(next)
    origin(src)
    edit(!next.id)
    credential('')
    reset(false)
    change(false)
    message('')
  }
  useEffect(() => {
    let active = true
    void Promise.all([api.resources.profiles(), focus ? api.resources.links() : Promise.resolve([])])
      .then(([all, links]) => {
        if (!active) return
        const visible = all.filter((x) => (!current || x.project === current) && (!env || x.environmentId === env))
        list(visible)
        const link = links.find((l) => l.id === focus)
        const next = focus ? visible.find((x) => x.id === link?.profileId) : visible[0]
        choose(next || empty, link)
        if (focus && !next) message(tr('来源已删除或不在当前范围内', 'Source is unavailable in this scope'))
      })
      .catch(error)
    return () => {
      active = false
    }
  }, [focus, current, env])
  async function save() {
    const result = await api.resources.save(p, auth, clear)
    list([...profiles.filter((x) => x.id !== result.id), result])
    choose(result)
  }
  async function remove() {
    if (
      !(await useApp.getState().confirm({
        title: tr('移除本地 Nacos 连接？', 'Remove local profile?'),
        message: p.name + ' · ' + tr('保留已有资源关联，来源将无法打开', 'Existing links remain without a source')
      }))
    )
      return
    await api.resources.remove(p.id)
    const next = profiles.filter((x) => x.id !== p.id)
    list(next)
    choose(next[0] || empty)
  }
  const ssh = connections.filter((c) => c.kind === 'ssh')
  const label = (v: Profile) =>
    [v.name, environments.find((e) => e.id === v.environmentId)?.name, v.sshId ? 'SSH' : ''].filter(Boolean).join(' · ')
  const update = (patch: Partial<Profile>) => {
    set({ ...p, ...patch })
    credential('')
  }
  return (
    <>
      <div className="row">
        <select
          aria-label="Nacos"
          disabled={dirty || busy}
          value={p.id}
          onChange={(e) => choose(profiles.find((x) => x.id === e.target.value) || empty)}
        >
          <option value="">＋ Nacos</option>
          {profiles.map((v) => (
            <option value={v.id} key={v.id}>
              {label(v)}
            </option>
          ))}
        </select>
        {p.id && (
          <button
            disabled={dirty || busy}
            onClick={() => {
              if (editing) choose(profiles.find((x) => x.id === p.id)!)
              else edit(true)
            }}
          >
            {editing ? tr('取消', 'Cancel') : tr('编辑连接', 'Edit profile')}
          </button>
        )}
        <small>{p.url}</small>
        <button className="ml-auto" onClick={() => studio('resources')}>
          {tr('服务关联', 'Service links')} ↗
        </button>
      </div>
      {out && <p>{out}</p>}
      {editing && (
        <section>
          <div className="row">
            <input aria-label="Name" value={p.name} onChange={(e) => set({ ...p, name: e.target.value })} />
            <select
              disabled={!!p.id || !!env}
              value={p.environmentId || ''}
              onChange={(e) => update({ environmentId: e.target.value || null })}
            >
              <option value="">{tr('未分配环境', 'Unassigned')}</option>
              {environments.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <select value={p.api} onChange={(e) => set({ ...p, api: e.target.value as Profile['api'] })}>
              <option value="v1">Nacos 1.x / 2.x · v1</option>
              <option value="v3">Nacos 3.x · Admin</option>
            </select>
          </div>
          <div className="row">
            <input aria-label="URL" disabled={!!p.id} value={p.url} onChange={(e) => update({ url: e.target.value })} />
            <select disabled={!!p.id} value={p.sshId} onChange={(e) => update({ sshId: e.target.value })}>
              <option value="">{tr('直连', 'Direct')}</option>
              {ssh.map((c) => (
                <option key={c.id} value={c.id}>
                  SSH · {c.name}
                </option>
              ))}
            </select>
            <input placeholder="Namespace (public)" value={p.namespace} onChange={(e) => set({ ...p, namespace: e.target.value })} />
          </div>
          <div className="row">
            <input
              type="password"
              autoComplete="new-password"
              disabled={clear}
              value={auth}
              placeholder={p.hasAuth ? tr('留空保留认证', 'Keep existing credentials') : 'Authorization (Basic / Bearer) or accessToken=…'}
              onChange={(e) => credential(e.target.value)}
            />
            {p.hasAuth && (
              <label>
                <input type="checkbox" checked={clear} onChange={(e) => reset(e.target.checked)} />
                {tr('清除认证', 'Clear credentials')}
              </label>
            )}
            <button className="action" disabled={busy} onClick={() => void go(save)}>
              {tr('保存连接', 'Save profile')}
            </button>
            {p.id && (
              <button disabled={busy} onClick={() => void go(remove)}>
                {tr('移除', 'Remove')}
              </button>
            )}
          </div>
          <p>
            {tr(
              '地址包含 /nacos 上下文。SSH 仅用于访问 Nacos，数据源的连接方式在导入预览中单独确认。',
              'Include the /nacos context. SSH applies to Nacos only. Review data source routes separately.'
            )}
          </p>
        </section>
      )}
      {p.id && !editing && <Browser key={p.id} profile={p} source={source} onDirty={change} />}
    </>
  )
}
