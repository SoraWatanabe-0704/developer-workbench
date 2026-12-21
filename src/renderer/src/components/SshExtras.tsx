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
    if (!connId) return toast('warning', '请选择 SSH 连接')
    if (!remoteHost.trim()) return toast('warning', '请输入远程主机')
    const rp = Number(remotePort)
    if (!Number.isInteger(rp) || rp < 1 || rp > 65535) return toast('warning', '请输入有效的远程端口（1-65535）')
    const lp = Number(localPort) || 0
    if (!Number.isInteger(lp) || lp < 0 || lp > 65535) return toast('warning', '请输入有效的本地端口（0 表示随机分配）')
    setStarting(true)
    try {
      const rule = { id: `fwd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, connectionId: connId, localHost: '127.0.0.1', localPort: lp, remoteHost: remoteHost.trim(), remotePort: rp }
      const started = await api.ssh.forwardStart(rule)
      setList((cur) => [...cur.filter((x) => x.id !== started.id), started])
      toast('success', `端口转发已启动：127.0.0.1:${started.localPort} → ${started.remoteHost}:${started.remotePort}`)
      setRemotePort('')
      if (lp === 0) setLocalPort('0')
    } catch (e) {
      toast('error', '启动失败：' + errMsg(e))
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
    <Modal open={open} onClose={onClose} title="SSH 端口转发（本地转发 -L）" width={760}
      footer={<Button variant="ghost" size="md" onClick={onClose}>关闭</Button>}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-panel p-3">
          <div className="mb-2 text-[12.5px] font-semibold">新建转发规则</div>
          {sshConns.length === 0 ? (
            <div className="text-[12px] text-muted-foreground">还没有 SSH 连接，请先新建 SSH 连接。</div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-4 gap-2">
                <Field label="SSH 连接" className="col-span-2">
                  <Select value={connId} onChange={(e) => setConnId(e.target.value)}>
                    {sshConns.map((c: Connection) => <option key={c.id} value={c.id}>{c.name} ({c.config.host})</option>)}
                  </Select>
                </Field>
                <Field label="本地端口" hint="0 = 自动分配">
                  <Input mono value={localPort} onChange={(e) => setLocalPort(e.target.value)} placeholder="15432" />
                </Field>
                <Field label="远程端口" required>
                  <Input mono value={remotePort} onChange={(e) => setRemotePort(e.target.value)} placeholder="如 3306 / 6379" onKeyDown={(e) => e.key === 'Enter' && void start()} />
                </Field>
              </div>
              <div className="flex items-end gap-2">
                <Field label="远程主机（相对 SSH 服务器）" className="flex-1">
                  <Input mono value={remoteHost} onChange={(e) => setRemoteHost(e.target.value)} placeholder="127.0.0.1 或内网地址" />
                </Field>
                <Button variant="primary" size="sm" icon={<Plus size={13} />} loading={starting} onClick={() => void start()}>启动转发</Button>
              </div>
              <div className="text-[11.5px] text-muted-foreground">启动后访问本机 127.0.0.1:&lt;本地端口&gt; 即可通过 SSH 服务器转发到 远程主机:远程端口（例如把远程 MySQL 映射到本地后用任意客户端连接）。</div>
            </div>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12.5px] font-semibold">运行中的转发（{list.length}）</div>
            <IconButton size="sm" title="刷新" onClick={() => void refresh()}><ArrowRightLeft size={13} /></IconButton>
          </div>
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-[12px] text-muted-foreground"><Spinner size={12} /> 加载中…</div>
          ) : list.length === 0 ? (
            <Empty icon={<ArrowRightLeft size={22} />} title="暂无端口转发" desc="在上方填写本地端口与远程目标后点击「启动转发」。" />
          ) : (
            <div className="space-y-1.5">
              {list.map((f) => {
                const c = connections.find((x) => x.id === f.connectionId)
                return (
                  <div key={f.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-[12px]">
                    <Badge color={f.status === 'running' ? 'green' : f.status === 'error' ? 'red' : 'gray'}>{f.status === 'running' ? '运行中' : f.status === 'error' ? '错误' : '已停止'}</Badge>
                    <span className="min-w-0 flex-1 truncate font-mono">127.0.0.1:{f.localPort} → {f.remoteHost}:{f.remotePort}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{c?.name ?? f.connectionId} · 连接数 {f.connections}</span>
                    <IconButton size="sm" title="复制本地地址" onClick={() => void copyText(`127.0.0.1:${f.localPort}`).then(() => toast('success', '已复制'))}><Copy size={12} /></IconButton>
                    <IconButton size="sm" title="停止转发" onClick={() => void stop(f.id)}><Square size={12} className="text-destructive" /></IconButton>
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
