import { uiText } from '../../lib/i18n'
import { DEFAULT_SETTINGS, DEFAULT_SHORTCUTS } from '@shared/types'
import { useApp } from '../../store/appStore'
import { SectionTitle, Card } from './shared'

// ------------------------------ 关于 ------------------------------

export function AboutSection(): React.JSX.Element {
  const info = useApp((s) => s.info)
  const updateSettings = useApp((s) => s.updateSettings)
  const rows: [string, string][] = info
    ? [
        [uiText('Settings.Version'), `v${info.version}`],
        [uiText('Settings.Platform'), info.platform],
        [uiText('Settings.DataDirectory'), info.userData],
        [uiText('Settings.LogFile'), info.logFile],
        [uiText('Settings.Credentials'), info.usingSystemKeychain ? uiText('Settings.SystemKeychainKeychainLibsecretDpapi') : uiText('Settings.LocalEncryptionSystemKeychainUnavailable')]
      ]
    : []

  return (
    <div>
      <SectionTitle title={uiText('Settings.AboutDeveloperWorkbench')} desc={uiText('Settings.DatabasesRemoteServersApisAndAi')} />
      <Card>
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-[18px] font-bold text-primary-foreground">DW</div>
          <div>
            <div className="text-[15px] font-semibold">Developer Workbench</div>
            <div className="text-[12px] text-muted-foreground">{uiText('Settings.ElectronReactTypescriptMacosWindowsAnd')}</div>
          </div>
        </div>
        <table className="w-full text-[12.5px]">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-t border-border">
                <td className="w-[120px] py-2 text-muted-foreground">{k}</td>
                <td className="selectable break-all py-2 font-mono text-[11.5px]">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {info && !info.usingSystemKeychain && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-[12px] leading-relaxed text-amber-700 dark:text-amber-400">
            {uiText('Settings.NoSystemKeychainDetectedCredentialsUse')}</div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Settings.Features')}</div>
        <div className="grid grid-cols-1 gap-2 text-[12.5px] md:grid-cols-2">
          {[
            [uiText('Settings.Databases'), uiText('Settings.SqlEditingSchemasDataErDiagrams')],
            [uiText('Settings.AiSqlAssistant'), uiText('Settings.GenerateExplainOptimizeAndFixSql')],
            [uiText('Settings.SshAndSftp'), uiText('Settings.InteractiveShellsJumpHostsFileTransfer')],
            [uiText('Settings.Redis'), uiText('Settings.BrowseAndEditKeysManageTtl')],
            ['Elasticsearch', uiText('Settings.ClustersIndexesDocumentsDslAndAggregations')],
            ['API Client', uiText('Settings.RequestsVariablesScriptsCollectionsAndPostman')],
            [uiText('Settings.AiAssistant'), uiText('Settings.ShareContextAndApproveToolsAcross')],
            [uiText('Settings.SecurityAndAudit'), uiText('Settings.EncryptedCredentialsSshFingerprintsConfirmationsAnd')]
          ].map(([t, d]) => (
            <div key={t} className="rounded-lg border border-border bg-panel p-2.5">
              <div className="font-medium">{t}</div>
              <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">{d}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Settings.Compatibility')}</div>
        <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-muted-foreground">
          <li>{uiText('Settings.OracleUsesThinModeEnableTcp')}</li>
          <li>{uiText('Settings.TheElasticsearchVClientMayRequire')}</li>
          <li>{uiText('Settings.UseAnOpenaiCompatibleApiOr')}</li>
          <li>{uiText('Settings.SettingsConnectionsAndLogsAreStored')}</li>
        </ul>
      </Card>

      <div className="mt-4 flex items-center justify-end gap-4">
        <button
          className="text-[11.5px] text-primary underline hover:text-primary/80"
          onClick={async () => {
            await updateSettings({ onboardingDone: false })
            useApp.getState().setActiveModule('dashboard')
          }}
        >
          {uiText('Settings.ShowWelcomeGuide')}</button>
        <button
          className="text-[11.5px] text-muted-foreground underline hover:text-foreground"
          onClick={async () => {
            const ok = await useApp.getState().confirm({ title: uiText('Settings.ResetSettings'), message: uiText('Settings.ResetAppearanceSqlModeShortcutsAnd'), tone: 'danger', confirmLabel: uiText('Settings.Reset'), requireCheck: uiText('Settings.IConfirmRestoringDefaults') })
            if (!ok) return
            await updateSettings({
              theme: 'light', uiScale: 1, animations: true, sqlExecutionMode: 'mixed', shortcuts: { ...DEFAULT_SHORTCUTS },
              editorFontFamily: DEFAULT_SETTINGS.editorFontFamily, editorFontSize: DEFAULT_SETTINGS.editorFontSize,
              editorFontWeight: DEFAULT_SETTINGS.editorFontWeight, editorLineHeight: DEFAULT_SETTINGS.editorLineHeight,
              editorLigatures: DEFAULT_SETTINGS.editorLigatures, fontProfiles: {}, presentationMode: false
            })
            useApp.getState().toast('success', uiText('Settings.DefaultsRestored'))
          }}
        >
          {uiText('Settings.ResetSettings')}</button>
      </div>
    </div>
  )
}
