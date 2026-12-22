import { uiText } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { ArrowRightLeft, Copy, Plus, Square, X } from 'lucide-react'
import type { Connection, PortForwardStatus } from '@shared/types'
import { api, copyText, errMsg } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Spinner } from './ui'

/** SSH 本地端口转发管理（-L） */
export function PortForwardModal({ open, defaultConnectionId, onClose }: { open: boolean; defaultConnectionId?: string; onClose: () => void }): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)
  const sshConns = connections.filter((c) => c.kind === 'ssh')
  const [list, setList] = useState<PortForwardStatus[]>([])
  const [loading, setLoading] = useState(false)
  const [connId, setConnId] = useState('')
  const [localPort, setLocalPort] = useState('15432')
  const [remoteHost, setRemoteHost] = useState('127.0.0.1')
  const [remotePort, setRemotePort] = useState('')
  const [starting, setStarting] = useState(false)

  const refresh = async (): Promise<void> => {
    try {
      setList(await api.ssh.forwardList())
    } catch {
      setList([])
    }
  }

  useEffect(() => {
    if (!open) return
    setConnId(defaultConnectionId && sshConns.some((c) => c.id === defaultConnectionId) ? defaultConnectionId : (sshConns[0]?.id ?? ''))
    setLocalPort('15432')
    setRemoteHost('127.0.0.1')
    setRemotePort('')
    setLoading(true)
    void refresh().finally(() => setLoading(false))
    const off = api.ssh.onForward((p) => {
      setList((cur) => {
        const idx = cur.findIndex((x) => x.id === p.id)
        if (p.status === 'stopped') return cur.filter((x) => x.id !== p.id)
        if (idx < 0) return [...cur, p]
        const next = [...cur]
        next[idx] = p
        return next
      })
    })
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultConnectionId])

  const start = async (): Promise<void> => {
    if (!connId) return toast('warning', uiText('SshExtras.SelectSshConnection'))
    if (!remoteHost.trim()) return toast('warning', uiText('SshExtras.EnterRemoteHost'))
    const rp = Number(remotePort)
    if (!Number.isInteger(rp) || rp < 1 || rp > 65535) return toast('warning', uiText('SshExtras.EnterARemotePortBetweenAnd'))
    const lp = Number(localPort) || 0
    if (!Number.isInteger(lp) || lp < 0 || lp > 65535) return toast('warning', uiText('SshExtras.EnterALocalPortOrFor'))
    setStarting(true)
    try {
      const rule = { id: `fwd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, connectionId: connId, localHost: '127.0.0.1', localPort: lp, remoteHost: remoteHost.trim(), remotePort: rp }
      const started = await api.ssh.forwardStart(rule)
      setList((cur) => [...cur.filter((x) => x.id !== started.id), started])
      toast('success', uiText('SshExtras.Forwarding', started.localPort, started.remoteHost, started.remotePort))
      setRemotePort('')
      if (lp === 0) setLocalPort('0')
    } catch (e) {
      toast('error', uiText('SshExtras.FailedToStart') + errMsg(e))
    } finally {
      setStarting(false)
    }
  }

  const stop = async (id: string): Promise<void> => {
    try {
      await api.ssh.forwardStop(id)
      setList((cur) => cur.filter((x) => x.id !== id))
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText('SshExtras.LocalSshPortForwarding')} width={760}
      footer={<Button variant="ghost" size="md" onClick={onClose}>{uiText('Common.Close')}</Button>}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-panel p-3">
          <div className="mb-2 text-[12.5px] font-semibold">{uiText('SshExtras.NewForwardingRule')}</div>
          {sshConns.length === 0 ? (
            <div className="text-[12px] text-muted-foreground">{uiText('SshExtras.CreateAnSshConnectionFirst')}</div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-4 gap-2">
                <Field label={uiText('SshExtras.SshConnection')} className="col-span-2">
                  <Select value={connId} onChange={(e) => setConnId(e.target.value)}>
                    {sshConns.map((c: Connection) => <option key={c.id} value={c.id}>{c.name} ({c.config.host})</option>)}
                  </Select>
                </Field>
                <Field label={uiText('SshExtras.LocalPort')} hint={uiText('SshExtras.Auto')}>
                  <Input mono value={localPort} onChange={(e) => setLocalPort(e.target.value)} placeholder="15432" />
                </Field>
                <Field label={uiText('SshExtras.RemotePort')} required>
                  <Input mono value={remotePort} onChange={(e) => setRemotePort(e.target.value)} placeholder={uiText('SshExtras.EG')} onKeyDown={(e) => e.key === 'Enter' && void start()} />
                </Field>
              </div>
              <div className="flex items-end gap-2">
                <Field label={uiText('SshExtras.RemoteHostAsSeenByThe')} className="flex-1">
                  <Input mono value={remoteHost} onChange={(e) => setRemoteHost(e.target.value)} placeholder={uiText('SshExtras.LoopbackOrPrivateAddress')} />
                </Field>
                <Button variant="primary" size="sm" icon={<Plus size={13} />} loading={starting} onClick={() => void start()}>{uiText('SshExtras.StartForwarding')}</Button>
              </div>
              <div className="text-[11.5px] text-muted-foreground">{uiText('SshExtras.ConnectToTheLocalPortTo')}</div>
            </div>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12.5px] font-semibold">{uiText('SshExtras.ActiveTunnels')}{list.length}）</div>
            <IconButton size="sm" title={uiText('Common.Refresh')} onClick={() => void refresh()}><ArrowRightLeft size={13} /></IconButton>
          </div>
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
          ) : list.length === 0 ? (
            <Empty icon={<ArrowRightLeft size={22} />} title={uiText('SshExtras.NoTunnels')} desc={uiText('SshExtras.EnterALocalPortAndRemote')} />
          ) : (
            <div className="space-y-1.5">
              {list.map((f) => {
                const c = connections.find((x) => x.id === f.connectionId)
                return (
                  <div key={f.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-[12px]">
                    <Badge color={f.status === 'running' ? 'green' : f.status === 'error' ? 'red' : 'gray'}>{f.status === 'running' ? uiText('SshExtras.Running') : f.status === 'error' ? uiText('Common.Error') : uiText('SshExtras.Stopped')}</Badge>
                    <span className="min-w-0 flex-1 truncate font-mono">127.0.0.1:{f.localPort} → {f.remoteHost}:{f.remotePort}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{c?.name ?? f.connectionId}  {uiText('SshExtras.Connections')} {f.connections}</span>
                    <IconButton size="sm" title={uiText('SshExtras.CopyAddress')} onClick={() => void copyText(`127.0.0.1:${f.localPort}`).then(() => toast('success', uiText('Common.Copied')))}><Copy size={12} /></IconButton>
                    <IconButton size="sm" title={uiText('SshExtras.StopForwarding')} onClick={() => void stop(f.id)}><Square size={12} className="text-destructive" /></IconButton>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
