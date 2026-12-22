import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { Activity, ArrowRight, ArrowUpRight, Bot, Check, ChevronRight, CircleDashed, Database, FileCode2, History, Layers, Minus, Plus, Sparkles, SquareTerminal, Star, Upload, X } from 'lucide-react'
import type { Connection, ConnectionKind } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, fmtTime, KIND_SHORT, relativeTime } from '../lib/utils'
import { openDemoQuery } from '../lib/demo'
import { Button, Modal } from '../components/ui'
import { EnvImport } from '../components/EnvImport'
import { ConnectionModal } from '../components/ConnectionModal'
import { openSshTerminal, openLocalTerminal } from '../lib/terminal'
import './Dashboard.css'
import { WorkbenchArt } from '../components/WorkbenchArt'
import { useT } from '../lib/i18n'

function openConnectionTab(c: Connection, openTab: ReturnType<typeof useApp.getState>['openTab'], setActiveModule: ReturnType<typeof useApp.getState>['setActiveModule']): void {
  if (c.kind === 'ssh') {
    openSshTerminal(c)
    return
  }
  if (c.kind === 'redis') {
    openTab({ type: 'redis-browser', title: `Redis · ${c.name}`, params: { connectionId: c.id }, dedupeKey: `redis:${c.id}` })
    return
  }
  if (c.kind === 'kafka') {
    openTab({ type: 'kafka', title: c.name, params: { connectionId: c.id }, dedupeKey: 'kafka:' + c.id })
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
  const aiOpen = useApp((s) => s.settings.layout.aiPanelOpen)
  const [showAllTabs, setShowAllTabs] = useState(false)
  const toast = useApp((s) => s.toast)
  const [modal, setModal] = useState<{ open: boolean; kind?: ConnectionKind }>({ open: false })
  const [providers, setProviders] = useState<number | null>(null)
  const [logCount, setLogCount] = useState<number | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [creatingDemo, setCreatingDemo] = useState(false)
  const t = useT()

  useEffect(() => {
    void api.ai.listProviders().then((l) => setProviders(l.length)).catch(() => setProviders(0))
  }, [])

  useEffect(() => {
    void api.logs.count().then(setLogCount).catch(() => setLogCount(null))
  }, [recentLogs])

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

  const recentActions = recentLogs.slice(0, 8)

  const createDemo = async (): Promise<void> => {
    setCreatingDemo(true)
    try {
      const conn = await api.app.createDemoDb()
      await refreshConnections()
      openDemoQuery(conn)
      toast('success', uiText('Dashboard.DemoDatabaseReady'))
    } catch (e) {
      toast('error', uiText('Common.CouldNotCreateDemo') + String(e))
    } finally {
      setCreatingDemo(false)
    }
  }

  const statusIcons = { success: Check, failure: X, cancelled: Minus, pending: CircleDashed }
  const stats = [
    { label: t('dashboard.statConnections'), value: connections.length, icon: <Database size={19} />, onClick: () => setActiveModule('connections') },
    { label: t('dashboard.statEnvironments'), value: environments.length, icon: <Layers size={19} />, onClick: () => setActiveModule('environments') },
    { label: t('dashboard.statAiModels'), value: providers === null ? '…' : providers, icon: <Bot size={19} />, onClick: () => { setActiveModule('settings'); useApp.getState().setSettingsPath('ai') } },
    { label: t('dashboard.statLogs'), value: logCount === null ? (recentLogs.length || '…') : logCount, icon: <History size={19} />, onClick: () => setActiveModule('logs') }
  ]

  return (
    <main className="home h-full overflow-y-auto">
      <div className="home-body">
        <section className="home-banner">
          <WorkbenchArt />
          <div className="relative">
            <h1>{t('dashboard.title')}</h1>
            <p>{t('dashboard.subtitle')}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="primary" size="md" icon={<Plus size={16} />} onClick={() => setModal({ open: true, kind: 'mysql' })}>
                {t('dashboard.newConnection')}
              </Button>
              <Button size="md" icon={<FileCode2 size={15} />} onClick={() => openTab({ type: 'sql', title: t('dashboard.openSql'), params: {} })}>
                {t('dashboard.openSql')}
              </Button>
              <Button size="md" icon={<SquareTerminal size={15} />} onClick={() => openLocalTerminal()}>
                {t('nav.terminal')}
              </Button>
              <Button variant="ghost" size="md" className="text-primary" icon={<Sparkles size={15} />} onClick={() => updateLayout({ aiPanelOpen: !aiOpen })}>
                {t(aiOpen ? 'dashboard.closeAi' : 'dashboard.openAi')}
              </Button>
            </div>
          </div>
        </section>
        <div className="home-stats">
          {stats.map((stat) => (
            <button key={stat.label} onClick={stat.onClick}>
              <span className="metric-icon">{stat.icon}</span>
              <span className="min-w-0">
                <span className="block truncate text-xs text-muted-foreground">{stat.label}</span>
                <strong>{stat.value.toLocaleString()}</strong>
              </span>
              <ArrowUpRight className="ml-auto shrink-0" size={15} />
            </button>
          ))}
        </div>
        {tabs.length > 0 && (
          <section className="home-section">
            <header>
              <Layers size={16} />
              <h2>{t('dashboard.continueWork')}</h2>
              <span className="ml-auto text-xs text-muted-foreground">{t('dashboard.openTabs', { n: tabs.length })}</span>
            </header>
            <div className="flex flex-wrap gap-2 px-5 pb-4">
              {(showAllTabs ? tabs : tabs.slice(0, 8)).map(tab => (
                <button key={tab.id} className="resume-tab" title={tab.title} onClick={() => setActiveTab(tab.id)}>
                  {tab.type === 'terminal' ? <SquareTerminal size={14} /> : <FileCode2 size={14} />}
                  <span className="truncate">{tab.title}</span>
                </button>
              ))}
              {tabs.length > 8 && <Button variant="ghost" onClick={() => setShowAllTabs(!showAllTabs)}>{showAllTabs ? t('dashboard.less') : '+' + (tabs.length - 8)}</Button>}
            </div>
          </section>
        )}
        <div className="home-lists">
          <section className="home-section">
            <header>
              <Database size={16} />
              <h2>{connections.length ? t('dashboard.recentConnections') : t('dashboard.quickStart')}</h2>
              <button onClick={() => setActiveModule('connections')}>{t('nav.connections')}<ChevronRight size={13} /></button>
            </header>
            {!connections.length && (
              <div className="home-start">
                <button disabled={creatingDemo} onClick={() => void createDemo()}>
                  <span className="metric-icon"><Database size={18} /></span>
                  <span><b>{creatingDemo ? t('common.loading') : t('dashboard.createDemo')}</b><small>{t('dashboard.demoHint')}</small></span>
                  <ArrowRight size={15} />
                </button>
                <button onClick={() => setImportOpen(true)}>
                  <span className="metric-icon"><Upload size={18} /></span>
                  <span><b>{t('dashboard.importEnv')}</b><small>{t('dashboard.importHint')}</small></span>
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
            {recentConnections.map(c => {
              const env = environments.find(e => e.id === c.environmentId)
              return (
                <button key={c.id} className="connection-row" title={c.name} onClick={() => openConnectionTab(c, openTab, setActiveModule)}>
                  <span className="kind-block" data-kind={c.kind}>{KIND_SHORT[c.kind]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <b className="truncate">{c.name}</b>
                      {c.favorite && <Star className="shrink-0 fill-amber-400 text-amber-400" size={12} />}
                    </span>
                    <small className="truncate">{c.config.host ?? c.config.filePath?.split(/[\\/]/).pop() ?? ''}</small>
                  </span>
                  {env && <span className="flex max-w-[34%] items-center gap-1.5 text-xs text-muted-foreground">
                    <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: env.color }} />
                    <span className="truncate">{env.name}</span>
                  </span>}
                  <ChevronRight size={14} />
                </button>
              )
            })}
          </section>
          <section className="home-section">
            <header>
              <Activity size={17} />
              <h2>{t('dashboard.recentActions')}</h2>
              <button onClick={() => setActiveModule('logs')}>{t('dashboard.viewLogs')}<ChevronRight size={13} /></button>
            </header>
            {!recentActions.length && (
              <div className="activity-empty">
                <History size={28} />
                <b>{t('dashboard.noLogs')}</b>
                <span>{t('dashboard.logsHint')}</span>
              </div>
            )}
            {recentActions.map(l => {
              const Icon = statusIcons[l.result] ?? CircleDashed
              return (
                <div key={l.id} className="activity-row">
                  <span data-result={l.result} title={l.result}><Icon size={13} strokeWidth={2.5} /></span>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate" title={l.action}>{l.action}</b>
                    <small className="truncate">{l.connectionName || l.module}{l.environment && ' · ' + l.environment}</small>
                  </div>
                  <time className="text-xs text-muted-foreground" title={fmtTime(l.ts)}>{relativeTime(l.ts)}</time>
                </div>
              )
            })}
          </section>
        </div>
      </div>
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={t('dashboard.importEnv')}>
        <EnvImport onImported={() => setImportOpen(false)} />
      </Modal>
      <ConnectionModal open={modal.open} initialKind={modal.kind} onClose={() => setModal({ open: false })} />
    </main>
  )
}
