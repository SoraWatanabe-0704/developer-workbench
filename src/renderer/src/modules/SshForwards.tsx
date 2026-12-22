import { useEffect, useState } from 'react'
import { Activity, ArrowRight, ArrowRightLeft, CheckCircle2, CircleAlert, CircleStop, Copy, CopyPlus, Pencil, Play, Plus, Radio, RefreshCw, RotateCw, Square, Trash2 } from 'lucide-react'
import type { Connection, PortForwardRule, PortForwardStatus, WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { uiText as t } from '../lib/i18n'
import { api, cn, copyText, errMsg } from '../lib/utils'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select } from '../components/ui'

const ssh = api.ssh
const blank = (connectionId: string): PortForwardRule => ({
  id: '', name: '', localHost: '127.0.0.1', localPort: 0, connectionId, remoteHost: '127.0.0.1', remotePort: 0
})
const label = {
  running: 'SshExtras.Running', stopped: 'SshExtras.Stopped', error: 'Common.Error', starting: 'Forward.starting', all: 'Forward.all'
} as const
const color = { running: 'green', stopped: 'gray', error: 'red', starting: 'blue' } as const
const filters = ['all', 'running', 'stopped', 'error'] as const
const icons = { all: ArrowRightLeft, running: Activity, stopped: CircleStop, error: CircleAlert }
const explain = (message: string) => message.includes('EADDRINUSE') ? t('Forward.occupied')
  : message.includes('需要确认主机指纹') ? t('Forward.trust')
  : message.includes('SSH_DISCONNECTED') ? t('Forward.disconnect') : message
const uptime = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function RuleEditor({ initial, servers, close }: { initial: PortForwardRule; servers: Connection[]; close: () => void }) {
  const [form, setForm] = useState(initial)
  const [local, setLocal] = useState(String(initial.localPort))
  const [remote, setRemote] = useState(initial.remotePort ? String(initial.remotePort) : '')
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>()
  const toast = useApp(s => s.toast)
  const patch = (fields: Partial<PortForwardRule>) => {
    setFeedback(undefined)
    setForm(old => ({ ...old, ...fields }))
  }

  const run = async (action: 'check' | 'test' | 'save' | 'start') => {
    if (busy) return
    setBusy(action)
    setFeedback(undefined)
    try {
      const input = { ...form, name: form.name.trim(), remoteHost: form.remoteHost.trim(), localPort: Number(local), remotePort: Number(remote) }
      if (action !== 'test' && (!/^\d+$/.test(local) || input.localPort > 65535)) throw new Error(t('SshExtras.EnterALocalPortOrFor'))
      if (action === 'check') {
        const ok = await ssh.forwardCheck(input.localPort)
        setFeedback({ ok, text: t(ok ? 'Forward.free' : 'Forward.occupied') })
        return
      }
      if (!input.connectionId || !input.remoteHost || !/^\d+$/.test(remote) || input.remotePort < 1 || input.remotePort > 65535 ||
        (!input.name && action !== 'test')) throw new Error(t('Forward.invalid'))
      if (action === 'test') {
        const latency = await ssh.forwardTest(input)
        setFeedback({ ok: true, text: t('Forward.success', latency) })
        return
      }
      const saved = await ssh.forwardSave(input)
      close()
      if (action === 'start') {
        try { await ssh.forwardStart(saved.id) } catch (e) { toast('error', explain(errMsg(e))) }
      }
    } catch (e) {
      setFeedback({ ok: false, text: explain(errMsg(e)) })
    } finally { setBusy('') }
  }

  return <Modal open width={590} onClose={close} title={t(initial.id ? 'Forward.edit' : 'SshExtras.NewForwardingRule')}
    footer={<>
      <Button variant="ghost" disabled={!!busy} onClick={close}>{t('Common.Cancel')}</Button>
      <Button data-forward-save loading={busy === 'save'} disabled={!!busy} onClick={() => void run('save')}>{t('Common.Save')}</Button>
      <Button data-forward-save-run variant="primary" loading={busy === 'start'} disabled={!!busy} onClick={() => void run('start')}>{t('Forward.saveRun')}</Button>
    </>}>
    <fieldset disabled={!!busy} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field required label={t('Forward.name')}><Input autoFocus data-forward-name maxLength={100} placeholder={t('Forward.example')} value={form.name} onChange={e => patch({ name: e.target.value })} /></Field>
        <Field required label={t('SshExtras.SshConnection')}><Select data-forward-server value={form.connectionId} onChange={e => patch({ connectionId: e.target.value })}>
          {servers.map(s => <option value={s.id} key={s.id}>{s.name} · {s.config.host}</option>)}
        </Select></Field>
      </div>
      <div className="rounded-lg border border-border bg-muted/30 p-3">
        <Field label={t('SshExtras.LocalPort')} hint={t('SshExtras.Auto')}>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs">127.0.0.1 :</span>
            <Input data-forward-local mono type="number" min={0} max={65535} value={local} onChange={e => { setLocal(e.target.value); setFeedback(undefined) }} />
            <Button loading={busy === 'check'} onClick={() => void run('check')}>{t('Forward.check')}</Button>
          </div>
        </Field>
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_105px_auto] items-end gap-2">
          <Field required label={t('SshExtras.RemoteHostAsSeenByThe')}><Input mono maxLength={255} value={form.remoteHost} onChange={e => patch({ remoteHost: e.target.value })} /></Field>
          <Field required label={t('SshExtras.RemotePort')}><Input data-forward-remote mono type="number" min={1} max={65535} value={remote} placeholder="5432" onChange={e => { setRemote(e.target.value); setFeedback(undefined) }} /></Field>
          <Button data-forward-test loading={busy === 'test'} icon={<Radio size={13} />} onClick={() => void run('test')}>{t('Forward.test')}</Button>
        </div>
      </div>
      {feedback && <div role="status" data-forward-ok={feedback.ok} className={cn('flex items-center gap-2 break-all text-xs', feedback.ok ? 'text-emerald-600' : 'text-destructive')}>
        {feedback.ok ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}{feedback.text}
      </div>}
      <p className="text-xs text-muted-foreground">{t('Forward.hint')}</p>
    </fieldset>
  </Modal>
}

export default function SshForwards({ tab }: { tab: WorkspaceTab }) {
  const servers = useApp(s => s.connections).filter(c => c.kind === 'ssh')
  const toast = useApp(s => s.toast)
  const confirm = useApp(s => s.confirm)
  const [rules, setRules] = useState<PortForwardStatus[]>([])
  const [draft, setDraft] = useState<PortForwardRule>()
  const [status, filter] = useState<typeof filters[number]>('all')
  const [server, select] = useState('')
  const [search, setSearch] = useState('')
  const [now, tick] = useState(Date.now)
  const [testing, setTesting] = useState('')
  const fail = (e: unknown) => toast('error', explain(errMsg(e)))
  const refresh = () => ssh.forwardList().then(setRules).catch(fail)

  useEffect(() => {
    const off = ssh.onForward(setRules)
    void refresh()
    return off
  }, [])
  const hasRunning = rules.some(rule => rule.status === 'running')
  useEffect(() => {
    if (!hasRunning) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasRunning])
  useEffect(() => {
    if (!tab.params.connectionId) return
    setDraft(blank(tab.params.connectionId))
    useApp.getState().updateTabParams(tab.id, { connectionId: undefined })
  }, [tab.id, tab.params.connectionId])

  const test = async (rule: PortForwardRule) => {
    setTesting(rule.id)
    try { toast('success', t('Forward.success', await ssh.forwardTest(rule))) }
    catch (e) { fail(e) } finally { setTesting('') }
  }
  const remove = async (rule: PortForwardRule) => {
    if (await confirm({ title: t('Common.Delete'), message: t('Forward.delete', rule.name), tone: 'danger', confirmLabel: t('Common.Delete') })) {
      await ssh.forwardRemove(rule.id)
    }
  }
  const names = new Map(servers.map(c => [c.id, c.name]))
  const selected = names.has(server) ? server : ''
  const term = search.toLowerCase().trim()
  const visible = rules.filter(rule => (!selected || rule.connectionId === selected) && (status === 'all' || rule.status === status) &&
    [rule.name, names.get(rule.connectionId), rule.remoteHost, rule.remotePort, rule.boundPort ?? rule.localPort].join(' ').toLowerCase().includes(term))
  const add = () => setDraft(blank(selected || servers[0]?.id || ''))

  return <div data-forward-page className="h-full space-y-4 overflow-auto bg-background p-4 text-[12.5px]">
    <header className="flex flex-wrap items-center gap-2">
      <ArrowRightLeft size={18} className="text-primary" />
      <h2 className="text-base font-semibold">{t('Forward.title')}</h2>
      <Badge color="blue">SSH -L</Badge>
      <div className="flex-1" />
      <IconButton title={t('Common.Refresh')} onClick={() => void refresh()}><RefreshCw size={14} /></IconButton>
      <Button data-forward-new variant="primary" disabled={!servers.length} icon={<Plus size={14} />} onClick={add}>{t('SshExtras.NewForwardingRule')}</Button>
    </header>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(124px,1fr))] gap-3">
      {filters.map(key => {
        const Icon = icons[key]
        return <button key={key} aria-pressed={status === key} onClick={() => filter(key)}
          className="rounded-xl border border-border bg-card px-4 py-3 text-left hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary/5">
          <span className="flex items-center justify-between gap-1 text-xs text-muted-foreground">{t(label[key])}
            <Icon size={15} className={cn(key === 'running' && 'text-emerald-500', key === 'error' && 'text-destructive', key === 'all' && 'text-primary')} />
          </span>
          <span className="mt-1 block text-2xl font-semibold tabular-nums">{key === 'all' ? rules.length : rules.filter(r => r.status === key).length}</span>
        </button>
      })}
    </div>
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap gap-2 border-b border-border p-3">
        <Input className="min-w-[150px] flex-1" type="search" placeholder={t('Forward.search')} value={search} onChange={e => setSearch(e.target.value)} />
        <Select className="!w-auto max-w-[220px]" aria-label={t('SshExtras.SshConnection')} value={selected} onChange={e => select(e.target.value)}>
          <option value="">{t('Forward.servers')}</option>
          {servers.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
        </Select>
      </div>
      {!visible.length ? <Empty className="min-h-[230px]" icon={<ArrowRightLeft size={26} />}
        title={t(rules.length ? 'Forward.noMatches' : 'SshExtras.NoTunnels')}
        desc={!servers.length ? t('SshExtras.CreateAnSshConnectionFirst') : !rules.length ? t('Forward.empty') : undefined} />
        : <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left">
          <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
            {(['Forward.name', 'Forward.route', 'Forward.status', 'Forward.stats', 'Forward.actions'] as const).map((key, i) =>
              <th key={key} className={cn('px-3 py-2 font-medium', i === 4 && 'text-right')}>{t(key)}</th>)}
          </tr></thead>
          <tbody>{visible.map(rule => {
            const running = rule.status === 'running'
            const starting = rule.status === 'starting'
            const locked = running || starting
            const local = '127.0.0.1:' + (rule.boundPort || rule.localPort || t('Forward.auto'))
            return <tr key={rule.id} data-forward-row={rule.id} data-state={rule.status} className="border-t border-border hover:bg-muted/40">
              <td className="px-3 py-3">
                <div title={rule.name} className="max-w-[200px] truncate font-medium">{rule.name}</div>
                <div className="max-w-[200px] truncate text-xs text-muted-foreground">{names.get(rule.connectionId)}</div>
              </td>
              <td className="px-3 py-3 font-mono text-xs">
                <div className="flex items-center gap-1">{local}
                  <IconButton size="sm" title={t('SshExtras.CopyAddress')} disabled={!rule.boundPort && !rule.localPort}
                    onClick={() => void copyText(local).then(() => toast('success', t('Common.Copied'))).catch(fail)}><Copy size={12} /></IconButton>
                </div>
                <div className="flex items-center gap-1 text-muted-foreground"><ArrowRight size={12} />
                  <span className="max-w-[230px] truncate" title={rule.remoteHost}>{rule.remoteHost}</span>:{rule.remotePort}
                </div>
              </td>
              <td className="px-3 py-3">
                <Badge color={rule.error && running ? 'amber' : color[rule.status]}>{t(label[rule.status])}</Badge>
                {rule.error && <div className="mt-1 max-w-[190px] whitespace-normal break-words text-xs text-destructive">{explain(rule.error)}</div>}
              </td>
              <td className="px-3 py-3 font-mono tabular-nums">{rule.connections}
                <div className="text-xs text-muted-foreground">{rule.startedAt ? uptime(now - rule.startedAt) : '—'}</div>
              </td>
              <td className="px-3 py-3"><div className="flex items-center justify-end gap-0.5">
                <Button size="xs" data-forward-toggle loading={starting} variant={running ? 'outline' : 'primary'}
                  icon={running ? <Square size={11} /> : <Play size={11} />}
                  onClick={() => void (running ? ssh.forwardStop(rule.id) : ssh.forwardStart(rule.id)).catch(fail)}>
                  {t(running ? 'Forward.stop' : 'Forward.start')}
                </Button>
                {running && <IconButton data-forward-restart title={t('Forward.restart')} onClick={() => void ssh.forwardRestart(rule.id).catch(fail)}><RotateCw size={14} /></IconButton>}
                <IconButton title={t('Forward.test')} disabled={!!testing || starting} onClick={() => void test(rule)}><Radio size={14} className={testing === rule.id ? 'animate-pulse' : ''} /></IconButton>
                <IconButton data-forward-edit title={t(locked ? 'Forward.locked' : 'Common.Edit')} disabled={locked} onClick={() => setDraft(rule)}><Pencil size={14} /></IconButton>
                <IconButton data-forward-copy title={t('Forward.copy')} onClick={() => setDraft({ ...rule, id: '', name: t('Forward.duplicate', rule.name).slice(0, 100), localPort: 0 })}><CopyPlus size={14} /></IconButton>
                <IconButton data-forward-delete title={t(locked ? 'Forward.locked' : 'Common.Delete')} disabled={locked} onClick={() => void remove(rule).catch(fail)}><Trash2 size={14} className="text-destructive" /></IconButton>
              </div></td>
            </tr>
          })}</tbody>
        </table></div>}
    </div>
    <p className="text-xs text-muted-foreground">{t('Forward.hint')}</p>
    {draft && <RuleEditor key={draft.id || draft.connectionId} initial={draft} servers={servers} close={() => setDraft(undefined)} />}
  </div>
}
