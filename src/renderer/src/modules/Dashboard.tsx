import { useEffect, useState } from 'react'
import { Activity, ArrowRight, Bot, Clock, Database, FolderTree, Layers, Search, Send, Server, Settings, SquareTerminal, Table2 } from 'lucide-react'
import type { ConnectionKind } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, fmtTime, KIND_COLORS, KIND_SHORT, relativeTime } from '../lib/utils'
import { openLocalTerminal } from '../lib/terminal'
import { Badge, Button, cn } from '../components/ui'
import { ConnectionModal } from '../components/ConnectionModal'

export function Dashboard(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const recentLogs = useApp((s) => s.recentLogs)
  const tabs = useApp((s) => s.tabs)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const updateLayout = useApp((s) => s.updateLayout)
  const openTab = useApp((s) => s.openTab)
  const info = useApp((s) => s.info)
  const [modal, setModal] = useState<{ open: boolean; kind?: ConnectionKind }>({ open: false })
  const [providers, setProviders] = useState<number | null>(null)

  useEffect(() => {
    void api.ai.listProviders().then((l) => setProviders(l.length)).catch(() => setProviders(0))
  }, [])

  const tablesCount = 0
  void tablesCount

  return (
    <div className="h-full overflow-y-auto bg-background">
      <div className="mx-auto max-w-[1100px] space-y-5 p-6">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-card via-card to-accent p-6">
          <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-primary/10 blur-2xl" />
          <div className="flex items-center gap-2 text-[12px] font-medium text-primary">
            <Activity size={14} /> Developer Workbench · v{info?.version ?? '1.0.0'}
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight">AI 驱动的一体化开发与运维工作台</h1>
          <p className="mt-1 max-w-[640px] text-[13px] leading-relaxed text-muted-foreground">
            数据库、SSH 终端、SFTP、Redis、Elasticsearch 与 API 调试统一在一个桌面端中；AI 按你的授权读取上下文，所有写操作与危险命令都经过确认与审计。
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="md" icon={<Database size={14} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
              新建连接
            </Button>
            <Button variant="outline" size="md" icon={<Bot size={14} />} onClick={() => updateLayout({ aiPanelOpen: !useApp.getState().settings.layout.aiPanelOpen })}>
              打开 AI 助手
            </Button>
          </div>
        </div>

        {/* 统计（点击可跳转到对应管理页） */}
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: '连接总数', value: connections.length, icon: <Database size={15} />, onClick: () => setActiveModule('connections'), tip: '查看连接管理' },
            { label: '环境', value: environments.length, icon: <Layers size={15} />, onClick: () => setActiveModule('environments'), tip: `查看环境管理（内置默认环境 Development / Testing / Staging / Production，可增删）` },
            { label: 'AI 模型', value: providers === null ? '…' : providers, icon: <Bot size={15} />, onClick: () => { setActiveModule('settings'); useApp.getState().setSettingsPath('ai') }, tip: '查看 AI 模型配置' },
            { label: '操作日志', value: recentLogs.length, icon: <Clock size={15} />, onClick: () => setActiveModule('logs'), tip: '查看操作日志' }
          ].map((s) => (
            <button
              key={s.label}
              type="button"
              title={s.tip}
              onClick={s.onClick}
              className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 text-left transition-all hover:-translate-y-[1px] hover:border-primary/40 hover:shadow-md"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{s.icon}</div>
              <div>
                <div className="text-[11.5px] text-muted-foreground">{s.label}</div>
                <div className="text-[19px] font-semibold leading-tight">{s.value}</div>
              </div>
            </button>
          ))}
        </div>

        {/* 连接 + 最近操作 */}
        <div className="grid grid-cols-5 gap-3">
          <div className="col-span-2 rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="text-[13px] font-semibold">我的连接</div>
              <button className="text-[12px] text-primary hover:underline" onClick={() => setActiveModule('connections')}>
                全部
              </button>
            </div>
            {connections.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-muted-foreground">还没有连接，点击上方「新建连接」开始</div>
            ) : (
              <div className="space-y-1">
                {connections.slice(0, 7).map((c) => (
                  <button
                    key={c.id}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted/70"
                    onClick={() => {
                      if (c.kind === 'ssh') setActiveModule('servers')
                      else if (c.kind === 'redis') setActiveModule('redis')
                      else if (c.kind === 'elasticsearch') setActiveModule('elasticsearch')
                      else setActiveModule('database')
                    }}
                  >
                    <span className="inline-flex h-[18px] min-w-[26px] items-center justify-center rounded px-1 text-[9.5px] font-bold text-white" style={{ background: KIND_COLORS[c.kind] }}>
                      {KIND_SHORT[c.kind]}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12.5px]">{c.name}</span>
                    <span className="text-[11px] text-muted-foreground">{c.config.host ?? c.config.filePath?.split('/').pop() ?? ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="col-span-3 rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="text-[13px] font-semibold">最近操作</div>
              <button
                className="text-[12px] text-primary hover:underline"
                onClick={() => setActiveModule('logs')}
              >
                查看日志
              </button>
            </div>
            {recentLogs.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-muted-foreground">暂无操作记录</div>
            ) : (
              <div className="space-y-1">
                {recentLogs.slice(0, 7).map((l) => (
                  <div key={l.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] hover:bg-muted/60">
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', l.result === 'success' ? 'bg-emerald-500' : l.result === 'failure' ? 'bg-red-500' : l.result === 'cancelled' ? 'bg-amber-500' : 'bg-slate-400')} />
                    <Badge color="blue">{l.module}</Badge>
                    <span className="min-w-0 flex-1 truncate">{l.action}{l.target ? ' · ' + l.target : ''}</span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground" title={fmtTime(l.ts)}>
                      {relativeTime(l.ts)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 已打开标签提示 */}
        {tabs.length > 0 && (
          <div className="rounded-xl border border-dashed border-border p-3 text-[12px] text-muted-foreground">
            当前已打开 {tabs.length} 个标签页：{tabs.slice(0, 6).map((t) => t.title).join(' · ')}
            {tabs.length > 6 ? ' …' : ''}
          </div>
        )}
      </div>
      <ConnectionModal open={modal.open} initialKind={modal.kind} onClose={() => setModal({ open: false })} />
    </div>
  )
}

export { Table2 }