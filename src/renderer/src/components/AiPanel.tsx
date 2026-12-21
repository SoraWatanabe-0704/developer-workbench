import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bot, Check, Eraser, FileText, Paperclip, RefreshCw, Send, ShieldCheck, SquareTerminal, Upload, Wrench, X } from 'lucide-react'
import { isWorkspaceModule, useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { api, errMsg, fmtDuration } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Select, Spinner, cn } from './ui'
import { getTerminalOutput } from '../lib/terminalBuffer'
import { useWorkspaceContext } from '../store/contextStore'
import { isContextStale } from '../lib/aiContext'
import { attachTabContext, refreshContextSection } from '../lib/aiActions'

/** 极简 Markdown 渲染：代码块 + 行内代码 + 粗体 + 换行 */
export function SimpleMarkdown({ text }: { text: string }): React.JSX.Element {
  const parts: React.ReactNode[] = []
  const re = /```([a-zA-Z0-9_+-]*)\r?\n?([\s\S]*?)```/g
  let last = 0
  let m: RegExpExecArray | null
  let key = 0
  const inline = (s: string, k: string): React.ReactNode => {
    const segs = s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
    return segs.map((seg, i) => {
      if (/^`[^`]+`$/.test(seg)) return <code key={`${k}-${i}`} className="rounded bg-muted px-1 py-[1px] font-mono text-[12px]">{seg.slice(1, -1)}</code>
      if (/^\*\*[^*]+\*\*$/.test(seg)) return <strong key={`${k}-${i}`}>{seg.slice(2, -2)}</strong>
      return <span key={`${k}-${i}`}>{seg}</span>
    })
  }
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(<span key={key++}>{inline(text.slice(last, m.index), 't' + key)}</span>)
    const lang = m[1] || ''
    const code = m[2]
    parts.push(
      <div key={key++} className="my-2 overflow-hidden rounded-lg border border-border bg-[#0f172a] text-slate-100">
        <div className="flex items-center justify-between border-b border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-400">
          <span>{lang || 'code'}</span>
          <button className="hover:text-white" onClick={() => void navigator.clipboard.writeText(code)}>
            复制
          </button>
        </div>
        <pre className="selectable max-h-[320px] overflow-auto p-2.5 font-mono text-[12px] leading-relaxed whitespace-pre">{code}</pre>
      </div>
    )
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(<span key={key++}>{inline(text.slice(last), 'tail')}</span>)
  return <div className="selectable whitespace-pre-wrap break-words text-[13px] leading-[1.65]">{parts}</div>
}

const QUICK_PROMPTS = ['解释一下当前界面的用法', '帮我写一条 SQL 查询最近 7 天的数据', '如何优化慢查询？']
const SSH_QUICK_PROMPTS = ['查看远程当前目录内容', '查看服务器磁盘和内存使用情况', '帮我把授权的文件上传到远程目录并运行']
const LOCAL_QUICK_PROMPTS = ['查看当前目录内容', '在当前目录创建一个 projects 目录', '查看当前目录占用的磁盘空间']

const TOOL_LABELS: Record<string, string> = {
  sftp_list: '列出远程目录',
  sftp_mkdir: '创建远程目录',
  sftp_upload: '上传本地文件',
  ssh_exec: '执行 SSH 命令',
  local_exec: '执行本地命令'
}
const TOOL_STATUS_LABEL: Record<string, string> = {
  pending: '等待确认',
  running: '执行中',
  done: '已完成',
  error: '失败',
  rejected: '已拒绝'
}

function ToolCallCard({ msgId, tc }: { msgId: string; tc: import('../store/aiStore').AiToolCallView }): React.JSX.Element {
  const approve = useAiStore((s) => s.approveToolCall)
  const reject = useAiStore((s) => s.rejectToolCall)
  const argSummary =
    tc.name === 'ssh_exec' || tc.name === 'local_exec'
      ? String(tc.args.command ?? '')
      : tc.name === 'sftp_upload'
        ? `${String(tc.args.localPath ?? '')}\n→ ${String(tc.args.remotePath ?? '')}`
        : String(tc.args.path ?? '')
  const resultText = tc.result !== undefined ? (typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result, null, 2)) : ''
  return (
    <div className={cn('rounded-lg border p-2 text-[12px]', tc.status === 'error' ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card')}>
      <div className="flex items-center gap-1.5">
        <Wrench size={12} className="text-primary" />
        <span className="font-medium">{TOOL_LABELS[tc.name] ?? tc.name}</span>
        {tc.risk === 'danger' && (
          <span className="inline-flex items-center gap-0.5 rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] text-destructive">
            <AlertTriangle size={10} /> 高风险
          </span>
        )}
        <span
          className={cn(
            'ml-auto text-[10.5px]',
            tc.status === 'done' ? 'text-emerald-500' : tc.status === 'error' ? 'text-destructive' : tc.status === 'rejected' ? 'text-muted-foreground' : 'text-amber-500'
          )}
        >
          {TOOL_STATUS_LABEL[tc.status] ?? tc.status}
        </span>
      </div>
      {argSummary && (
        <pre className="selectable mt-1.5 max-h-[120px] overflow-auto whitespace-pre-wrap break-all rounded bg-muted/60 px-2 py-1 font-mono text-[11.5px]">{argSummary}</pre>
      )}
      {tc.risk === 'confirm' && tc.riskReason && <div className="mt-1 text-[10.5px] text-amber-500">注意：{tc.riskReason}</div>}
      {tc.risk === 'danger' && <div className="mt-1 text-[10.5px] text-destructive">高风险：{tc.riskReason || '可能影响系统或数据，请谨慎确认'}</div>}
      {tc.status === 'pending' && (
        <div className="mt-2 flex items-center gap-1.5">
          <Button size="xs" variant="primary" icon={<Check size={11} />} onClick={() => void approve(msgId, tc.id)}>
            允许执行
          </Button>
          <Button size="xs" variant="outline" icon={<X size={11} />} onClick={() => reject(msgId, tc.id)}>
            拒绝
          </Button>
        </div>
      )}
      {tc.status === 'running' && (
        <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
          <Spinner size={11} /> 正在执行…
        </div>
      )}
      {tc.status === 'rejected' && <div className="mt-1 text-[11px] text-muted-foreground">已拒绝，未执行。</div>}
      {tc.error && <div className="mt-1.5 whitespace-pre-wrap text-[11.5px] text-destructive">错误：{tc.error}</div>}
      {tc.status === 'done' && resultText && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[11px] text-muted-foreground">查看执行结果</summary>
          <pre className="selectable mt-1 max-h-[200px] overflow-auto whitespace-pre-wrap break-all rounded bg-muted/60 px-2 py-1 font-mono text-[11px]">{resultText}</pre>
        </details>
      )}
    </div>
  )
}

export function AiPanel(): React.JSX.Element {
  const layout = useApp((s) => s.settings.layout)
  const updateLayout = useApp((s) => s.updateLayout)
  const tabs = useApp((s) => s.tabs)
  const activeTabId = useApp((s) => s.activeTabId)
  const activeModule = useApp((s) => s.activeModule)
  const connections = useApp((s) => s.connections)
  const toast = useApp((s) => s.toast)

  const providers = useAiStore((s) => s.providers)
  const providerId = useAiStore((s) => s.providerId)
  const messages = useAiStore((s) => s.messages)
  const context = useAiStore((s) => s.context)
  const streaming = useAiStore((s) => s.streaming)
  const refreshProviders = useAiStore((s) => s.refreshProviders)
  const setProvider = useAiStore((s) => s.setProvider)
  const send = useAiStore((s) => s.send)
  const clear = useAiStore((s) => s.clear)
  const removeContext = useAiStore((s) => s.removeContext)
  const clearContext = useAiStore((s) => s.clearContext)
  const agentFiles = useAiStore((s) => s.agentFiles)
  const addAgentFile = useAiStore((s) => s.addAgentFile)
  const removeAgentFile = useAiStore((s) => s.removeAgentFile)
  const sendAgent = useAiStore((s) => s.sendAgent)
  const [input, setInput] = useState('')
  const [dragging, setDragging] = useState(false)
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const snapshots = useWorkspaceContext((s) => s.snapshots)

  // 首页 / 设置等整页模块不会清空 activeTabId；只有当前确实处于工作区模块时才把标签页当作当前上下文
  const activeTab = isWorkspaceModule(activeModule) ? tabs.find((t) => t.id === activeTabId) : undefined
  const sshConnId =
    activeTab?.type === 'terminal' && activeTab.params.termKind === 'ssh' && typeof activeTab.params.connectionId === 'string'
      ? activeTab.params.connectionId
      : null
  const sshConn = sshConnId ? (connections.find((c) => c.id === sshConnId) ?? null) : null
  const sshHostLabel = sshConn ? `${sshConn.name}（${sshConn.config.host}:${sshConn.config.port}）` : ''
  const localTermId =
    activeTab?.type === 'terminal' && activeTab.params.termKind !== 'ssh'
      ? String(activeTab.params.path || activeTab.params.title || activeTab.id)
      : null
  const localShell = localTermId ? String(activeTab?.params.shell || 'bash') : ''
  const localTermLabel = localTermId ? `本地终端 · ${localShell}` : ''

  useEffect(() => {
    if (sshConnId && sshHostLabel) useAiStore.getState().bindAgent('ssh', sshConnId, sshHostLabel)
    else if (localTermId) useAiStore.getState().bindAgent('local', localTermId, localTermLabel)
  }, [sshConnId, sshHostLabel, localTermId, localTermLabel])

  useEffect(() => {
    if (layout.aiPanelOpen) void refreshProviders()
  }, [layout.aiPanelOpen, refreshProviders])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages])

  if (!layout.aiPanelOpen) return <></>

  const sendText = async (text?: string): Promise<void> => {
    const t = (text ?? input).trim()
    if (!t) return
    if (sshConn && sshConnId) {
      const status = await api.ssh.status(sshConnId).catch(() => ({ connected: false }))
      if (!status.connected) {
        toast('info', 'SSH 终端尚未连接，请先在终端里重新连接后再使用 SSH 运维 Agent')
        return
      }
      setInput('')
      await sendAgent(t, { targetKind: 'ssh', targetId: sshConnId, hostLabel: sshHostLabel })
      return
    }
    if (localTermId) {
      setInput('')
      await sendAgent(t, { targetKind: 'local', targetId: localTermId, hostLabel: localTermLabel })
      return
    }
    setInput('')
    const ok = await send(t)
    if (!ok && !useAiStore.getState().messages.some((m) => m.error?.includes('尚未配置'))) toast('info', '提示')
  }

  const attachLocalFiles = async (): Promise<void> => {
    try {
      const files = await api.dialog.pickFiles({ title: '授权本地文件给 SSH Agent 上传' })
      if (!files.length) return
      files.forEach((f) => addAgentFile(f))
      toast('success', `已授权 ${files.length} 个本地文件`)
    } catch (e) {
      toast('error', '选择文件失败：' + errMsg(e))
    }
  }

  const SUPPORTED_CONTEXT_TABS = new Set(['sql', 'table-data', 'table-structure', 'redis-browser', 'redis-command', 'es-dsl', 'es-index'])

  /** 授权当前模块上下文：用户显式点击才会把当前内容放入上下文（PRD 9.4） */
  const attachCurrentContext = async (): Promise<void> => {
    try {
      if (!activeTab) {
        return toast('info', '当前页面没有可授权的上下文（请切换到 SQL / 表数据 / Redis / ES / 终端标签页）')
      }
      const p = activeTab.params
      if (SUPPORTED_CONTEXT_TABS.has(activeTab.type)) {
        const res = await attachTabContext(activeTab)
        toast(res.ok ? 'success' : 'info', res.ok ? `已将当前标签页内容加入授权上下文（${res.count} 项）` : res.message)
        return
      }
      if (activeTab.type === 'terminal') {
        const termId = p.path || p.title || activeTab.id
        const output = getTerminalOutput(termId).trim()
        const tail = output ? output.slice(-6000) : '（终端暂无输出）'
        if (p.connectionId) {
          const conn = connections.find((c) => c.id === p.connectionId)
          useAiStore.getState().upsertContexts([
            {
              title: `SSH 会话：${conn?.name ?? ''}`,
              module: 'ssh',
              key: `terminal:${activeTab.id}:primary`,
              tabId: activeTab.id,
              content: `主机：${conn?.config.host}:${conn?.config.port}，用户：${conn?.config.username}。\n最近终端输出：\n${tail}`
            }
          ])
          toast('success', '已加入 SSH 会话上下文')
        } else {
          useAiStore.getState().upsertContexts([
            {
              title: `本地终端：${p.shell ?? 'bash'}`,
              module: 'terminal',
              key: `terminal:${activeTab.id}:primary`,
              tabId: activeTab.id,
              content: `本地 Shell：${p.shell ?? 'bash'}（本地机器，非远程主机）。\n最近终端输出：\n${tail}`
            }
          ])
          toast('success', '已加入本地终端上下文')
        }
        return
      }
      toast('info', '当前标签页没有可授权的上下文（支持 SQL / 表数据 / Redis / ES / 终端）')
    } catch (e) {
      toast('error', '获取上下文失败：' + errMsg(e))
    }
  }

  return (
    <div
      className="relative flex shrink-0 flex-col border-l border-border bg-card"
      style={{ width: layout.aiPanelWidth }}
      onDragOver={(e) => {
        e.preventDefault()
      }}
    >
      {/* 拖拽调整宽度 */}
      <div
        className="absolute -left-[3px] top-0 z-10 h-full w-[6px] cursor-col-resize hover:bg-primary/30"
        onMouseDown={(e) => {
          const startX = e.clientX
          const startW = layout.aiPanelWidth
          const move = (ev: MouseEvent): void => {
            updateLayout({ aiPanelWidth: Math.min(720, Math.max(320, startW + (startX - ev.clientX))) })
          }
          const up = (): void => {
            window.removeEventListener('mousemove', move)
            window.removeEventListener('mouseup', up)
          }
          window.addEventListener('mousemove', move)
          window.addEventListener('mouseup', up)
        }}
      />
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <Bot size={15} className="text-primary" /> AI 助手
        </div>
        <div className="flex items-center gap-1">
          <IconButton title="新对话" size="sm" onClick={clear}>
            <Eraser size={14} />
          </IconButton>
          <IconButton title="关闭面板" size="sm" onClick={() => updateLayout({ aiPanelOpen: false })}>
            <X size={15} />
          </IconButton>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Select className="h-7 flex-1 text-[12px]" value={providerId ?? ''} onChange={(e) => setProvider(e.target.value || null)}>
          {providers.length === 0 && <option value="">未配置模型（前往设置）</option>}
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.model}
            </option>
          ))}
        </Select>
        <Button size="xs" variant="outline" icon={<Paperclip size={12} />} onClick={() => void attachCurrentContext()} title="把当前标签页的内容作为授权上下文发给 AI">
          授权当前上下文
        </Button>
      </div>

      {sshConn && (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-border bg-primary/5 px-3 py-2">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-primary">
              <ShieldCheck size={12} /> SSH 运维 Agent
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              已绑定 {sshConn.name}（{sshConn.config.host}:{sshConn.config.port}）
            </span>
            <Button size="xs" variant="outline" icon={<Upload size={11} />} onClick={() => void attachLocalFiles()} className="ml-auto shrink-0">
              授权本地文件
            </Button>
          </div>
          {agentFiles.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {agentFiles.map((f) => (
                <span key={f} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-foreground/85" title={f}>
                  <FileText size={11} className="text-primary" />
                  <span className="truncate">{f.split(/[\\/]/).pop()}</span>
                  <button onClick={() => removeAgentFile(f)} className="text-muted-foreground hover:text-destructive">
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[10.5px] leading-relaxed text-muted-foreground">先点「授权本地文件」选择要上传的文件；写操作与命令每次都会弹确认，最多 5 步。</div>
          )}
        </div>
      )}

      {localTermId && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-primary/5 px-3 py-2">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-primary">
            <SquareTerminal size={12} /> 本地终端 Agent
          </span>
          <span className="truncate text-[11px] text-muted-foreground">已绑定 {localShell} · 命令执行前需确认，最多 5 步</span>
        </div>
      )}

      {context.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-border bg-panel px-3 py-2">
          {context.map((c, i) => {
            const stale = isContextStale(c, snapshots)
            const rk = c.key ?? `idx:${i}`
            return (
              <span
                key={rk}
                className={cn(
                  'inline-flex max-w-full items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[11.5px] text-foreground/85',
                  stale ? 'border-amber-500/60' : 'border-border'
                )}
                title={c.content.slice(0, 2000)}
              >
                <FileText size={11} className="shrink-0 text-primary" />
                <span className="truncate">{c.title}</span>
                {stale && (
                  <>
                    <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[10px] text-amber-700 dark:text-amber-400">内容已更新</span>
                    <button
                      className="shrink-0 text-primary hover:text-primary/80 disabled:opacity-50"
                      title="用当前页面最新内容刷新该上下文"
                      disabled={refreshingKey === rk}
                      onClick={async () => {
                        setRefreshingKey(rk)
                        const ok = await refreshContextSection(c).catch(() => false)
                        setRefreshingKey(null)
                        if (ok) toast('success', '上下文已刷新为最新内容')
                      }}
                    >
                      <RefreshCw size={11} className={refreshingKey === rk ? 'animate-spin-slow' : ''} />
                    </button>
                  </>
                )}
                <button onClick={() => removeContext(i)} className="shrink-0 text-muted-foreground hover:text-destructive">
                  <X size={11} />
                </button>
              </span>
            )
          })}
          <button className="text-[11.5px] text-muted-foreground underline hover:text-foreground" onClick={clearContext}>
            清空上下文
          </button>
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Bot size={22} />
            </div>
            <div className="text-[13.5px] font-medium">有什么可以帮你？</div>
            <div className="max-w-[280px] text-[12px] leading-relaxed text-muted-foreground">
              AI 只会看到你在对话中发送的内容，以及你点击「授权当前上下文」后加入的数据。
            </div>
            <div className="mt-1 flex flex-col gap-1.5">
              {(sshConn ? SSH_QUICK_PROMPTS : localTermId ? LOCAL_QUICK_PROMPTS : QUICK_PROMPTS).map((q) => (
                <button key={q} className="rounded-lg border border-border bg-panel px-3 py-1.5 text-left text-[12px] text-foreground/80 hover:border-primary/40 hover:bg-accent" onClick={() => void sendText(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((m) => (
              <div key={m.id} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[92%] rounded-xl px-3 py-2', m.role === 'user' ? 'bg-primary text-primary-foreground' : 'border border-border bg-panel')}>
                  {m.role === 'user' ? (
                    <div className="selectable whitespace-pre-wrap break-words text-[13px] leading-relaxed">{m.content}</div>
                  ) : m.error ? (
                    <div className="space-y-1">
                      <div className="text-[12.5px] text-destructive">⚠ {m.error}</div>
                      {m.content && <SimpleMarkdown text={m.content} />}
                    </div>
                  ) : (
                    <>
                      {m.content ? <SimpleMarkdown text={m.content} /> : m.streaming ? <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} /> 正在思考…</div> : null}
                      {m.toolCalls && m.toolCalls.length > 0 && (
                        <div className="mt-2 space-y-2">
                          {m.toolCalls.map((tc) => (
                            <ToolCallCard key={tc.id} msgId={m.id} tc={tc} />
                          ))}
                        </div>
                      )}
                      {!m.streaming && m.durationMs !== undefined && <div className="mt-1 text-right text-[10.5px] text-muted-foreground">{fmtDuration(m.durationMs)}</div>}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border p-2.5">
        <div className="rounded-lg border border-input bg-card focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/20">
          <textarea
            className="block max-h-[160px] min-h-[64px] w-full resize-none bg-transparent px-3 py-2 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/60"
            placeholder={sshConn ? '告诉 SSH Agent 要做什么…（Enter 发送，Shift+Enter 换行）' : localTermId ? '告诉本地终端 Agent 要做什么…（Enter 发送，Shift+Enter 换行）' : '向 AI 提问…（Enter 发送，Shift+Enter 换行）'}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendText()
              }
            }}
          />
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="text-[11px] text-muted-foreground">{streaming ? '生成中…' : 'AI 输出仅供参考，请确认后再执行'}</span>
            <Button variant="primary" size="xs" icon={<Send size={12} />} disabled={!input.trim() || streaming} onClick={() => void sendText()}>
              发送
            </Button>
          </div>
        </div>
      </div>
      {dragging && <div className="pointer-events-none absolute inset-0 bg-primary/5" onDragLeave={() => setDragging(false)} />}
      <span className="hidden">{dragging ? '' : ''}</span>
    </div>
  )
}