import { useEffect, useMemo, useState } from 'react'
import { Activity, Bot, Clock, Database, Layers, Play, Plus, Search, Sparkles, SquareTerminal, Table2, Upload } from 'lucide-react'
import type { Connection, ConnectionKind } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, fmtTime, KIND_COLORS, KIND_SHORT, relativeTime } from '../lib/utils'
import { Badge, Button, cn } from '../components/ui'
import { ConnectionModal } from '../components/ConnectionModal'
import { useT } from '../lib/i18n'

function openConnectionTab(c: Connection, openTab: ReturnType<typeof useApp.getState>['openTab'], setActiveModule: ReturnType<typeof useApp.getState>['setActiveModule']): void {
  if (c.kind === 'ssh') {
    setActiveModule('servers')
    return
  }
  if (c.kind === 'redis') {
    openTab({ type: 'redis-browser', title: `Redis · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `redis:${c.id}` })
    return
  }
  if (c.kind === 'elasticsearch') {
    openTab({ type: 'es-dsl', title: `ES DSL · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `es-dsl:${c.id}` })
    return
  }
  openTab({
    type: 'sql',
    title: `SQL · ${c.name}`,
    params: { connectionId: c.id, database: c.config.database },
    dedupeKey: `sql:${c.id}:${c.config.database ?? ''}`
  })
  setActiveModule('database')
}

export function Dashboard(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const environments = useApp((s) => s.environments)
  const recentLogs = useApp((s) => s.recentLogs)
  const tabs = useApp((s) => s.tabs)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const updateLayout = useApp((s) => s.updateLayout)
  const openTab = useApp((s) => s.openTab)
  const setActiveTab = useApp((s) => s.setActiveTab)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const info = useApp((s) => s.info)
  const toast = useApp((s) => s.toast)
  const [modal, setModal] = useState<{ open: boolean; kind?: ConnectionKind }>({ open: false })
  const [providers, setProviders] = useState<number | null>(null)
  const [logCount, setLogCount] = useState<number | null>(null)
  const [creatingDemo, setCreatingDemo] = useState(false)
  const t = useT()

  useEffect(() => {
    void api.ai.listProviders().then((l) => setProviders(l.length)).catch(() => setProviders(0))
    void api.logs.count().then(setLogCount).catch(() => setLogCount(null))
  }, [])

  // 最近使用的连接：优先收藏，其次按操作日志中的连接使用时间排序
  const recentConnections = useMemo(() => {
    const lastUsed = new Map<string, number>()
    for (const l of recentLogs) {
      if (l.connectionId && !lastUsed.has(l.connectionId)) lastUsed.set(l.connectionId, l.ts)
    }
    return [...connections]
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (lastUsed.get(b.id) ?? 0) - (lastUsed.get(a.id) ?? 0) || b.updatedAt - a.updatedAt)
      .slice(0, 8)
  }, [connections, recentLogs])

  // 最近执行过的 SQL（按连接去重，来自最近操作日志）
  const recentActions = recentLogs.slice(0, 8)

  const createDemo = async (): Promise<void> => {
    setCreatingDemo(true)
    try {
      const conn = await api.app.createDemoDb()
      await refreshConnections()
      openConnectionTab(conn, openTab, setActiveModule)
      toast('success', '示例数据库已就绪')
    } catch (e) {
      toast('error', '创建示例数据库失败：' + String(e))
    } finally {
      setCreatingDemo(false)
    }
  }

  const stats = [
    { label: t('dashboard.statConnections'), value: connections.length, icon: <Database size={15} />, onClick: () => setActiveModule('connections'), tip: '查看连接管理' },
    { label: t('dashboard.statEnvironments'), value: environments.length, icon: <Layers size={15} />, onClick: () => setActiveModule('environments'), tip: '开发 / 测试 / 预发 / 生产环境管理' },
    { label: t('dashboard.statAiModels'), value: providers === null ? '…' : providers, icon: <Bot size={15} />, onClick: () => { setActiveModule('settings'); useApp.getState().setSettingsPath('ai') }, tip: '查看 AI 模型配置' },
    { label: t('dashboard.statLogs'), value: logCount === null ? (recentLogs.length || '…') : logCount, icon: <Clock size={15} />, onClick: () => setActiveModule('logs'), tip: '查看操作日志' }
  ]

  return (
    <div className="h-full overflow-y-auto bg-background">
      <div className="mx-auto max-w-[1100px] space-y-5 p-6">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-card via-card to-accent p-6">
          <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-primary/10 blur-2xl" />
          <div className="flex items-center gap-2 text-[12px] font-medium text-primary">
            <Activity size={14} /> Developer Workbench · v{info?.version ?? '1.0.0'}
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight">{t('dashboard.title')}</h1>
          <p className="mt-1 max-w-[640px] text-[13px] leading-relaxed text-muted-foreground">
            {t('dashboard.subtitle')}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="md" icon={<Plus size={14} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
              {t('dashboard.newConnection')}
            </Button>
            <Button variant="outline" size="md" icon={<SquareTerminal size={14} />} onClick={() => openTab({ type: 'sql', title: 'SQL 编辑器', params: {} })}>
              {t('dashboard.openSql')}
            </Button>
            <Button variant="outline" size="md" icon={<Bot size={14} />} onClick={() => updateLayout({ aiPanelOpen: !useApp.getState().settings.layout.aiPanelOpen })}>
              {useApp.getState().settings.layout.aiPanelOpen ? '收起 AI 助手' : '打开 AI 助手'}
            </Button>
            <Button variant="ghost" size="md" icon={<Search size={14} />} onClick={() => useApp.getState().setPalette(true, 'search')}>
              {t('dashboard.globalSearch')}
            </Button>
          </div>
        </div>

        {/* 统计 */}
        <div className="grid grid-cols-4 gap-3">
          {stats.map((s) => (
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

        {/* 快速开始（没有任何连接时） */}
        {connections.length === 0 && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
            <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Sparkles size={15} className="text-primary" /> {t('dashboard.quickStart')}</div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" icon={<Sparkles size={13} />} loading={creatingDemo} onClick={() => void createDemo()}>
                {t('dashboard.createDemo')}
              </Button>
              <Button variant="outline" size="sm" icon={<Plus size={13} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
                {t('dashboard.createFirst')}
              </Button>
              <Button variant="ghost" size="sm" icon={<Upload size={13} />} onClick={() => setActiveModule('connections')} title="在连接管理 → 导出 / 导入 中从 .env 导入">
                {t('dashboard.importEnv')}
              </Button>
              <span className="text-[11.5px] text-muted-foreground">示例库包含 users / products / orders 三张表，可直接体验 SQL、ER 图与 AI 上下文授权</span>
            </div>
          </div>
        )}

        {/* 继续工作：已打开的标签页 */}
        {tabs.length > 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold"><Play size={14} className="text-primary" /> {t('dashboard.continueWork')}</div>
              <span className="text-[11.5px] text-muted-foreground">{t('dashboard.openTabs', { n: tabs.length })}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tabs.slice(0, 12).map((t) => (
                <button
                  key={t.id}
                  className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-border bg-panel px-2.5 py-1.5 text-[12px] hover:border-primary/50 hover:bg-accent"
                  title={`切换到「${t.title}」`}
                  onClick={() => setActiveTab(t.id)}
                >
                  {t.type === 'sql' ? <Database size={12} className="shrink-0 text-primary" /> : t.type === 'terminal' ? <SquareTerminal size={12} className="shrink-0 text-teal-600" /> : t.type === 'api' ? <Play size={12} className="shrink-0 text-amber-600" /> : <Table2 size={12} className="shrink-0 text-muted-foreground" />}
                  <span className="truncate">{t.title}</span>
                </button>
              ))}
              {tabs.length > 12 && <span className="self-center text-[11.5px] text-muted-foreground">… 还有 {tabs.length - 12} 个</span>}
            </div>
          </div>
        )}

        {/* 最近连接 + 最近操作 */}
        <div className="grid grid-cols-5 gap-3">
          <div className="col-span-2 rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="text-[13px] font-semibold">{t('dashboard.recentConnections')}</div>
              <button className="text-[12px] text-primary hover:underline" onClick={() => setActiveModule('connections')}>
                {t('dashboard.all')}
              </button>
            </div>
            {recentConnections.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-muted-foreground">{t('dashboard.noConnections')}</div>
            ) : (
              <div className="space-y-1">
                {recentConnections.map((c) => {
                  const env = c.environmentId ? environments.find((e) => e.id === c.environmentId) : undefined
                  return (
                    <button
                      key={c.id}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted/70"
                      title={`${c.kind} · ${c.name}（点击继续使用）`}
                      onClick={() => openConnectionTab(c, openTab, setActiveModule)}
                    >
                      <span className="inline-flex h-[18px] min-w-[26px] items-center justify-center rounded px-1 text-[9.5px] font-bold text-white" style={{ background: KIND_COLORS[c.kind] }}>
                        {KIND_SHORT[c.kind]}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{c.name}</span>
                      {env && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: env.color }} title={env.name} />}
                      <span className="max-w-[120px] truncate text-[11px] text-muted-foreground">{c.config.host ?? c.config.filePath?.split(/[\\/]/).pop() ?? ''}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          <div className="col-span-3 rounded-xl border border-border bg-card p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="text-[13px] font-semibold">{t('dashboard.recentActions')}</div>
              <button className="text-[12px] text-primary hover:underline" onClick={() => setActiveModule('logs')}>
                {t('dashboard.viewLogs')}
              </button>
            </div>
            {recentActions.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-muted-foreground">{t('dashboard.noLogs')}</div>
            ) : (
              <div className="space-y-1">
                {recentActions.map((l) => (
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
      </div>
      <ConnectionModal open={modal.open} initialKind={modal.kind} onClose={() => setModal({ open: false })} />
    </div>
  )
}
