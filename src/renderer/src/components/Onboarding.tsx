import { uiText } from '../lib/i18n'
import { useState } from 'react'
import { ArrowRight, Bot, CheckCircle2, Database, Layers, Server, ShieldCheck, Sparkles, SquareTerminal, Upload } from 'lucide-react'
import { WorkbenchArt } from './WorkbenchArt'
import { useApp } from '../store/appStore'
import { ConnectionModal } from './ConnectionModal'
import { EnvImport } from './EnvImport'
import { openDemoQuery } from '../lib/demo'
import { api, errMsg, shortcutLabel } from '../lib/utils'
import { Badge, Button, Modal, Spinner, cn } from './ui'

/** 首次启动引导：3 步完成从安装到第一条 SQL / API 请求的「啊哈时刻」 */
export function OnboardingWizard(): React.JSX.Element {
  const ready = useApp((s) => s.ready)
  const settings = useApp((s) => s.settings)
  const canPersistSession = useApp((s) => s.canPersistSession)
  const updateSettings = useApp((s) => s.updateSettings)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const setSettingsPath = useApp((s) => s.setSettingsPath)
  const toast = useApp((s) => s.toast)
  const [dismissed, setDismissed] = useState(false)
  const [action, setAction] = useState<'new' | 'import' | null>(null)
  const [step, setStep] = useState(0)
  const [creatingDemo, setCreatingDemo] = useState(false)

  if (!ready || !canPersistSession || dismissed || settings.onboardingDone) return <></>

  const finish = async (): Promise<void> => {
    setDismissed(true)
    await updateSettings({ onboardingDone: true })
  }

  const createDemo = async (): Promise<void> => {
    setCreatingDemo(true)
    try {
      const conn = await api.app.createDemoDb()
      await refreshConnections()
      setDismissed(true)
      await updateSettings({ onboardingDone: true })
      openDemoQuery(conn)
      setActiveModule('database')
      toast('success', uiText('Onboarding.DemoReadyPress') + shortcutLabel(settings.shortcuts.executeSql) + uiText('Onboarding.ToRunTheQuery'))
    } catch (e) {
      toast('error', uiText('Common.CouldNotCreateDemo') + errMsg(e))
    } finally {
      setCreatingDemo(false)
    }
  }

  if (action === 'new') {
    return <ConnectionModal open onClose={() => setAction(null)} onSaved={() => void finish()} />
  }
  if (action === 'import') {
    return (
      <Modal open onClose={() => setAction(null)} title={uiText('Common.ImportEnvConnections')}>
        <EnvImport onImported={() => void finish()} />
      </Modal>
    )
  }

  const features = [
    { icon: <Database size={16} />, title: uiText('Onboarding.Databases'), desc: uiText('Onboarding.QueryInspectSchemasAndTransferData') },
    { icon: <SquareTerminal size={16} />, title: uiText('Onboarding.SshSftpPortForwarding'), desc: uiText('Onboarding.RemoteTerminalsFileTransfersAndPort') },
    { icon: <Layers size={16} />, title: 'Redis / Elasticsearch', desc: uiText('Onboarding.ExploreKeysManageIndexesAndRun') },
    { icon: <Bot size={16} />, title: uiText('Onboarding.AiAssistant'), desc: uiText('Onboarding.ExplainQueriesAndTroubleshootErrors') },
    { icon: <Server size={16} />, title: uiText('Onboarding.ApiTesting'), desc: uiText('Onboarding.TestHttpRequestsWebsocketsAndSse') },
    { icon: <ShieldCheck size={16} />, title: uiText('Onboarding.SecurityAndAudit'), desc: uiText('Onboarding.ReviewActivityAndIdentifyHighRisk') }
  ]

  return (
    <Modal
      open
      onClose={() => void finish()}
      title={uiText('Onboarding.WelcomeToDeveloperWorkbench')}
      width={720}
      footer={
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-1.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className={cn('h-1.5 w-6 rounded-full', i === step ? 'bg-primary' : 'bg-muted')} />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="md" onClick={() => void finish()}>{uiText('Onboarding.Skip')}</Button>
            {step > 0 && <Button variant="outline" size="md" onClick={() => setStep(step - 1)}>{uiText('Onboarding.Back')}</Button>}
            {step < 2 && (
              <Button variant="primary" size="md" icon={<ArrowRight size={14} />} onClick={() => setStep(step + 1)}>
                {uiText('Onboarding.Next')}</Button>
            )}
            {step === 2 && (
              <Button variant="primary" size="md" icon={<CheckCircle2 size={14} />} onClick={() => void finish()}>
                {uiText('Onboarding.GetStarted')}</Button>
            )}
          </div>
        </div>
      }
    >
      {step === 0 && (
        <div className="space-y-4">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-accent to-primary/15 px-5 py-6">
            <WorkbenchArt />
            <div className="relative text-lg font-semibold">{uiText('Onboarding.StartWithAConnection')}</div>
            <p className="relative mt-1 text-muted-foreground">{uiText('Onboarding.TryTheDemoOrImportYour')}</p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {features.map((f) => (
              <div key={f.title} className="rounded-lg border border-border bg-card p-3">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                  <span className="text-primary">{f.icon}</span>
                  {f.title}
                </div>
                <div className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div>
            <div className="text-[13.5px] font-semibold">{uiText('Onboarding.ChooseAWayToAddYour')}</div>
            <div className="mt-1 text-[12px] text-muted-foreground">{uiText('Onboarding.TryTheBuiltInDatabaseTo')}</div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <button className="flex flex-col items-start gap-2 rounded-xl border border-primary/50 bg-primary/5 p-3.5 text-left transition-colors hover:bg-primary/10 disabled:opacity-60" disabled={creatingDemo} onClick={() => void createDemo()}>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">{creatingDemo ? <Spinner size={14} /> : <Sparkles size={16} />}</span>
              <span className="text-[12.5px] font-semibold">{uiText('Onboarding.CreateSqliteDemo')}</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">{uiText('Onboarding.OpenAQueryWithSampleUsers')}</span>
              <Badge color="green">{uiText('Onboarding.Recommended')}</Badge>
            </button>
            <button
              className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50"
              onClick={() => setAction('new')}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground/80"><Database size={16} /></span>
              <span className="text-[12.5px] font-semibold">{uiText('Common.NewConnection')}</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">{uiText('Onboarding.ConnectToADatabaseSshRedis')}</span>
            </button>
            <button
              className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50"
              onClick={() => setAction('import')}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground/80"><Upload size={16} /></span>
              <span className="text-[12.5px] font-semibold">{uiText('Onboarding.ImportEnv')}</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">{uiText('Onboarding.ReadDatabaseRedisAndElasticsearchVariables')}</span>
            </button>
          </div>
          <div className="rounded-lg border border-dashed border-border p-3 text-[11.5px] leading-relaxed text-muted-foreground">
            {uiText('Onboarding.ImportJsonBackupsFromConnectionsExport')}</div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="text-[13.5px] font-semibold">{uiText('Onboarding.ConfigureAiOptional')}</div>
          <div className="rounded-xl border border-border bg-panel p-4 text-[12px] leading-relaxed text-muted-foreground">
            <p>{uiText('Onboarding.ConnectAnOpenaiCompatibleServiceOr')}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>{uiText('Onboarding.YourMessagesSharedContextAndSelected')}</li>
              <li>{uiText('Onboarding.RedactionRulesApplyToChatsSkills')}</li>
              <li>{uiText('Onboarding.SetAMonthlyTokenLimitAnd')}</li>
              <li>{uiText('Onboarding.DatabaseSshRedisEsAndApi')}</li>
            </ul>
          </div>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="md"
              icon={<Bot size={14} />}
              onClick={() => {
                void finish()
                setActiveModule('settings')
                setSettingsPath('ai')
              }}
            >
              {uiText('Onboarding.ConfigureAi')}</Button>
            <Button variant="outline" size="md" onClick={() => void finish()}>{uiText('Onboarding.Later')}</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
