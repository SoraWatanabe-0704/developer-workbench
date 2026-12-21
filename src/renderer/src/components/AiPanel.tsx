import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bot, Check, Clock, Eraser, Eye, FileText, Paperclip, Plus, RefreshCw, Send, ShieldCheck, Sparkles, SquareTerminal, Trash2, Upload, Wrench, X } from 'lucide-react'
import type { AiContextSection, AiUsageStats, CustomSkill, PromptTemplate } from '@shared/types'
import { findSensitive, redactText } from '@shared/redaction'
import { isWorkspaceModule, useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { api, errMsg, fmtDuration } from '../lib/utils'
import { Badge, Button, Empty, IconButton, Modal, Select, Spinner, Toggle, cn } from './ui'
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
  local_exec: '执行本地命令',
  list_connections: '列出连接',
  db_schema: '读取数据库 Schema',
  db_query: '数据库只读查询',
  db_execute: '执行写操作 SQL',
  redis_command: '执行 Redis 命令',
  es_request: 'Elasticsearch 请求',
  api_request: '发送 HTTP 请求'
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
    tc.name === 'local_exec'
      ? String(tc.args.command ?? '')
      : tc.name === 'ssh_exec' || tc.name === 'redis_command'
      ? String(tc.args.connectionId ? `[连接 ${String(tc.args.connectionId)}] ` : '') + String(tc.args.command ?? '')
      : tc.name === 'db_query' || tc.name === 'db_execute'
        ? `${tc.args.connectionId ? `[连接 ${String(tc.args.connectionId)}${tc.args.database ? ' / ' + String(tc.args.database) : ''}]\n` : ''}${String(tc.args.sql ?? '')}`
        : tc.name === 'api_request' || tc.name === 'es_request'
          ? `${String(tc.args.method ?? 'GET')} ${String(tc.args.url ?? tc.args.path ?? '')}`
          : tc.name === 'sftp_upload'
            ? `${String(tc.args.localPath ?? '')}\n→ ${String(tc.args.remotePath ?? '')}`
            : tc.args.path !== undefined && Object.keys(tc.args).length === 1
              ? String(tc.args.path)
              : JSON.stringify(tc.args, null, 2).slice(0, 900)
  const resultText = tc.result !== undefined ? (typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result, null, 2)) : ''
  return (
    <div className={cn('rounded-lg border p-2 text-[12px]', tc.status === 'error' ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card')}>
      <div className="flex items-center gap-1.5">
        <Wrench size={12} className="text-primary" />
        <span className="font-medium">{TOOL_LABELS[tc.name] ?? (tc.name.startsWith('mcp_') ? `MCP 工具 · ${tc.name.replace(/^mcp_/, '')}` : tc.name)}</span>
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
  const conversations = useAiStore((s) => s.conversations)
  const conversationId = useAiStore((s) => s.conversationId)
  const loadConversations = useAiStore((s) => s.loadConversations)
  const selectConversation = useAiStore((s) => s.selectConversation)
  const deleteConversation = useAiStore((s) => s.deleteConversation)
  const persistConversation = useAiStore((s) => s.persistConversation)
  const generalAgent = useAiStore((s) => s.generalAgent)
  const setGeneralAgent = useAiStore((s) => s.setGeneralAgent)
  const sendGeneralAgent = useAiStore((s) => s.sendGeneralAgent)
  const [convOpen, setConvOpen] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const [templates, setTemplates] = useState<PromptTemplate[]>([])
  const [tplEdit, setTplEdit] = useState<{ id?: string; title: string; category: string; content: string } | null>(null)
  const [skillsOpen, setSkillsOpen] = useState(false)
  const [customSkills, setCustomSkills] = useState<CustomSkill[]>([])
  const [skillEdit, setSkillEdit] = useState<{ id?: string; name: string; description: string; inputHint: string; systemPrompt: string } | null>(null)
  const [activeSkill, setActiveSkill] = useState<CustomSkill | null>(null)
  const [input, setInput] = useState('')
  const [dragging, setDragging] = useState(false)
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null)
  const [usage, setUsage] = useState<AiUsageStats | null>(null)
  const [redactionPreview, setRedactionPreview] = useState<AiContextSection | null>(null)
  const [previewRedacted, setPreviewRedacted] = useState(true)
  const settings = useApp((s) => s.settings)
  const redactionSettings = settings.aiRedaction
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
    if (layout.aiPanelOpen) {
      void refreshProviders()
      void loadConversations()
    }
  }, [layout.aiPanelOpen, refreshProviders, loadConversations])

  const loadTemplates = (): void => {
    void api.ai.listTemplates().then(setTemplates).catch(() => setTemplates([]))
  }
  const loadSkills = (): void => {
    void api.ai.listCustomSkills().then(setCustomSkills).catch(() => setCustomSkills([]))
  }

  // 会话持久化：对话完成/内容变化后自动保存
  useEffect(() => {
    if (streaming || messages.length === 0) return
    const timer = setTimeout(() => {
      void persistConversation()
    }, 800)
    return () => clearTimeout(timer)
  }, [messages, context, streaming, persistConversation])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages])

  useEffect(() => {
    if (!layout.aiPanelOpen) return
    void api.ai.usage().then(setUsage).catch(() => setUsage(null))
  }, [layout.aiPanelOpen, streaming, messages.length])

  if (!layout.aiPanelOpen) return <></>

  const sendText = async (text?: string): Promise<void> => {
    const t = (text ?? input).trim()
    if (!t) return
    if (generalAgent) {
      setInput('')
      await sendGeneralAgent(t)
      return
    }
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
    const ok = await send(t, activeSkill ? { systemPrompt: activeSkill.systemPrompt } : undefined)
    if (ok && activeSkill) setActiveSkill(null)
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
          <IconButton title="会话历史（已保存的对话）" size="sm" onClick={() => { setConvOpen(true); void loadConversations() }}>
            <Clock size={14} />
          </IconButton>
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
            const sensitiveCount = redactionSettings?.enabled ? findSensitive(c.content, redactionSettings.rules ?? []).length : 0
            return (
              <span
                key={rk}
                className={cn(
                  'inline-flex max-w-full items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[11.5px] text-foreground/85',
                  stale ? 'border-amber-500/60' : 'border-border'
                )}
                title={(redactionSettings?.enabled ? redactText(c.content, redactionSettings).text : c.content).slice(0, 2000)}
              >
                <FileText size={11} className="shrink-0 text-primary" />
                <span className="truncate">{c.title}</span>
                {sensitiveCount > 0 && (
                  <button
                    className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 text-[10px] text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-400"
                    title="发送前会自动遮盖这些敏感信息；点击预览原文与遮盖效果"
                    onClick={() => {
                      setPreviewRedacted(true)
                      setRedactionPreview(c)
                    }}
                  >
                    <ShieldCheck size={10} /> 脱敏 {sensitiveCount} 处
                  </button>
                )}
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
          <div className="flex items-center gap-1 px-2 pt-1.5 text-[11px]">
            <button className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { setTplOpen(true); setTplEdit(null); loadTemplates() }} title="Prompt 模板库">模板</button>
            <button className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { setSkillsOpen(true); setSkillEdit(null); loadSkills() }} title="自定义技能">技能{activeSkill ? ` · ${activeSkill.name}` : ''}</button>
            <label className="ml-auto flex cursor-pointer items-center gap-1 text-muted-foreground" title="全局 Agent：可多步调用数据库 / Redis / ES / HTTP / SSH / MCP 工具，每次工具调用都需要你确认">
              <input type="checkbox" className="accent-[var(--primary)]" checked={generalAgent} onChange={(e) => setGeneralAgent(e.target.checked)} />
              Agent 模式
            </label>
          </div>
          {activeSkill && (
            <div className="mx-2 mt-1 flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-[11px] text-primary">
              <Sparkles size={11} />
              <span className="min-w-0 flex-1 truncate">已启用技能：{activeSkill.name}（{activeSkill.description || '自定义系统提示词'}）</span>
              <button onClick={() => setActiveSkill(null)} title="取消技能"><X size={11} /></button>
            </div>
          )}
          <textarea
            className="block max-h-[160px] min-h-[64px] w-full resize-none bg-transparent px-3 py-2 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/60"
            placeholder={generalAgent ? '向全局 Agent 描述任务…（多步执行，每步工具调用都需确认；Enter 发送）' : sshConn ? '告诉 SSH Agent 要做什么…（Enter 发送，Shift+Enter 换行）' : localTermId ? '告诉本地终端 Agent 要做什么…（Enter 发送，Shift+Enter 换行）' : activeSkill ? (activeSkill.inputHint || `输入内容，技能「${activeSkill.name}」将按自定义提示词处理…`) : '向 AI 提问…（Enter 发送，Shift+Enter 换行）'}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void sendText()
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
            <span className="truncate text-[11px] text-muted-foreground" title={usage && usage.budgetTokens > 0 ? `本月预算 ${usage.budgetTokens.toLocaleString()} tokens` : '未设置月度预算'}>
              {streaming
                ? '生成中…'
                : usage
                  ? `本月 ${usage.monthTokens.toLocaleString()} tokens${usage.budgetTokens > 0 ? ` / ${usage.budgetTokens.toLocaleString()}` : ''}${usage.monthCostUsd > 0 ? ` · $${usage.monthCostUsd.toFixed(4)}` : ''}${redactionSettings?.enabled ? ' · 已开启脱敏' : ''}`
                  : 'AI 输出仅供参考，请确认后再执行'}
            </span>
            <Button variant="primary" size="xs" icon={<Send size={12} />} disabled={!input.trim() || streaming} onClick={() => void sendText()}>
              发送
            </Button>
          </div>
        </div>
      </div>
      {dragging && <div className="pointer-events-none absolute inset-0 bg-primary/5" onDragLeave={() => setDragging(false)} />}
      <span className="hidden">{dragging ? '' : ''}</span>

      {/* 会话历史 */}
      <Modal
        open={convOpen}
        onClose={() => setConvOpen(false)}
        title="会话历史"
        width={620}
        footer={
          <div className="flex w-full items-center justify-between">
            <Button variant="outline" size="md" icon={<Plus size={13} />} onClick={() => { clear(); setConvOpen(false) }}>新对话</Button>
            <Button variant="ghost" size="md" onClick={() => setConvOpen(false)}>关闭</Button>
          </div>
        }
      >
        {conversations.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-muted-foreground">暂无历史对话。发送第一条消息后会自动保存到这里。</div>
        ) : (
          <div className="max-h-[420px] space-y-1.5 overflow-y-auto">
            {conversations.map((c) => (
              <div key={c.id} className={cn('flex items-center gap-2 rounded-lg border px-3 py-2', c.id === conversationId ? 'border-primary/50 bg-primary/5' : 'border-border bg-card')}>
                <button className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left" onClick={() => { selectConversation(c.id); setConvOpen(false) }}>
                  <span className="w-full truncate text-[12.5px] font-medium">{c.title || '未命名对话'}</span>
                  <span className="text-[10.5px] text-muted-foreground">{c.messages.length} 条消息 · 更新于 {new Date(c.updatedAt).toLocaleString()}</span>
                </button>
                <IconButton
                  size="sm"
                  title="删除会话"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deleteConversation(c.id)
                  }}
                >
                  <Trash2 size={12} className="text-destructive" />
                </IconButton>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Prompt 模板库 */}
      <Modal
        open={tplOpen}
        onClose={() => setTplOpen(false)}
        title="Prompt 模板库"
        width={680}
        footer={
          <>
            {!tplEdit && <Button variant="outline" size="md" icon={<Plus size={13} />} onClick={() => setTplEdit({ title: '', category: '', content: '' })}>新建模板</Button>}
            <Button variant="ghost" size="md" onClick={() => setTplOpen(false)}>关闭</Button>
          </>
        }
      >
        {tplEdit ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[12px] font-medium">模板名称</div>
                <input className="field-sm w-full" autoFocus value={tplEdit.title} onChange={(e) => setTplEdit({ ...tplEdit, title: e.target.value })} placeholder="如：SQL 性能审查" />
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium">分类（可选）</div>
                <input className="field-sm w-full" value={tplEdit.category} onChange={(e) => setTplEdit({ ...tplEdit, category: e.target.value })} placeholder="如：排错 / 开发 / 运维" />
              </div>
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">模板内容</div>
              <textarea className="field h-[160px] resize-none py-2 text-[12.5px]" value={tplEdit.content} onChange={(e) => setTplEdit({ ...tplEdit, content: e.target.value })} placeholder="提示词内容，可留出需要用户补充的位置" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setTplEdit(null)}>返回列表</Button>
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  if (!tplEdit.title.trim() || !tplEdit.content.trim()) return toast('warning', '请填写模板名称与内容')
                  try {
                    await api.ai.saveTemplate({ id: tplEdit.id, title: tplEdit.title.trim(), category: tplEdit.category.trim(), content: tplEdit.content.trim() })
                    setTplEdit(null)
                    loadTemplates()
                    toast('success', '模板已保存')
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                保存模板
              </Button>
            </div>
          </div>
        ) : (
          <div className="max-h-[440px] space-y-1.5 overflow-y-auto">
            {templates.length === 0 && <div className="py-8 text-center text-[12.5px] text-muted-foreground">暂无模板</div>}
            {templates.map((tpl) => (
              <div key={tpl.id} className="rounded-lg border border-border bg-card p-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-medium">{tpl.title}</span>
                  {tpl.category && <Badge color="blue">{tpl.category}</Badge>}
                  {tpl.builtin && <Badge color="gray">内置</Badge>}
                  <div className="ml-auto flex items-center gap-1">
                    <Button variant="primary" size="xs" onClick={() => { setInput((prev) => (prev.trim() ? prev + '\n' : '') + tpl.content); setTplOpen(false); toast('success', `已填入模板「${tpl.title}」`) }}>使用</Button>
                    <Button variant="ghost" size="xs" onClick={() => setTplEdit({ id: tpl.id, title: tpl.title, category: tpl.category, content: tpl.content })}>编辑</Button>
                    <IconButton size="sm" title="删除模板" onClick={async () => { await api.ai.deleteTemplate(tpl.id).catch(() => undefined); loadTemplates() }}><Trash2 size={12} className="text-destructive" /></IconButton>
                  </div>
                </div>
                <div className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11.5px] text-muted-foreground">{tpl.content}</div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* 自定义技能 */}
      <Modal
        open={skillsOpen}
        onClose={() => setSkillsOpen(false)}
        title="自定义 AI 技能"
        width={680}
        footer={
          <>
            {!skillEdit && <Button variant="outline" size="md" icon={<Plus size={13} />} onClick={() => setSkillEdit({ name: '', description: '', inputHint: '', systemPrompt: '' })}>新建技能</Button>}
            <Button variant="ghost" size="md" onClick={() => setSkillsOpen(false)}>关闭</Button>
          </>
        }
      >
        {skillEdit ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[12px] font-medium">技能名称</div>
                <input className="field-sm w-full" autoFocus value={skillEdit.name} onChange={(e) => setSkillEdit({ ...skillEdit, name: e.target.value })} placeholder="如：DBA 助手" />
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium">简介</div>
                <input className="field-sm w-full" value={skillEdit.description} onChange={(e) => setSkillEdit({ ...skillEdit, description: e.target.value })} placeholder="一句话说明适用场景" />
              </div>
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">输入框提示（可选）</div>
              <input className="field-sm w-full" value={skillEdit.inputHint} onChange={(e) => setSkillEdit({ ...skillEdit, inputHint: e.target.value })} placeholder="启用该技能后输入框的 placeholder" />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium">系统提示词（System Prompt）</div>
              <textarea className="field h-[150px] resize-none py-2 font-mono text-[12px]" value={skillEdit.systemPrompt} onChange={(e) => setSkillEdit({ ...skillEdit, systemPrompt: e.target.value })} placeholder="例如：你是一位资深 DBA，请用简洁的中文回答，优先给出可执行的命令与风险提示…" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSkillEdit(null)}>返回列表</Button>
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  if (!skillEdit.name.trim() || !skillEdit.systemPrompt.trim()) return toast('warning', '请填写技能名称与系统提示词')
                  try {
                    await api.ai.saveCustomSkill({ id: skillEdit.id, name: skillEdit.name.trim(), description: skillEdit.description.trim(), inputHint: skillEdit.inputHint.trim(), systemPrompt: skillEdit.systemPrompt.trim() })
                    setSkillEdit(null)
                    loadSkills()
                    toast('success', '技能已保存')
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                保存技能
              </Button>
            </div>
          </div>
        ) : (
          <div className="max-h-[440px] space-y-1.5 overflow-y-auto">
            {customSkills.length === 0 && <div className="py-8 text-center text-[12.5px] text-muted-foreground">还没有自定义技能。创建一个专属 System Prompt 的技能，启用后对话会按该设定回答。</div>}
            {customSkills.map((sk) => (
              <div key={sk.id} className="rounded-lg border border-border bg-card p-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] font-medium">{sk.name}</span>
                  <div className="ml-auto flex items-center gap-1">
                    <Button variant="primary" size="xs" onClick={() => { setActiveSkill(sk); setSkillsOpen(false); toast('success', `已启用技能「${sk.name}」，发送消息时生效`) }}>使用</Button>
                    <Button variant="ghost" size="xs" onClick={() => setSkillEdit({ id: sk.id, name: sk.name, description: sk.description, inputHint: sk.inputHint, systemPrompt: sk.systemPrompt })}>编辑</Button>
                    <IconButton size="sm" title="删除技能" onClick={async () => { await api.ai.deleteCustomSkill(sk.id).catch(() => undefined); if (activeSkill?.id === sk.id) setActiveSkill(null); loadSkills() }}><Trash2 size={12} className="text-destructive" /></IconButton>
                  </div>
                </div>
                {sk.description && <div className="mt-1 text-[11.5px] text-muted-foreground">{sk.description}</div>}
                <div className="mt-1 line-clamp-2 whitespace-pre-wrap font-mono text-[10.5px] text-muted-foreground/80">{sk.systemPrompt}</div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={!!redactionPreview}
        onClose={() => setRedactionPreview(null)}
        title="发送前脱敏预览"
        width={680}
        footer={
          <Button variant="primary" size="md" onClick={() => setRedactionPreview(null)}>
            知道了
          </Button>
        }
      >
        {redactionPreview && redactionSettings && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-medium">{redactionPreview.title}</div>
                <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                  发送前将自动遮盖 {findSensitive(redactionPreview.content, redactionSettings.rules ?? []).length} 处敏感信息（可在「设置 → AI 模型」中调整规则）
                </div>
              </div>
              <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">
                {previewRedacted ? '显示脱敏后' : '显示原文'}
                <Toggle checked={previewRedacted} onChange={setPreviewRedacted} />
              </label>
            </div>
            <pre className="selectable max-h-[360px] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-panel p-3 font-mono text-[11.5px] leading-relaxed">
              {previewRedacted ? (
                redactText(redactionPreview.content, redactionSettings).text
              ) : (
                (() => {
                  const matches = findSensitive(redactionPreview.content, redactionSettings.rules ?? [])
                  const out: React.ReactNode[] = []
                  let cur = 0
                  matches.forEach((m, idx) => {
                    if (m.start > cur) out.push(redactionPreview.content.slice(cur, m.start))
                    out.push(
                      <mark key={idx} className="rounded bg-amber-400/40 px-0.5 text-foreground" title={`${m.ruleName} → ${m.replacement}`}>
                        {m.text}
                      </mark>
                    )
                    cur = m.end
                  })
                  if (cur < redactionPreview.content.length) out.push(redactionPreview.content.slice(cur))
                  return out
                })()
              )}
            </pre>
            <div className="flex flex-wrap gap-1.5">
              {findSensitive(redactionPreview.content, redactionSettings.rules ?? []).map((m, idx) => (
                <Badge key={idx} color="amber">{m.ruleName}</Badge>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}