import { uiText } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, FileCode2, Save, RefreshCw } from 'lucide-react'
import type { WorkspaceTab } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, errMsg, fmtBytes, fmtTime } from '../lib/utils'
import { Badge, Button, Spinner } from '../components/ui'
import { CodeEditor } from '../components/CodeEditor'

export function langByPath(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  if (['sql', 'ddl'].includes(ext)) return 'sql'
  if (['json', 'jsonc', 'json5', 'lock'].includes(ext) || path.toLowerCase().endsWith('.json')) return 'json'
  if (['js', 'mjs', 'cjs', 'jsx'].includes(ext)) return 'javascript'
  if (['ts', 'tsx'].includes(ext)) return 'typescript'
  if (['sh', 'bash', 'zsh'].includes(ext) || path.toLowerCase().endsWith('.bashrc')) return 'shell'
  if (['yml', 'yaml', 'conf', 'ini', 'env', 'properties', 'toml', 'xml', 'html', 'css', 'md', 'txt', 'log', 'py', 'java', 'go', 'rs', 'c', 'h', 'cpp'].includes(ext)) return 'plaintext'
  return 'plaintext'
}

interface EditorState {
  loading: boolean
  error: string | null
  path: string
  content: string
  original: string
  mtime: number | null
  size: number
  truncated: boolean
  binary: boolean
}

export function FileEditorPane({ connectionId, path, onSaved,fileLine }: { fileLine?:number; connectionId?: string; path: string; onSaved?: () => void }): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const theme = useApp((s) => s.themeResolved)
  const [st, setSt] = useState<EditorState>({ loading: true, error: null, path, content: '', original: '', mtime: null, size: 0, truncated: false, binary: false })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setSt((s) => ({ ...s, loading: true, error: null }))
    try {
      const res = connectionId ? await api.sftp.readFile(connectionId, path) : await api.sftp.readLocal(path)
      setSt({ loading: false, error: null, path: res.path, content: res.content, original: res.content, mtime: res.mtime, size: res.size, truncated: res.truncated, binary: res.binary })
    } catch (e) {
      setSt((s) => ({ ...s, loading: false, error: errMsg(e) }))
    }
  }, [connectionId, path])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = st.content !== st.original

  const save = async (force = false): Promise<void> => {
    setSaving(true)
    try {
      if (connectionId) {
        const res = await api.sftp.writeFile({ connectionId, path: st.path, content: st.content, expectedMtime: st.mtime, force })
        setSt((s) => ({ ...s, original: s.content, mtime: res.mtime ?? s.mtime }))
        toast('success', uiText('FileEditor.RemoteFileSaved'))
      } else {
        await api.sftp.writeLocal(st.path, st.content)
        setSt((s) => ({ ...s, original: s.content }))
        toast('success', uiText('FileEditor.LocalFileSaved'))
      }
      onSaved?.()
    } catch (e) {
      const msg = errMsg(e)
      if (connectionId && /REMOTE_FILE_CHANGED|已被外部修改|external/i.test(msg)) {
        const ok = await confirm({
          title: uiText('FileEditor.RemoteFileChanged'),
          message: uiText('FileEditor.AnotherApplicationChangedThisFileOverwriting'),
          tone: 'danger',
          confirmLabel: uiText('FileEditor.Overwrite')
        })
        if (ok) {
          setSaving(false)
          await save(true)
          return
        }
      } else {
        toast('error', uiText('Common.SaveFailed') + msg)
      }
    } finally {
      setSaving(false)
    }
  }

  if (st.loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-muted-foreground">
        <Spinner />  {uiText('FileEditor.ReadingFile')}</div>
    )
  }
  if (st.error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle size={24} className="text-destructive" />
        <div className="break-all text-[12.5px] text-destructive">{st.error}</div>
        <Button variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={() => void load()}>
          {uiText('Common.Retry')}</Button>
      </div>
    )
  }
  if (st.binary) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-[12.5px] text-muted-foreground">
        <FileCode2 size={26} />
        <div className="font-medium text-foreground/80">{uiText('FileEditor.BinaryFileTextEditingUnavailable')}</div>
        <div>{fmtBytes(st.size)} · {path}</div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="work-toolbar flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <FileCode2 size={14} className="text-primary" />
        <span className="min-w-0 truncate font-mono text-[12.5px]" title={st.path}>{st.path}</span>
        {dirty && <Badge color="amber">{uiText('Common.Unsaved')}</Badge>}
        {st.truncated && <Badge color="orange">{uiText('FileEditor.ShowingFirst')} {fmtBytes(st.content.length)}{uiText('FileEditor.File')} {fmtBytes(st.size)}{uiText('FileEditor.ReadOnly')}</Badge>}
        <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground">
          {fmtBytes(st.size)}  {uiText('FileEditor.Modified')} {fmtTime(st.mtime)}
        </span>
        <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} onClick={() => void load()} title={uiText('FileEditor.ReadAgain')}>
          {uiText('FileEditor.Reload')}</Button>
        <Button variant="primary" size="sm" icon={<Save size={13} />} loading={saving} disabled={!dirty || st.truncated} onClick={() => void save()} title={uiText('Common.Save')}>
          {uiText('Common.Save')}</Button>
      </div>
      <div className="min-h-0 flex-1" style={{ background: theme === 'dark' ? '#161922' : '#ffffff' }}>
        <CodeEditor onMount={editor=>{if(fileLine){editor.revealLineInCenter(fileLine);editor.setPosition({lineNumber:fileLine,column:1})}}} fontScope="file" value={st.content} language={langByPath(st.path)} readOnly={st.truncated} onChange={(v) => setSt((s) => ({ ...s, content: v }))} />
      </div>
    </div>
  )
}

export function FileEditor({ tab }: { tab: WorkspaceTab }): React.JSX.Element {
  return <FileEditorPane fileLine={tab.params.fileLine} connectionId={tab.params.connectionId} path={tab.params.path ?? ''} />
}