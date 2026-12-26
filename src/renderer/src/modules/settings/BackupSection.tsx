import { LocalSnapshots } from './LocalSnapshots'
import { uiText } from '../../lib/i18n'
import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Upload } from 'lucide-react'
import { useApp } from '../../store/appStore'
import { useAiStore } from '../../store/aiStore'
import { useApiTree } from '../../store/apiTreeStore'
import { api, errMsg, fmtBytes } from '../../lib/utils'
import { Button, Textarea } from '../../components/ui'
import { SectionTitle, Card } from './shared'

// ------------------------------ 数据与备份 ------------------------------

type RestoreOpts = { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }

interface RestoreResult {
  connections: number
  environments: number
  aiProviders: number
  collections: number
  items: number
  apiEnvironments: number
  settings: boolean
}

export function BackupSection(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const [includeSecrets, setIncludeSecrets] = useState(false)
  const [exported, setExported] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [restoreText, setRestoreText] = useState('')
  const [opts, setOpts] = useState<Required<RestoreOpts>>({ connections: true, environments: true, aiProviders: true, api: true, settings: true })
  const [lastResult, setLastResult] = useState<RestoreResult | null>(null)

  const afterRestore = async (): Promise<void> => {
    const st = useApp.getState()
    await st.init()
    await st.refreshConnections()
    await st.refreshEnvironments()
    void useAiStore.getState().refreshProviders()
    useApiTree.getState().bump()
  }

  const doExportFile = async (kind: 'all' | 'connections' | 'collections' | 'envvars' | 'layout'): Promise<void> => {
    setBusy(kind)
    try {
      const res = await api.backup.exportToFile(kind, includeSecrets)
      if (res) toast('success', uiText('Settings.ExportedTo', fmtBytes(res.size), res.path))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doExportText = async (): Promise<void> => {
    setBusy('text')
    try {
      const text = await api.backup.exportAll(includeSecrets)
      setExported(text)
      toast('success', uiText('Settings.BackupGeneratedCopyAndSaveIt', fmtBytes(new Blob([text]).size)))
    } catch (e) {
      toast('error', uiText('Common.ExportFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const confirmRestore = async (): Promise<boolean> => {
    return confirm({
      title: uiText('Settings.RestoreBackup'),
      message: uiText('Settings.RestoreTheSelectedDataExistingConfiguration'),
      details: [uiText('Settings.ReEnterAnyCredentialsOmittedFrom'), uiText('Settings.BackUpTheCurrentConfigurationFirst')],
      tone: 'danger',
      confirmLabel: uiText('Settings.ConfirmRestore'),
      requireCheck: uiText('Settings.IUnderstandThatMatchingIdsWill')
    })
  }

  const describe = (r: RestoreResult): string => uiText('Settings.RestoredConnectionsEnvironmentsModelsCollectionsRequests', r.connections, r.environments, r.aiProviders, r.collections, r.items, r.apiEnvironments, r.settings ? uiText('Settings.SettingsRestored') : '')

  const doRestoreFile = async (): Promise<void> => {
    setBusy('restore-file')
    try {
      const ok = await confirmRestore()
      if (!ok) return
      const res = await api.backup.restoreFromFile(opts)
      if (res) {
        setLastResult(res)
        toast('success', describe(res))
        await afterRestore()
      }
    } catch (e) {
      toast('error', uiText('Common.RestoreFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  const doRestoreText = async (): Promise<void> => {
    if (!restoreText.trim()) return toast('warning', uiText('Settings.PasteBackupJsonFirst'))
    setBusy('restore-text')
    try {
      const ok = await confirmRestore()
      if (!ok) return
      const res = await api.backup.restoreText(restoreText, opts)
      setLastResult(res)
      toast('success', describe(res))
      setRestoreText('')
      await afterRestore()
    } catch (e) {
      toast('error', uiText('Common.RestoreFailed') + errMsg(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SectionTitle title={uiText('Common.DataBackup')} desc={uiText('Settings.BackUpOrRestoreConnectionsEnvironments')} />

      <LocalSnapshots />
      <Card>
        <div className="mb-3 text-[13px] font-semibold">{uiText('Common.Export')}</div>
        <label className="mb-3 flex items-start gap-2 rounded-lg border border-border bg-panel p-3 text-[12px] leading-relaxed text-muted-foreground">
          <input type="checkbox" className="mt-[3px] accent-[var(--primary)]" checked={includeSecrets} onChange={(e) => setIncludeSecrets(e.target.checked)} />
          <span>
            <b className={includeSecrets ? 'text-destructive' : ''}>{uiText('Settings.IncludeSecretsNotRecommended')}</b>{uiText('Settings.IncludesEncryptedSecretsProtectExportedFiles')}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Download size={13} />} loading={busy === 'all'} onClick={() => void doExportFile('all')}>{uiText('Settings.ExportAllToFile')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'connections'} onClick={() => void doExportFile('connections')}>{uiText('Settings.ConnectionsOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'collections'} onClick={() => void doExportFile('collections')}>{uiText('Settings.ApiCollectionsOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'envvars'} onClick={() => void doExportFile('envvars')}>{uiText('Settings.ApiVariablesOnly')}</Button>
          <Button variant="outline" size="sm" icon={<Download size={13} />} loading={busy === 'layout'} onClick={() => void doExportFile('layout')}>{uiText('Settings.LayoutOnly')}</Button>
          <Button variant="ghost" size="sm" loading={busy === 'text'} onClick={() => void doExportText()}>{uiText('Settings.GenerateJson')}</Button>
        </div>
        {exported && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>{uiText('Settings.FullBackup')}{fmtBytes(new Blob([exported]).size)}）</span>
              <div className="flex gap-1">
                <Button variant="ghost" size="xs" onClick={() => { void navigator.clipboard.writeText(exported).then(() => toast('success', uiText('ApiClient.Copied'))).catch(() => toast('error', uiText('Common.CopyFailed'))) }}>{uiText('Common.Copy')}</Button>
                <Button variant="ghost" size="xs" onClick={() => setExported('')}>{uiText('Common.Hide')}</Button>
              </div>
            </div>
            <Textarea readOnly className="field-mono h-[120px] text-[11px]" value={exported} />
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="mb-2 text-[13px] font-semibold">{uiText('Common.Restore')}</div>
        <div className="mb-3 grid grid-cols-2 gap-2 text-[12.5px] md:grid-cols-3">
          {(
            [
              ['connections', uiText('Common.Connections')],
              ['environments', uiText('Common.Environments')],
              ['aiProviders', uiText('Settings.AiModelSettings')],
              ['api', uiText('Settings.ApiCollectionsEnvironmentsAndHistory')],
              ['settings', uiText('Settings.SettingsAndLayout')]
            ] as [keyof RestoreOpts, string][]
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="checkbox" className="accent-[var(--primary)]" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="primary" size="sm" icon={<Upload size={13} />} loading={busy === 'restore-file'} onClick={() => void doRestoreFile()}>{uiText('Settings.RestoreFromFile')}</Button>
        </div>
        <div className="mb-1 text-[11.5px] text-muted-foreground">{uiText('Settings.OrPasteBackupJson')}</div>
        <Textarea className="field-mono h-[100px] text-[11px]" placeholder='{"version":1,"exportedAt":...,"connections":[...]}' value={restoreText} onChange={(e) => setRestoreText(e.target.value)} />
        <div className="mt-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><AlertTriangle size={12} />  {uiText('Settings.OnlyRestoreTrustedBackupsEncryptedCredentials')}</div>
          <Button variant="outline" size="sm" loading={busy === 'restore-text'} disabled={!restoreText.trim()} onClick={() => void doRestoreText()}>{uiText('Settings.RestoreFromText')}</Button>
        </div>
        {lastResult && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[12.5px] text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 size={14} className="mt-[2px] shrink-0" />
            {describe(lastResult)}
          </div>
        )}
      </Card>
    </div>
  )
}
