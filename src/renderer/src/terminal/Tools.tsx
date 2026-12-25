import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import type { QueryFavorite, SftpListResult } from '@shared/types'
import { defaultInspection, fileKind, palette, quoteSh, safePath } from '@shared/terminal'
import { expand } from '@shared/studio'
import { api } from '../lib/utils'
import { tr } from '../lib/dbText'
import { aiDraft, download, error, project } from '../studio/state'
import { useApp } from '../store/appStore'
import { downloadFile, forward, openFile, pathOf, sftp, upload } from './paths'
import { scrub, type Session } from './session'

function Saved({ s, value, kind, choose }: { s: Session; value: string; kind: 'cwd' | 'check'; choose: (v: string) => void }) {
  const [list, set] = useState<QueryFavorite[]>([])
  const prefix = '[' + kind + '] '
  const load = () =>
    api.favorites.list('shell', s.cid || null).then((a) => set(a.filter((f) => f.connectionId === (s.cid || null) && f.name.startsWith(prefix))))
  useEffect(() => {
    void load().catch(error)
  }, [s, kind])
  async function save() {
    if (!value.trim() || list.some((f) => f.content === value)) return
    await api.favorites.save({ module: 'shell', connectionId: s.cid || null, name: prefix + value.slice(0, 55), content: value })
    await load()
  }
  return (
    <div className="space-y-1">
      <button disabled={!value} onClick={() => void save().catch(error)}>
        ★ {kind === 'cwd' ? tr('收藏路径', 'Save path') : tr('保存巡检模板', 'Save inspection')}
      </button>
      {list.map((f) => (
        <div className="flex gap-1" key={f.id}>
          <button className="min-w-0 flex-1" onClick={() => choose(f.content)} title={f.content}>
            <span className="truncate">{f.name.slice(prefix.length)}</span>
          </button>
          <button onClick={() => void api.favorites.remove(f.id).then(load).catch(error)}>×</button>
        </div>
      ))}
    </div>
  )
}
export function Files({ s }: { s: Session }) {
  const { cwd, selectedPath, follow } = useStore(s.state)
  const [dir, setDir] = useState<SftpListResult>()
  const [port, setPort] = useState('')
  const { files, theme } = palette(s.prefs, useApp((a) => a.themeResolved) === 'dark')
  const path = selectedPath || cwd
  const match = path.match(/^(.+?):(\d+)(?::\d+)?$/)
  const file = match ? match[1] : path
  const select = (v: string) => s.set({ selectedPath: v })
  const list = async (target: string) => {
    const result = s.cid ? await api.sftp.list(s.cid, target) : await api.sftp.localList(target)
    setDir(result)
    select(result.path)
  }
  const jump = async () => {
    const full = pathOf(s, file)
    if (!s.cid && /Win/.test(navigator.platform)) {
      if (s.shell === 'cmd') {
        if (/["%!]/.test(full)) throw Error('Invalid cmd path')
        await s.submit('cd /d "' + full + '"')
      } else await s.submit("Set-Location -LiteralPath '" + full.replaceAll("'", "''") + "'")
    } else await s.submit('cd -- ' + quoteSh(full))
  }
  const followDir = async () => {
    if (follow) {
      const app = useApp.getState()
      for (const tab of app.tabs) if (tab.params.followTerminal === s.id) app.updateTabParams(tab.id, { followTerminal: undefined })
      s.set({ follow: false })
      return
    }
    if (!cwd) await s.refreshDirectory()
    sftp(s, s.get().cwd, true)
  }
  return (
    <>
      <p>
        {tr(
          '点击目录浏览，右键选中文本可定位文件。SSH 未集成时可用 SFTP 主目录。',
          'Browse folders or right-click selected paths. SSH without integration can use SFTP home.'
        )}
      </p>
      <input className="w-full font-mono" placeholder="/path/file:42" value={path} onChange={(e) => select(e.target.value)} />
      <div className="wb-row">
        <button
          onClick={() => {
            select('')
            void s.refreshDirectory().catch(error)
          }}
        >
          {tr('当前目录', 'Current folder')}
        </button>
        <button
          disabled={!path}
          onClick={() =>
            void Promise.resolve()
              .then(() => list(pathOf(s, file)))
              .catch(error)
          }
        >
          {tr('浏览', 'Browse')}
        </button>
        <button disabled={!path} onClick={() => void jump().catch(error)}>
          cd
        </button>
        <button disabled={!path} onClick={() => void openFile(s, file, match ? +match[2] : undefined, true).catch(error)}>
          {tr('打开', 'Open')}
        </button>
        {s.cid && (
          <>
            <button onClick={() => sftp(s, path || '.')}>SFTP</button>
            <button data-active={follow} onClick={() => void followDir().catch(error)}>
              {follow ? tr('停止跟随', 'Unfollow') : tr('跟随终端', 'Follow terminal')}
            </button>
            <button disabled={!path} onClick={() => void upload(s, file).catch(error)}>
              {tr('上传到目录', 'Upload here')}
            </button>
            <button disabled={!path} onClick={() => void downloadFile(s, file).catch(error)}>
              {tr('下载', 'Download')}
            </button>
            <button disabled={!path} onClick={() => void openFile(s, file).catch(error)}>
              {tr('查看日志', 'View log')}
            </button>
          </>
        )}
      </div>
      {dir && (
        <div className="max-h-80 overflow-auto rounded-lg p-2 font-mono" style={{ background: theme.background, color: theme.foreground }}>
          {dir.parent && <button onClick={() => void list(dir.parent!).catch(error)}>..</button>}
          {dir.entries.map((f) => {
            const mode =
              (f.type === 'directory' ? 'd' : f.type === 'symlink' ? 'l' : '-') +
              (f.mode == null ? '' : (f.mode & 511) === 0 ? '---------' : f.mode & 73 ? 'x' : '')
            const kind = fileKind(f.name, mode)
            return (
              <div key={f.path}>
                <button
                  className="w-full min-w-0"
                  style={{ color: files[kind], background: 'transparent', fontWeight: f.type === 'directory' ? 700 : 400 }}
                  title={f.permissions + ' ' + f.path}
                  onClick={() => (f.type === 'directory' ? void list(f.path).catch(error) : select(f.path))}
                >
                  <span className="truncate">
                    {f.name}
                    {f.type === 'directory' ? '/' : kind === 'executable' ? '*' : ''}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
      )}
      <Saved s={s} kind="cwd" value={path} choose={select} />
      {s.cid && (
        <div className="wb-row">
          <input className="w-24" type="number" placeholder="8080" value={port} onChange={(e) => setPort(e.target.value)} />
          <button disabled={!Number.isInteger(+port) || +port < 1 || +port > 65535} onClick={() => forward(s, +port)}>
            {tr('新建端口转发', 'New forward')}
          </button>
        </div>
      )}
    </>
  )
}
const queries = {
  ps: 'LC_ALL=C ps -eo pid,pcpu,pmem,comm --sort=-pcpu | head -41',
  disk: 'LC_ALL=C df -hP',
  units: 'systemctl list-units --type=service --all --no-pager --no-legend --plain | head -100'
}
export function Operations({ s }: { s: Session }) {
  const { monitoring, cwd } = useStore(s.state)
  const [mode, switchTo] = useState(''),
    [output, show] = useState('')
  const [busy, wait] = useState(false)
  const [tmux, name] = useState('workbench')
  const [check, edit] = useState(defaultInspection)
  const [unit, pick] = useState('')
  const exec = async (command: string, view = 'text') => {
    if (!s.cid || busy) return
    wait(true)
    try {
      const result = await api.ssh.exec(s.cid, command, true, false)
      switchTo(result.code === 0 ? view : 'text')
      show(scrub((result.stdout + '\n' + result.stderr).slice(0, 64000)).trim() || 'exit ' + result.code)
    } finally {
      wait(false)
    }
  }
  const send = (cmd: string, view?: string) => void exec(cmd, view).catch(error)
  const rows = output.split('\n').map((l) => l.trim().split(/\s+/))
  return (
    <>
      <div className="wb-row">
        <button data-active={monitoring} onClick={() => void s.monitor()}>
          {monitoring ? tr('停止监控', 'Stop metrics') : tr('监控 5 分钟', 'Monitor for 5 min')}
        </button>
        {(Object.keys(queries) as (keyof typeof queries)[]).map((k, i) => (
          <button key={k} disabled={busy} data-active={mode === k} onClick={() => send(queries[k], k)}>
            {tr(['进程', '磁盘', '服务'][i], ['Processes', 'Disk', 'Services'][i])}
          </button>
        ))}
      </div>
      <p>{tr('Linux · 在单独的 SSH 通道运行，每次操作需确认。', 'Linux · Separate SSH channel with confirmation for each action.')}</p>
      {busy && <p>{tr('等待响应…', 'Waiting…')}</p>}
      {mode === 'ps' && (
        <div className="max-h-64 overflow-auto">
          <strong>PID · CPU% · RAM% · COMMAND</strong>
          {rows.slice(1).map(
            ([pid, cpu, mem, ...cmd]) =>
              /^\d+$/.test(pid) && (
                <div key={pid} className="flex items-center gap-1 py-1 font-mono">
                  <span className="flex-1 truncate">
                    {pid} · {cpu} · {mem} · {cmd.join(' ')}
                  </span>
                  <button disabled={busy || +pid <= 1} onClick={() => send('kill -TERM ' + pid)}>
                    TERM
                  </button>
                </div>
              )
          )}
        </div>
      )}
      {mode === 'disk' &&
        rows.slice(1).map(([fs, total, used, , pct, ...mount], i) => (
          <div key={i} className="break-all">
            {mount.join(' ')} · {fs} · {used}/{total} · {pct}
            <progress className="w-full" max={100} value={parseInt(pct) || 0} />
          </div>
        ))}
      {mode === 'units' && (
        <select className="w-full" onChange={(e) => pick(e.target.value)} value={unit}>
          <option value="">systemd</option>
          {rows.map(([u, , a]) => (
            <option key={u} value={u}>
              {u} · {a}
            </option>
          ))}
        </select>
      )}
      {unit && (
        <div className="wb-row">
          <strong className="break-all">{unit}</strong>
          {['status', 'start', 'restart', 'stop'].map((verb) => (
            <button
              key={verb}
              disabled={busy || !/^[a-zA-Z0-9_][a-zA-Z0-9_@.-]*\.service$/.test(unit)}
              onClick={() => send('systemctl ' + verb + ' --no-pager -- ' + unit)}
            >
              {verb}
            </button>
          ))}
        </div>
      )}
      {mode === 'text' && <pre>{output}</pre>}
      {output && (
        <div className="wb-row">
          <button onClick={() => download('server.txt', output)}>{tr('导出', 'Export')}</button>
          <AiAction size="xs" onClick={() => aiDraft(tr('分析以下服务器输出\n', 'Analyze this server output\n') + output)}>{aiText('AI.output')}</AiAction>
        </div>
      )}
      <h3>tmux</h3>
      <div className="wb-row">
        <input className="flex-1" value={tmux} onChange={(e) => name(e.target.value)} />
        <button
          disabled={!/^[a-zA-Z0-9_][\w-]{0,48}$/.test(tmux)}
          onClick={() => void s.submit('tmux new-session -A -s ' + tmux + (safePath(cwd) ? ' -c ' + quoteSh(cwd) : '')).catch(error)}
        >
          {tr('创建或恢复', 'Create or attach')}
        </button>
      </div>
      <h3>{tr('自定义巡检', 'Custom inspection')}</h3>
      <textarea maxLength={4000} rows={4} value={check} onChange={(e) => edit(e.target.value)} />
      <button disabled={busy || !check.trim()} onClick={() => send(expand(check, project()?.variables))}>
        {tr('预览并执行', 'Review & run')}
      </button>
      <Saved s={s} kind="check" value={check} choose={edit} />
    </>
  )
}
