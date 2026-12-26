import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { type SqlExecutionMode } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, cn } from '../../lib/utils'
import { Badge, IconButton, Spinner } from '../../components/ui'
import { SectionTitle, Card } from './shared'
import { ShellRulesCard } from './ShellRulesCard'
import { NetworkApiCard } from './NetworkApiCard'

// ------------------------------ SQL 执行与安全 ------------------------------

export function SqlSection(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [knownHosts, setKnownHosts] = useState<Record<string, string> | null>(null)

  useEffect(() => {
    void api.connections.knownHosts().then(setKnownHosts).catch(() => setKnownHosts({}))
  }, [])

  const modes: { key: SqlExecutionMode; title: string; desc: string }[] = [
    { key: 'auto', title: uiText('Settings.Automatic'), desc: uiText('Settings.RunReadOnlyStatementsAutomaticallyConfirm') },
    { key: 'mixed', title: uiText('Settings.MixedDefault'), desc: uiText('Settings.AssessEachStatementRunSafeReads') },
    { key: 'manual', title: uiText('Settings.Manual'), desc: uiText('Settings.ConfirmEveryStatementIncludingSelect') }
  ]

  const setMode = async (m: SqlExecutionMode): Promise<void> => {
    await updateSettings({ sqlExecutionMode: m })
    toast('success', uiText('Settings.SqlModeChangedTo', modes.find((x) => x.key === m)?.title))
  }

  return (
    <div>
      <SectionTitle title={uiText('Common.SqlSafety')} desc={uiText('Settings.ChooseWhenToConfirmSqlStatements')} />
      <div className="space-y-2.5">
        {modes.map((m) => (
          <button key={m.key} className={cn('flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors', settings.sqlExecutionMode === m.key ? 'border-primary bg-primary/5 ring-1 ring-primary/25' : 'border-border bg-card hover:border-primary/40')} onClick={() => void setMode(m.key)}>
            <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border', settings.sqlExecutionMode === m.key ? 'border-primary' : 'border-muted-foreground/40')}>
              {settings.sqlExecutionMode === m.key && <span className="h-2 w-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">{m.title}</span>
              <span className="mt-1 block text-[12px] leading-relaxed text-muted-foreground">{m.desc}</span>
            </span>
          </button>
        ))}
      </div>

      <Card className="mt-4">
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-emerald-600" />  {uiText('Settings.AlwaysOnSafeguards')}</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>{uiText('Settings.AiGeneratedSqlRequiresConfirmationEven')}</li>
          <li>{uiText('Settings.CheckTheTargetEnvironmentCarefullyBefore')}</li>
          <li>{uiText('Settings.DestructiveOperationsAndUnfilteredUpdatesOr')}</li>
          <li>{uiText('Settings.EachStatementIsClassifiedByType')}</li>
        </ul>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-semibold"><ShieldCheck size={15} className="text-primary" />  {uiText('Settings.TrustedSshHostKeys')}</div>
          <Badge color="gray">{knownHosts ? Object.keys(knownHosts).length : 0}  {uiText('Common.Items')}</Badge>
        </div>
        <div className="mb-2 text-[12px] text-muted-foreground">{uiText('Settings.VerifyTheFingerprintOnFirstConnection')}</div>
        {knownHosts === null ? (
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground"><Spinner size={12} />  {uiText('Common.Loading')}</div>
        ) : Object.keys(knownHosts).length === 0 ? (
          <div className="text-[12px] text-muted-foreground">{uiText('Settings.NoTrustedHosts')}</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="w-full text-[12px]">
              <thead className="bg-panel text-[11px] text-muted-foreground"><tr><th className="px-2.5 py-1.5 text-left font-medium">host:port</th><th className="px-2.5 py-1.5 text-left font-medium">{uiText('Settings.Fingerprint')}</th><th className="w-[70px] px-2 py-1.5"></th></tr></thead>
              <tbody>
                {Object.entries(knownHosts).map(([k, v]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="px-2.5 py-1.5 font-mono">{k}</td>
                    <td className="break-all px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">{v}</td>
                    <td className="px-2 py-1.5 text-right">
                      <IconButton
                        size="sm"
                        title={uiText('Settings.RemoveFingerprint')}
                        onClick={async () => {
                          const ok = await useApp.getState().confirm({ title: uiText('Settings.RemoveTrustedFingerprint'), message: uiText('Settings.RemoveTheFingerprintForYouWill', k), tone: 'danger', confirmLabel: uiText('Common.Delete') })
                          if (!ok) return
                          await api.connections.removeKnownHost(k)
                          setKnownHosts(await api.connections.knownHosts())
                        }}
                      >
                        <Trash2 size={13} className="text-destructive" />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ShellRulesCard />
      <NetworkApiCard />
    </div>
  )
}
