import { uiText } from '../lib/i18n'
import { useState } from 'react'
import { FileUp } from 'lucide-react'
import { api, errMsg } from '../lib/utils'
import { useApp } from '../store/appStore'
import { Button, Textarea } from './ui'

export function EnvImport({ onImported }: { onImported?: () => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [file, setFile] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const toast = useApp(s => s.toast)
  const loadFile = async (): Promise<void> => {
    try {
      const path = await api.dialog.pickFile({ title: uiText('EnvImport.SelectEnvFile') })
      if (path) setFile(path)
    } catch (e) {
      toast('error', errMsg(e))
    }
  }
  const submit = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await api.connections.importEnv(file ? await api.file.readText(file) : text)
      toast(res.created ? 'success' : 'info', uiText('EnvImport.Added') + res.created + uiText('EnvImport.ConnectionsSkipped') + res.skipped + uiText('EnvImport.ExistingConnections'))
      if (res.warnings.length) toast('info', res.warnings.slice(0, 2).join('；'))
      if (res.created) {
        setFile(null)
        setText('')
        await useApp.getState().refreshConnections()
        onImported?.()
      }
    } catch (e) {
      toast('error', uiText('Common.ImportFailed') + errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      <div className="text-xs leading-relaxed text-muted-foreground">{uiText('EnvImport.ChooseAFileOrPasteVariables')}</div>
      {file ? (
        <div className="flex items-center gap-2 rounded-lg border bg-panel p-3">
          <FileUp size={16} className="shrink-0 text-primary" />
          <span className="flex-1 truncate" title={file}>{file.split(/[\\/]/).pop()}</span>
          <Button variant="ghost" disabled={busy} onClick={() => setFile(null)}>{uiText('Common.Remove')}</Button>
        </div>
      ) : (
        <Textarea rows={5} disabled={busy} spellCheck={false} className="field-mono text-xs" value={text} onChange={e => setText(e.target.value)}
          placeholder={'DATABASE_URL=postgres://user:pass@localhost:5432/app\nREDIS_URL=redis://localhost:6379/0'} />
      )}
      <div className="flex justify-between gap-2">
        <Button variant="outline" disabled={busy} icon={<FileUp size={14} />} onClick={() => void loadFile()}>{uiText('EnvImport.SelectEnvFile')}</Button>
        <Button variant="primary" loading={busy} disabled={!file && !text.trim()} onClick={() => void submit()}>{uiText('EnvImport.ConfirmImport')}</Button>
      </div>
    </div>
  )
}
