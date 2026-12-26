import { useEffect, useState } from 'react'
import { discover } from '@shared/discovery'
import type { ConfigItem, Profile, ResourceLink, Resource, Query, NacosResult } from '@shared/resources'
import { maskConfig as mask } from '@shared/resources'
import { CodeEditor } from '../../components/CodeEditor'
import { api } from '../../lib/utils'
import { useApp } from '../../store/appStore'
import { tr } from '../../lib/dbText'
import { useAction } from '../Manage'
import { delta } from '../transforms'
import { studio } from '../state'
import { Preview } from './Preview'

export function Browser({ profile, source, onDirty }: { profile: Profile; source?: ResourceLink; onDirty: (b: boolean) => void }) {
  const [namespace, ns] = useState(source?.namespace ?? profile.namespace)
  const [group, setGroup] = useState(source?.group ?? 'DEFAULT_GROUP')
  const [dataId, name] = useState(source?.dataId || '')
  const [namespaces, options] = useState<NacosResult['choices']>()
  const [configs, list] = useState<ConfigItem[]>([])
  const [selected, select] = useState<ConfigItem[]>([])
  const [services, showServices] = useState<NacosResult['choices']>()
  const [instances, showInstances] = useState<NacosResult['instances']>()
  const [page, turn] = useState(1)
  const [rows, preview] = useState<Resource[]>([])
  const [current, open] = useState<ConfigItem>()
  const [history, versions] = useState<NacosResult['choices']>()
  const [old, original] = useState('')
  const [draft, edit] = useState('')
  const [visible, reveal] = useState(false)
  const [diff, compare] = useState('')
  const { out, go, busy, set: status } = useAction()
  const dirty = old !== draft
  useEffect(() => onDirty(dirty || busy), [dirty, busy, onDirty])
  const env = useApp((s) => s.environments.find((e) => e.id === profile.environmentId))
  const scope = { profileId: profile.id, namespace }
  const request = (action: Query['action'], params: Partial<Query> = {}) =>
    api.resources.request({ ...scope, group, dataId, action, ...params })
  function change(text: string) {
    edit(text)
    compare('')
  }
  function clear() {
    list([])
    select([])
    preview([])
    showServices(undefined)
    showInstances(undefined)
    open(undefined)
    status('')
    turn(1)
  }
  async function fetchPage(n: number) {
    const result = await request('list', { page: n })
    clear()
    turn(n)
    list(result.items || [])
    return tr('本页配置 ', 'Configurations ') + (result.items?.length || 0)
  }
  async function read(item: ConfigItem) {
    if (!item.dataId || !item.group) throw Error('Data ID / Group')
    preview([])
    const data = await request('read', item)
    const content = data.content!
    original(content)
    edit(content)
    compare('')
    versions(undefined)
    reveal(false)
    open({
      ...item,
      type:
        data.type ||
        item.type ||
        ({ yml: 'yaml', yaml: 'yaml', json: 'json', xml: 'xml', properties: 'properties' } as Record<string, string>)[
          item.dataId.split('.').pop()!
        ]
    })
    status('')
  }
  async function scan(items: ConfigItem[]) {
    preview([])
    const found: Resource[] = []
    const skipped: string[] = []
    for (const [i, item] of items.entries()) {
      status(tr('扫描 ', 'Scanning ') + (i + 1) + ' / ' + items.length)
      try {
        const content = (await request('read', item)).content!
        const data = discover(content, { ...scope, dataId: item.dataId, group: item.group })
        found.push(...data.resources)
        skipped.push(...data.skipped.map((k) => item.dataId + ' / ' + k))
      } catch {
        skipped.push(item.dataId)
      }
    }
    preview(found)
    return (
      tr('识别到资源 ', 'Resources ') +
      found.length +
      (skipped.length ? tr(' · 读取失败或无法解析 ', ' · Failed or unsupported ') + skipped.join(', ') : '')
    )
  }
  async function publish() {
    if (!current || !dirty) return
    const details = mask(delta(old, draft))
    if (
      !(await useApp.getState().confirm({
        title: tr('发布 Nacos 配置？', 'Publish configuration?'),
        message: [env?.name, profile.name, namespace || 'public', current.group, current.dataId].filter(Boolean).join(' / '),
        details: [details.slice(0, 4000)],
        requireText: current.dataId
      }))
    )
      return
    await request('publish', { ...current, before: old, content: draft })
    original(draft)
    compare('')
    versions(undefined)
    preview([])
    return tr('已发布', 'Published')
  }
  return (
    <>
      <section>
        <fieldset disabled={busy || dirty}>
          <div className="row">
            <input
              list={'ns-' + profile.id}
              value={namespace}
              placeholder="Namespace · public"
              onChange={(e) => {
                ns(e.target.value)
                clear()
                open(undefined)
              }}
            />
            <datalist id={'ns-' + profile.id}>
              {namespaces?.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </datalist>
            <button
              onClick={() =>
                void go(async () => {
                  const r = await request('namespaces')
                  options(r.choices)
                  return r.choices?.map((x) => x.label).join(' · ')
                })
              }
            >
              {tr('命名空间', 'Namespaces')}
            </button>
            <input
              value={group}
              onChange={(e) => {
                setGroup(e.target.value)
                clear()
              }}
              placeholder="Group"
            />
            <input
              value={dataId}
              onChange={(e) => {
                name(e.target.value)
                clear()
              }}
              placeholder="Data ID / Service"
            />
            <button className="action" onClick={() => void go(() => fetchPage(1))}>
              {tr('查询配置', 'Search configs')}
            </button>
            <button disabled={!group || !dataId} onClick={() => void go(() => read({ dataId, group }))}>
              {tr('读取', 'Read')}
            </button>
            <button
              onClick={() =>
                void go(async () => {
                  clear()
                  showServices((await request('services')).choices)
                })
              }
            >
              {tr('服务列表', 'Services')}
            </button>
          </div>
          {(!!configs.length || page > 1) && (
            <>
              <div className="row">
                <button disabled={page === 1} onClick={() => void go(() => fetchPage(page - 1))}>
                  ‹
                </button>
                {page}
                <button disabled={configs.length < 50} onClick={() => void go(() => fetchPage(page + 1))}>
                  ›
                </button>
                <button onClick={() => select(selected.length === configs.length ? [] : configs)}>{tr('全选本页', 'Select page')}</button>
                <button disabled={!selected.length} onClick={() => void go(() => scan(selected))}>
                  {tr('扫描已选配置', 'Scan selected')} · {selected.length}
                </button>
              </div>
              <div className="service-scroll">
                {configs.map((item) => (
                  <div key={item.group + '/' + item.dataId} className="row service-link">
                    <input
                      type="checkbox"
                      checked={selected.includes(item)}
                      onChange={(e) => select(e.target.checked ? [...selected, item] : selected.filter((x) => x !== item))}
                    />
                    <button onClick={() => void go(() => read(item))}>{item.dataId}</button>
                    <small>{item.group}</small>
                    {item.type}
                  </div>
                ))}
              </div>
            </>
          )}
          {services && (
            <div className="row service-scroll">
              {services.length
                ? services.map((s) => (
                    <button
                      key={s.value}
                      onClick={() =>
                        void go(async () => {
                          showInstances((await request('instances', { dataId: s.value })).instances)
                          return s.value
                        })
                      }
                    >
                      {s.label}
                    </button>
                  ))
                : '—'}
            </div>
          )}
          {instances && (
            <pre>
              {instances
                .map((i) => i.ip + ':' + i.port + ' · ' + (!i.enabled ? 'disabled' : i.healthy ? 'healthy' : 'unhealthy'))
                .join('\n') || '—'}
            </pre>
          )}
        </fieldset>
      </section>
      {out && <p role="status">{out}</p>}
      {!!rows.length && <Preview rows={rows} env={profile.environmentId} project={profile.project} onClose={() => preview([])} />}
      {current && (
        <section>
          <div className="row">
            <b>
              {namespace || 'public'} / {current.group} / {current.dataId}
              {dirty ? ' *' : ''}
            </b>
            <button onClick={() => reveal(!visible)}>{visible ? tr('脱敏', 'Mask') : tr('显示并编辑', 'Show & edit')}</button>
            <button disabled={busy || dirty} onClick={() => void go(() => scan([current]))}>
              {tr('扫描资源', 'Discover')}
            </button>
            <button disabled={busy} onClick={() => void go(async () => versions((await request('history', current)).choices))}>
              {tr('历史版本', 'History')}
            </button>
            <button onClick={() => studio('notes', JSON.stringify({ url: profile.url, namespace, ...current }))}>★</button>
          </div>
          {history && (
            <div className="row service-scroll">
              {history.map((v) => (
                <button
                  disabled={busy || dirty}
                  key={v.value}
                  onClick={() =>
                    void go(async () => {
                      const text = (await request('version', { ...current, version: v.value })).content!
                      change(text)
                      compare(mask(delta(old, text)))
                    })
                  }
                >
                  {tr('载入草稿', 'Load draft')} · {v.label}
                </button>
              ))}
            </div>
          )}
          {visible ? (
            <CodeEditor
              value={draft}
              onChange={change}
              readOnly={busy}
              height={320}
              language={current.type === 'yml' ? 'yaml' : current.type}
            />
          ) : (
            <pre>{mask(draft)}</pre>
          )}
          {dirty && (
            <div className="row">
              <button disabled={busy} onClick={() => void go(async () => compare(mask(delta(old, draft))))}>
                {tr('查看差异', 'Diff')}
              </button>
              <button disabled={busy} onClick={() => change(old)}>
                {tr('放弃修改', 'Discard')}
              </button>
              <button disabled={busy} className="action" onClick={() => void go(publish)}>
                {tr('发布', 'Publish')}
              </button>
            </div>
          )}
          {diff && <pre>{diff}</pre>}
        </section>
      )}
    </>
  )
}
