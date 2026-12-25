import { AiAction } from '../components/AiAction'
import { useEffect, useState } from 'react'
import { useStore } from 'zustand'
import { Activity, ChevronRight, CircleDot, FolderOpen, History, Radio, Settings2, SquareTerminal, X, RefreshCw } from 'lucide-react'
import { environmentBadge, palette, quoteSh, cleanRecord } from '@shared/terminal'
import type { WorkspaceTab } from '@shared/types'
import { tr } from '../lib/dbText'
import { useApp } from '../store/appStore'
import { openLocalTerminal, openSshTerminal } from '../lib/terminal'
import { aiDraft, download, error } from '../studio/state'
import { Session, live, scrub, type Panel, type Frame } from './session'
import { commandTokens } from './highlights'
import { Files, Operations } from './Tools'
import './terminal.css'

type Props = { s: Session; tab: WorkspaceTab }
const items = () =>
  ({
    commands: [SquareTerminal, tr('命令助手', 'Commands')],
    blocks: [History, tr('历史与输出', 'History & output')],
    files: [FolderOpen, tr('文件与目录', 'Files & folders')],
    ops: [Activity, tr('服务器管理', 'Server')],
    record: [CircleDot, tr('录制与回放', 'Record & replay')],
    broadcast: [Radio, tr('广播命令', 'Broadcast')],
    settings: [Settings2, tr('会话设置', 'Session settings')]
  }) as const
const duration = (ms: number) =>
  ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + 'm ' + Math.floor((ms / 1000) % 60) + 's'
function Elapsed({ at }: { at: number }) {
  const [now, set] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return <span>{duration(Math.max(0, now - at))}</span>
}
const run = (s: Session, command: string) => void s.submit(command).catch(error)
export function SessionBar({ s, tab }: Props) {
  const state = useStore(s.state),
    { cwd, panel, hint, metrics: m, last } = state
  const p = s.prefs
  const show = (next: Panel) => s.set({ panel: next === panel ? null : next })
  const segments = cwd.split('/').filter(Boolean)
  const target = tab.params.terminalCwd
  return (
    <div className="wb-term-bar" data-phase={state.phase}>
      <button
        onClick={() => (state.phase === 'ready' ? void s.refreshDirectory().catch(error) : s.reconnect())}
        disabled={state.phase === 'connecting'}
        title={tr('刷新目录或测试 SFTP 延迟', 'Refresh directory or probe SFTP latency')}
      >
        <span className={state.phase === 'ready' ? 'text-green-500' : 'text-orange-500'}>●</span>{' '}
        {state.phase === 'ready'
          ? state.latency !== undefined
            ? state.latency + ' ms'
            : s.cid
              ? 'SSH'
              : s.shell
          : state.phase + (state.retry ? ' ' + state.retry + '/3' : '')}
      </button>
      {s.cid && target && target !== cwd && <button onClick={() => run(s, 'cd -- ' + quoteSh(target))}>cd {target}</button>}
      {p.mode === 'deep' && !state.enhanced && (
        <button className="text-primary" onClick={() => show('settings')}>
          {tr('启用增强', 'Enable integration')}
        </button>
      )}
      <div className="wb-readout">
        {p.showStatus && p.mode !== 'native' && (
          <>
            {cwd && (
              <div className="flex items-center" title={cwd}>
                {cwd.startsWith('/') && <button onClick={() => s.set({ panel: 'files', selectedPath: '/' })}>/</button>}
                {segments.map((part, i) =>
                  i < segments.length - 3 ? (
                    i === 0 ? (
                      <span key={i}>…</span>
                    ) : null
                  ) : (
                    <button
                      key={i}
                      onClick={() =>
                        s.set({ panel: 'files', selectedPath: (cwd.startsWith('/') ? '/' : '') + segments.slice(0, i + 1).join('/') })
                      }
                    >
                      <ChevronRight size={11} />
                      {part}
                    </button>
                  )
                )}
              </div>
            )}
            {state.at > 0 && state.phase === 'ready' && <Elapsed at={state.at} />}
            {last && (
              <button className={last.code ? 'text-destructive' : 'text-green-600'} onClick={() => show('blocks')}>
                exit {last.code} · {duration(last.ms)}
              </button>
            )}
            {m && state.monitoring && (
              <button onClick={() => show('ops')}>
                CPU {m.cpu ?? '–'}% · RAM {m.ram ?? '–'}% · / {m.disk ?? '–'}% · ↑{Math.round(m.up / 1024)} ↓{Math.round(m.down / 1024)} KiB/s
              </button>
            )}
            {hint && (
              <span className="font-mono text-primary" title={hint}>
                → {hint}
              </span>
            )}
          </>
        )}
      </div>
      <div className="ml-auto flex items-center">
        {(Object.keys(items()) as NonNullable<Panel>[]).map((k) => {
          if (k === 'ops' && !s.cid) return null
          const [Icon, label] = items()[k]
          return (
            <button data-panel={k} key={k} title={label} aria-label={label} data-active={panel === k} onClick={() => show(k)}>
              <Icon size={14} />
              {k === 'record' && state.recording && <strong className="text-destructive">REC</strong>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function Dock({ s, tab }: Props) {
  const panel = useStore(s.state, (t) => t.panel)
  if (!panel) return null
  return (
    <aside className="wb-terminal wb-dock" data-dock={panel}>
      <header className="wb-row">
        <strong className="mr-auto">{items()[panel][1]}</strong>
        <button title={tr('关闭', 'Close')} onClick={() => s.set({ panel: null })}>
          <X size={14} />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {panel === 'settings' ? (
          <Preferences s={s} tab={tab} />
        ) : panel === 'files' ? (
          <Files s={s} />
        ) : panel === 'ops' ? (
          <Operations s={s} />
        ) : panel === 'record' ? (
          <Recorder s={s} />
        ) : panel === 'broadcast' ? (
          <Broadcast s={s} />
        ) : (
          <Commands s={s} blocks={panel === 'blocks'} />
        )}
      </div>
    </aside>
  )
}
function Preferences({ s, tab }: Props) {
  const app = useApp.getState(),
    { enhanced, cwd } = useStore(s.state)
  const [ps, setPS] = useState(['pwsh', 'powershell'].includes(s.shell) || (!s.cid && /Win/.test(navigator.platform)))
  const [name, setName] = useState(tab.title)
  const env = environmentBadge(app.envOf(s.conn?.environmentId))
  return (
    <>
      <div className="wb-row">
        <input className="flex-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <button disabled={!name.trim()} onClick={() => app.updateTab(tab.id, { title: name.trim() })}>
          {tr('重命名', 'Rename')}
        </button>
      </div>
      <div className="wb-row">
        {['', '◆', '⚡', '★', '●', '⌘'].map((icon) => (
          <button key={icon} onClick={() => app.updateTabParams(tab.id, { termIcon: icon })}>
            {icon || '–'}
          </button>
        ))}
        <input
          aria-label="Tab color"
          type="color"
          value={tab.params.groupColor || env.color}
          onChange={(e) => app.updateTabParams(tab.id, { groupColor: e.target.value })}
        />
      </div>
      <div className="wb-row">
        <button
          onClick={() => {
            if (s.conn) openSshTerminal(s.conn, cwd)
            else if (!s.cid) openLocalTerminal(s.shell, cwd)
          }}
        >
          {tr('复制会话', 'Duplicate session')}
        </button>
        <button
          data-terminal-settings
          onClick={() => {
            app.setSettingsPath('terminal')
            app.setActiveModule('settings')
          }}
        >
          {tr('打开终端设置', 'Terminal settings')}
        </button>
      </div>
      <h3>{tr('Shell 集成', 'Shell integration')}</h3>
      {enhanced ? (
        <p>{tr('已检测到命令标记。重连以清除本次会话的增强。', 'Prompt markers detected. Reconnect to reset the session.')}</p>
      ) : s.prefs.mode !== 'deep' ? (
        <p>
          {tr(
            '要使用历史建议、命令块和目录跟随，请在终端设置选择深度增强，再回到此处启用。',
            'Select Deep in Terminal settings, then return here to enable suggestions, command blocks and directory tracking.'
          )}
        </p>
      ) : (
        <>
          <p>
            {tr(
              '只在空闲的 Shell 提示符下启用。初始化仅对当前会话生效，命令可能被 Shell 历史记录。',
              'Only enable at an idle shell prompt. Initialization is session-only and may appear in shell history.'
            )}
          </p>
          <div className="wb-row">
            <select value={ps ? 'ps' : 'unix'} onChange={(e) => setPS(e.target.value === 'ps')}>
              <option value="unix">Bash / Zsh</option>
              <option value="ps">PowerShell 7</option>
            </select>
            <button data-enable-integration data-active="true" onClick={() => void s.install(ps).catch(error)}>
              {tr('预览并启用', 'Review & enable')}
            </button>
          </div>
        </>
      )}
      <button onClick={() => s.reconnect()}>
        <RefreshCw size={13} /> {tr('重新连接', 'Reconnect')}
      </button>
    </>
  )
}
function Commands({ s, blocks }: { s: Session; blocks: boolean }) {
  const { draft, last } = useStore(s.state)
  const [q, setQuery] = useState('')
  const colors = palette(s.prefs, useApp((a) => a.themeResolved) === 'dark').theme
  const entries = s.history.filter((b) => (b.command + '\n' + b.output).toLowerCase().includes(q.toLowerCase()))
  const tokens = commandTokens(draft)
  const copy = (value: string) => void navigator.clipboard.writeText(value).catch(error)
  return (
    <>
      {!blocks && (
        <>
          <textarea
            placeholder={tr('命令或交给 AI 的需求', 'Command or AI request')}
            rows={4}
            value={draft}
            onChange={(e) => s.set({ draft: e.target.value })}
          />
          {draft && (
            <pre style={{ background: colors.background, color: colors.foreground }}>
              {tokens.map((t) => (
                <span
                  key={t.index}
                  style={{
                    color: {
                      command: colors.green,
                      flag: colors.blue,
                      variable: colors.magenta,
                      literal: colors.yellow,
                      arg: colors.foreground
                    }[t.kind]
                  }}
                >
                  {t.text}{' '}
                </span>
              ))}
            </pre>
          )}
          <div className="wb-row">
            <button disabled={!draft.trim()} data-active="true" onClick={() => run(s, draft)}>
              {tr('确认执行', 'Review & run')}
            </button>
            <AiAction size="xs"
              disabled={!draft.trim()}
              onClick={() =>
                aiDraft(
                  tr(
                    '生成或补全以下 Shell 命令，说明风险，不执行。\n',
                    'Generate or complete this shell command and explain the risks. Do not execute.\n'
                  ) + scrub(draft)
                )
              }
            >{tr('生成命令', 'Generate command')}</AiAction>
            <AiAction size="xs"
              disabled={!draft && !last}
              onClick={() =>
                aiDraft(
                  tr('分析以下命令或日志，提供排查建议。\n', 'Analyze this command or log and suggest diagnostics.\n') +
                    scrub(draft || last?.output || '')
                )
              }
            >{tr('分析输出', 'Analyze output')}</AiAction>
          </div>
        </>
      )}
      <input
        className="w-full"
        type="search"
        placeholder={tr('搜索当前主机历史与输出', 'Search host history and output')}
        value={q}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!entries.length && (
        <p>
          {tr(
            '暂无匹配记录。命令块需要 Shell 集成，历史仅在当前窗口内保留。',
            'No matches. Command blocks require shell integration and stay in this window.'
          )}
        </p>
      )}
      {entries.map((b) => (
        <details key={b.at} className="space-y-2 rounded-lg border border-border p-2">
          <summary className="cursor-pointer break-all font-mono">
            <span style={{ color: b.code ? '#ed6565' : '#22ad79' }}>
              {b.code} · {duration(b.ms)}
            </span>{' '}
            {b.command}
          </summary>
          <pre>{b.output}</pre>
          <div className="wb-row">
            <button onClick={() => s.set({ panel: 'commands', draft: b.command })}>{tr('编辑', 'Edit')}</button>
            <button onClick={() => run(s, b.command)}>{tr('重跑', 'Rerun')}</button>
            <button onClick={() => copy(b.command)}>{tr('复制命令', 'Copy')}</button>
            <button onClick={() => copy(b.output)}>{tr('复制输出', 'Copy output')}</button>
            <AiAction size="xs"
              onClick={() =>
                aiDraft(
                  tr('分析退出码和输出，建议修复步骤。\n', 'Diagnose the exit status and output.\n') +
                    scrub(b.command + '\nexit ' + b.code + '\n' + b.output)
                )
              }
            >{tr('诊断命令', 'Diagnose command')}</AiAction>
          </div>
        </details>
      ))}
      {entries.length > 0 && (
        <div className="wb-row">
          <button
            onClick={() => download('terminal.txt', entries.map((b) => '$ ' + b.command + '\n' + b.output + '\nexit ' + b.code).join('\n\n'))}
          >
            {tr('导出结果', 'Export results')}
          </button>
          <button onClick={() => s.clear()}>{tr('清空历史', 'Clear history')}</button>
        </div>
      )}
    </>
  )
}
function Broadcast({ s }: { s: Session }) {
  const [targets, set] = useState<Session[]>([])
  const [cmd, edit] = useState('')
  const [busy, wait] = useState(false)
  const label = (t: Session) =>
    [environmentBadge(useApp.getState().envOf(t.conn?.environmentId)).code, t.name, t.conn?.config.host, t.id.slice(-8)]
      .filter(Boolean)
      .join(' · ')
  async function send() {
    wait(true)
    try {
      if (
        !(await useApp.getState().confirm({
          title: tr('确认广播到所选终端', 'Confirm broadcast'),
          details: [...targets.map(label), scrub(cmd)],
          requireCheck: tr('已确认所有目标均在空闲提示符', 'All selected shells are idle'),
          tone: 'danger'
        }))
      )
        return
      for (const t of targets) if (live.get(t.id) === t && t.get().phase === 'ready') await t.submit(cmd)
      set([])
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <p>
        {tr(
          '仅向选中的会话发送一次，逐台确认。不会同步键盘输入。',
          'One command per selected session, confirmed individually. Keystrokes are private.'
        )}
      </p>
      {[...live.values()]
        .filter((t) => t.get().phase === 'ready')
        .map((t) => (
          <label className="break-all" key={t.id}>
            <input
              disabled={busy}
              type="checkbox"
              checked={targets.includes(t)}
              onChange={(e) => set(e.target.checked ? [...targets, t] : targets.filter((x) => x !== t))}
            />
            {label(t)} {s === t ? '●' : ''}
          </label>
        ))}
      <textarea rows={4} disabled={busy} value={cmd} onChange={(e) => edit(e.target.value)} />
      <button disabled={busy || !targets.length || !cmd.trim()} onClick={() => void send().catch(error)}>
        {tr('预览广播', 'Review broadcast')} · {targets.length}
      </button>
    </>
  )
}
function Recorder({ s }: { s: Session }) {
  const { frames, recording } = useStore(s.state)
  const [playing, play] = useState(false),
    [index, seek] = useState(0)
  useEffect(() => {
    if (!playing || index >= frames.length) {
      play(false)
      return
    }
    const timer = setTimeout(() => seek(index + 1), Math.max(10, Math.min(2000, frames[index].ms - (frames[index - 1]?.ms || 0))))
    return () => clearTimeout(timer)
  }, [frames, playing, index])
  const start = async () => {
    if (
      await useApp.getState().confirm({
        title: tr('开始录制输出', 'Record output'),
        message: tr(
          '将替换上次录制。敏感信息可能无法完全识别，导出前请核对。',
          'Replaces the previous recording. Review for missed secrets before export.'
        ),
        tone: 'danger'
      })
    ) {
      play(false)
      seek(0)
      s.startRecord()
    }
  }
  async function read(file: File) {
    if (file.size > 4000000) throw Error('File too large')
    const data: Frame[] = JSON.parse(await file.text())
    if (!Array.isArray(data) || data.length > 5000 || !data.every((f) => typeof f?.line === 'string' && Number.isFinite(f.ms)))
      throw Error('Invalid recording')
    play(false)
    seek(0)
    s.set({ frames: data.map((f) => ({ ms: f.ms, line: cleanRecord(f.line) })) })
  }
  return (
    <>
      <p>
        {tr(
          '仅记录主屏幕换行输出，最多 5,000 行或约 50 万字符。回放会压缩停顿。',
          'Normal-screen text output only. Up to 5,000 lines or about 500k characters. Replay shortens pauses.'
        )}
      </p>
      <div className="wb-row">
        <button
          data-record-toggle
          disabled={!recording && s.get().phase !== 'ready'}
          onClick={() => (recording ? s.stopRecord() : void start().catch(error))}
        >
          {recording ? tr('停止录制', 'Stop') : tr('开始录制', 'Record')}
        </button>
        {!recording && (
          <label>
            {tr('导入', 'Import')}
            <input
              className="max-w-44"
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void read(f).catch(error)
              }}
            />
          </label>
        )}
      </div>
      {!!frames.length && (
        <>
          <div className="wb-row">
            <button
              onClick={() => {
                if (index >= frames.length) seek(0)
                play(!playing)
              }}
            >
              {playing ? tr('暂停', 'Pause') : tr('回放', 'Play')}
            </button>
            <button onClick={() => download('terminal.json', JSON.stringify(frames))}>{tr('导出', 'Export')}</button>
            <button onClick={() => s.set({ frames: [] })}>{tr('清除', 'Clear')}</button>
          </div>
          <input type="range" min={0} max={frames.length} value={index} onChange={(e) => seek(+e.target.value)} /> {index}/{frames.length}
          <pre>
            {frames
              .slice(Math.max(0, index - 60), index)
              .map((f) => f.line)
              .join('\n')}
          </pre>
        </>
      )}
    </>
  )
}
