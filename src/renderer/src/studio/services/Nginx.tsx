import { useEffect, useState } from 'react'
import type { Connection, RemoteFileReadResult } from '@shared/types'
import { nginxCommand, nginxOverview, remotePath } from '@shared/nginx'
import { maskConfig as mask } from '@shared/resources'
import { tr } from '../../lib/dbText'
import { api } from '../../lib/utils'
import { useApp } from '../../store/appStore'
import { CodeEditor } from '../../components/CodeEditor'
import { useAction } from '../Manage'
import { aiDraft, useScope } from '../state'
import { delta } from '../transforms'
import { useLinks } from './useLinks'

export default function Nginx({ focus }: { focus?: string }) {
  const servers = useScope().connections.filter((c) => c.kind === 'ssh')
  const [id, choose] = useState(focus || servers[0]?.id || '')
  const [locked, lock] = useState(false)
  const conn = servers.find((c) => c.id === id)
  return (
    <>
      <div className="row">
        <b>SSH</b>
        <select value={id} disabled={locked && !!conn} onChange={(e) => choose(e.target.value)}>
          <option value="">{tr('选择服务器', 'Choose a server')}</option>
          {servers.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name} · {c.config.host}
            </option>
          ))}
        </select>
      </div>
      {conn ? (
        <Remote key={id} conn={conn} lock={lock} />
      ) : (
        <p>{tr('请先添加 SSH 连接或切换项目范围', 'Add an SSH connection or switch scope')}</p>
      )}
    </>
  )
}

function Remote({ conn, lock }: { conn: Connection; lock: (v: boolean) => void }) {
  const [binary, bin] = useState('nginx')
  const [config, setConfig] = useState('')
  const [overview, show] = useState(() => nginxOverview(''))
  const [file, open] = useState<RemoteFileReadResult>()
  const [draft, edit] = useState('')
  const [backup, keep] = useState('')
  const [visible, reveal] = useState(false)
  const [log, logs] = useState('/var/log/nginx/error.log')
  const [check, result] = useState('')
  const env = useApp((s) => s.environments.find((e) => e.id === conn.environmentId))
  const { busy, go, out } = useAction()
  const links = useLinks()
  const dirty = !!file && draft !== file.content
  useEffect(() => lock(dirty || busy), [dirty, busy, lock])
  const id = conn.id
  const target = [env?.name, conn.name, conn.config.host].filter(Boolean).join(' / ')
  function reset() {
    show(nginxOverview(''))
    open(undefined)
    result('')
    keep('')
  }
  async function run(command: string) {
    const response = await api.ssh.exec(id, command, true, false)
    if (response.code !== 0) throw Error(mask(response.stderr.slice(-2000) || 'SSH ' + response.code))
    return response
  }
  async function action(kind: Parameters<typeof nginxCommand>[1]) {
    if (
      kind === 'reload' &&
      !(await useApp
        .getState()
        .confirm({ title: tr('校验并重载 Nginx？', 'Validate and reload Nginx?'), message: target, requireText: conn.name }))
    )
      return
    if (kind === 'check' || kind === 'reload') result('')
    if (kind === 'inspect') show(nginxOverview(''))
    const data = await run(nginxCommand(binary, kind, config))
    if (kind === 'inspect') {
      const info = nginxOverview(data.stdout)
      show(info)
      if (info.logs.length) logs(info.logs[0])
    }
    if (kind === 'check' || kind === 'reload') result(mask(data.stderr || 'OK'))
    return mask(data.stderr + (kind === 'inspect' ? '' : data.stdout)) || 'OK'
  }
  async function read(path: string) {
    remotePath(path)
    const data = await api.sftp.readFile(id, path, 0, 2 * 1024 * 1024)
    if (data.truncated || data.binary || data.content.includes('\ufffd')) throw Error('UTF-8 text ≤ 2 MB')
    return data
  }
  async function load(path: string) {
    const data = await read(path)
    open(data)
    edit(data.content)
    keep('')
    reveal(false)
  }
  function change(text: string) {
    edit(text)
  }
  async function save() {
    if (!file || !dirty || !draft.trim()) return
    if (
      !(await useApp.getState().confirm({
        title: tr('备份并替换远程配置？', 'Back up and replace remote configuration?'),
        message: target + ' / ' + file.path,
        requireText: env?.isProduction ? conn.name : undefined,
        details: [mask(delta(file.content, draft)).slice(0, 4000)]
      }))
    )
      return
    const path = remotePath(file.path)
    const base = file.path.slice(0, file.path.lastIndexOf('/') + 1) + '.workbench-' + crypto.randomUUID()
    const copy = base + '.bak',
      stage = base + '.tmp'
    const bak = remotePath(copy),
      tmp = remotePath(stage)
    // Keep the original untouched until the staged contents and backup have both been verified.
    await run(`test -f ${path} && test ! -L ${path} && cp -p ${path} ${bak} && cp -p ${bak} ${tmp}`)
    keep(copy)
    const before = await read(copy)
    if (before.content !== file.content) throw Error(tr('文件已改变，请重新读取', 'File changed. Read it again.'))
    await api.sftp.writeFile({ connectionId: id, path: stage, content: draft })
    if ((await read(stage)).content !== draft) throw Error(tr('临时文件校验失败', 'Staged file verification failed'))
    await run(`test ! -L ${path} && cmp -s ${path} ${bak} && mv -f ${tmp} ${path}`)
    open({ ...file, content: draft })
    result('')
    return tr('已保存，请校验。重载需另行确认。', 'Saved. Validate before reloading. Reload requires separate confirmation.')
  }
  const routes = overview.routes.map((r) => ({ ...r, servers: overview.pools.get(r.target.replace(/^\w+:\/\//, '').split('/')[0]) || [] }))
  function diagnose() {
    const related = links.filter((l) => useApp.getState().connOf(l.connectionId)?.environmentId === conn.environmentId)
    aiDraft(
      '请分析反向代理路由、上游和同环境服务的配置依赖。区分已证实的关系和待核实项，不执行操作。\n' +
        JSON.stringify({ routes, check, dependencies: related.map((l) => [l.service, l.kind, l.database]) })
    )
  }
  return (
    <>
      <section>
        <fieldset disabled={busy || dirty}>
          <div className="row">
            <input
              aria-label="Nginx"
              value={binary}
              onChange={(e) => {
                bin(e.target.value)
                reset()
              }}
              placeholder="/usr/sbin/nginx"
            />
            <input
              value={config}
              onChange={(e) => {
                setConfig(e.target.value)
                reset()
              }}
              placeholder={tr('可选主配置路径 (-c)', 'Optional config path (-c)')}
            />
            <button onClick={() => void go(() => action('detect'))}>{tr('版本与路径', 'Build & paths')}</button>
            <button className="action" onClick={() => void go(() => action('inspect'))}>
              {tr('读取路由', 'Inspect routes')}
            </button>
            <button onClick={() => void go(() => action('check'))}>{tr('校验', 'Validate')}</button>
            <button onClick={() => void go(() => action('reload'))}>{tr('校验并重载', 'Validate & reload')}</button>
          </div>
          <div className="row">
            <input list="nginx-logs" value={log} onChange={(e) => logs(e.target.value)} />
            <datalist id="nginx-logs">
              {overview.logs.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <button onClick={() => void go(async () => mask((await run('tail -n 100 ' + remotePath(log))).stdout))}>
              {tr('最近 100 行', 'Last 100 lines')}
            </button>
            <button disabled={!routes.length} onClick={diagnose}>
              {tr('AI 诊断草稿', 'AI diagnosis draft')}
            </button>
          </div>
        </fieldset>
        {out && <pre>{out}</pre>}
      </section>
      {!!overview.files.length && (
        <section>
          <div className="row service-scroll">
            {overview.files.map((f) => (
              <button disabled={busy || dirty} key={f} onClick={() => void go(() => load(f))}>
                {f}
              </button>
            ))}
          </div>
          {routes.map((r, i) => (
            <div className="row service-link" key={i}>
              <button title={r.file} disabled={busy || dirty} onClick={() => void go(() => load(r.file))}>
                {r.domain} {r.location}
              </button>
              → {r.target} <small>{r.servers.join(', ')}</small>
            </div>
          ))}
          {[...overview.pools].map(([k, v]) => (
            <p key={k}>
              upstream {k} · {v.join(', ')}
            </p>
          ))}
        </section>
      )}
      {file && (
        <section>
          <div className="row">
            <strong>{file.path}</strong>
            <button onClick={() => reveal(!visible)}>{visible ? tr('脱敏', 'Mask') : tr('显示并编辑', 'Show & edit')}</button>
            {dirty && (
              <button disabled={busy} onClick={() => change(file.content)}>
                {tr('放弃修改', 'Discard')}
              </button>
            )}
            {backup && (
              <button
                disabled={busy || dirty}
                onClick={() =>
                  void go(async () => {
                    change((await read(backup)).content)
                    reveal(true)
                  })
                }
              >
                {tr('从备份恢复到草稿', 'Restore backup to draft')}
              </button>
            )}
            <button disabled={busy || !dirty || !draft.trim()} onClick={() => void go(save)}>
              {tr('备份并保存', 'Back up & save')}
            </button>
          </div>
          {backup && <p>{backup}</p>}
          {visible ? <CodeEditor readOnly={busy} height={340} value={draft} onChange={change} /> : <pre>{mask(draft)}</pre>}
        </section>
      )}
    </>
  )
}
