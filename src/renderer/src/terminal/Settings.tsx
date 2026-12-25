import { useState } from 'react'
import { fileKinds, palette, profile, themes, type TerminalOptions, type TerminalProfile } from '@shared/terminal'
import { useApp } from '../store/appStore'
import { useStudio, error } from '../studio/state'
import { tr } from '../lib/dbText'
import { api } from '../lib/utils'
import { compileRules } from './highlights'
import './terminal.css'

export function TerminalSettings() {
  const settings = useApp((s) => s.settings),
    dark = useApp((s) => s.themeResolved) === 'dark'
  const ssh = useApp((s) => s.connections).filter((c) => c.kind === 'ssh')
  const [scope, select] = useState('local')
  const [project, setProject] = useState('')
  const projects = useStudio((s) => s.library.projects)
  const opts = settings.terminalOptions || {}
  const p = profile(settings, scope === 'local' ? undefined : scope)
  const save = (change: TerminalOptions) =>
    void useApp
      .getState()
      .updateSettings({ terminalOptions: { ...opts, ...change } })
      .catch(error)
  const update = (change: Partial<TerminalProfile>) => save({ profiles: { ...opts.profiles, [scope]: { ...p, ...change } } })
  const { theme, files } = palette(p, dark)
  const local = project ? opts.projects?.[project] : opts
  const startup = (shell = '', cwd = '') =>
    project ? save({ projects: { ...opts.projects, [project]: { shell, cwd } } }) : save({ shell, cwd })
  const names = ['目录', '文件', '可执行', '链接', '失效链接', '压缩包', '媒体', '隐藏', '配置', '权限位全空']
  const samples = ['src/', 'README', 'deploy*', 'current@', 'old@', 'app.zip', 'logo.svg', '.gitignore', 'app.yml', 'locked']
  return (
    <section className="wb-terminal space-y-4 text-[13px]">
      <h2 className="text-base font-semibold">{tr('终端外观与交互', 'Terminal appearance & interaction')}</h2>
      <div className="wb-row">
        <select aria-label="Terminal profile" value={scope} onChange={(e) => select(e.target.value)}>
          <option value="local">{tr('本地终端', 'Local terminal')}</option>
          <option value="ssh">{tr('SSH 默认', 'SSH defaults')}</option>
          {ssh.map((c) => (
            <option key={c.id} value={c.id}>
              SSH · {c.name}
            </option>
          ))}
        </select>
        <button
          onClick={() => {
            const profiles = { ...opts.profiles }
            delete profiles[scope]
            save({ profiles })
          }}
        >
          {['local', 'ssh'].includes(scope) ? tr('恢复默认', 'Reset') : tr('继承 SSH 默认', 'Use SSH defaults')}
        </button>
      </div>
      <div className="wb-row">
        {(['native', 'standard', 'deep'] as const).map((mode, i) => (
          <button key={mode} data-active={mode === p.mode} onClick={() => update({ mode })}>
            {tr(['原生', '标准', '深度增强'][i], mode)}
          </button>
        ))}
      </div>
      <p className="text-muted-foreground">
        {p.mode === 'native'
          ? tr('仅保留终端原始配色和安全确认。', 'Original terminal colors and safety prompts.')
          : p.mode === 'standard'
            ? tr(
                '保留 ANSI 配色，识别长列表、日志与路径。不执行初始化命令。',
                'Preserve ANSI colors and highlight listings, logs and paths. No shell initialization.'
              )
            : tr(
                '在终端工具栏手动启用当前会话，支持 Bash、Zsh 和 PowerShell 7。重新连接可恢复原提示符。',
                'Enable from each terminal toolbar for Bash, Zsh or PowerShell 7. Reconnect to restore your prompt.'
              )}
      </p>
      <div className="rounded-xl p-4 font-mono leading-6" style={{ background: theme.background, color: theme.foreground }}>
        <div style={{ color: theme.green }}>
          dev@workbench <span style={{ color: theme.blue }}>~/app</span> <span style={{ color: theme.magenta }}>git:(main)</span>
          {p.prompt === 'double' && <br />} $ ls
        </div>
        <div className="flex flex-wrap gap-x-4">
          {fileKinds.map((k, i) => (
            <span key={k} style={{ color: files[k], fontWeight: k === 'directory' ? 700 : 400 }}>
              {samples[i]}
            </span>
          ))}
        </div>
        <span style={{ color: theme.yellow }}>WARN</span> <span style={{ color: theme.cyan }}>traceId=41db</span>{' '}
        <span style={{ color: theme.red }}>HTTP/1.1 503</span>
      </div>
      <div className="wb-row">
        <label>
          {tr('配色', 'Theme')}{' '}
          <select value={p.theme} disabled={p.mode === 'native'} onChange={(e) => update({ theme: e.target.value as TerminalProfile['theme'] })}>
            {Object.keys(themes).map((k) => (
              <option key={k} value={k}>
                {k === 'auto' ? tr('跟随应用', 'Follow app') : k}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('光标', 'Cursor')}{' '}
          <select value={p.cursor} onChange={(e) => update({ cursor: e.target.value as TerminalProfile['cursor'] })}>
            {['block', 'bar', 'underline'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          {tr('回滚行数', 'Scrollback')}{' '}
          <select value={p.scrollback} onChange={(e) => update({ scrollback: +e.target.value })}>
            {[1000, 5000, 10000, 20000, 50000].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {p.mode === 'deep' && (
          <label>
            {tr('提示符', 'Prompt')}{' '}
            <select value={p.prompt} onChange={(e) => update({ prompt: e.target.value as TerminalProfile['prompt'] })}>
              {['original', 'single', 'double'].map((k, i) => (
                <option key={k} value={k}>
                  {tr(['保留原样', '单行', '双行'][i], k)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {p.mode !== 'native' && (
        <>
          <div className="wb-row">
            {fileKinds.map((k, i) => (
              <label key={k}>
                <input type="color" value={files[k]} onChange={(e) => update({ colors: { ...p.colors, [k]: e.target.value } })} />
                {tr(names[i], k)}
              </label>
            ))}
            <button onClick={() => update({ colors: {} })}>{tr('重置颜色', 'Reset colors')}</button>
          </div>
          <div className="wb-row">
            {(['paths', 'logs', 'links', 'suggestions', 'autoCopy', 'showStatus', 'autoReconnect'] as const).map((k, i) =>
              scope === 'local' && k === 'autoReconnect' ? null : (
                <label key={k}>
                  <input type="checkbox" checked={p[k]} onChange={(e) => update({ [k]: e.target.checked })} />
                  {tr(
                    ['文件着色', '日志高亮', '路径链接', '历史建议', '选中复制', '状态栏', '断线重连'][i],
                    ['File colors', 'Log colors', 'Path links', 'Suggestions', 'Copy on selection', 'Status', 'Auto reconnect'][i]
                  )}
                </label>
              )
            )}
          </div>
          <label>
            {tr('长命令通知', 'Long command notifications')}{' '}
            <select value={p.notifySeconds} onChange={(e) => update({ notifySeconds: +e.target.value })}>
              {[0, 5, 15, 30, 60, 120, 300].map((n) => (
                <option key={n} value={n}>
                  {n ? n + ' s' : tr('关闭', 'Off')}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-2">
            <h3>{tr('自定义日志高亮 · RE2 正则', 'Custom log highlights · RE2')}</h3>
            {p.rules.map((rule, i) => {
              const change = (patch: Partial<typeof rule>) => update({ rules: p.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
              return (
                <div key={i} className="wb-row">
                  <input
                    maxLength={160}
                    value={rule.pattern}
                    placeholder="timeout|retry"
                    onChange={(e) => change({ pattern: e.target.value })}
                  />
                  <input type="color" value={rule.color} onChange={(e) => change({ color: e.target.value })} />
                  {rule.pattern && !compileRules({ ...p, rules: [rule] }).length && (
                    <span className="text-destructive">{tr('无效表达式', 'Invalid pattern')}</span>
                  )}
                  <button onClick={() => update({ rules: p.rules.filter((_, j) => j !== i) })}>{tr('移除', 'Remove')}</button>
                </div>
              )
            })}
            <button disabled={p.rules.length >= 12} onClick={() => update({ rules: [...p.rules, { pattern: '', color: theme.yellow }] })}>
              + {tr('添加规则', 'Add rule')}
            </button>
          </div>
        </>
      )}
      {scope === 'local' && (
        <div className="space-y-2 border-t border-border pt-4">
          <h3>{tr('新建本地终端', 'New local terminals')}</h3>
          <div className="wb-row">
            <select value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">{tr('全局默认', 'Global defaults')}</option>
              {projects.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select value={local?.shell || ''} onChange={(e) => startup(e.target.value, local?.cwd)}>
              {project && <option value="">{tr('继承', 'Inherit')}</option>}
              {['system', ...(/Win/.test(navigator.platform) ? ['powershell', 'pwsh', 'cmd'] : ['bash', 'zsh'])].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button
              onClick={() =>
                void api.dialog
                  .pickDirectory()
                  .then((dir) => {
                    if (dir) startup(local?.shell, dir)
                  })
                  .catch(error)
              }
            >
              {tr('选择启动目录', 'Start directory')}
            </button>
            <button onClick={() => startup()}>{tr('重置', 'Reset')}</button>
          </div>
          <p className="break-all font-mono">{local?.cwd || opts.cwd || '~'}</p>
        </div>
      )}
    </section>
  )
}
