import { uiText } from '../lib/i18n'
import Editor, { type OnMount } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { useApp } from '../store/appStore'
import '../lib/monaco'

export interface CodeEditorProps {
  value: string
  onChange?: (v: string) => void
  language?: string
  height?: string | number
  readOnly?: boolean
  onMount?: OnMount
  options?: editor.IStandaloneEditorConstructionOptions
  className?: string
}

export function CodeEditor({ value, onChange, language = 'plaintext', height = '100%', readOnly, onMount, options, className }: CodeEditorProps): React.JSX.Element {
  const theme = useApp((s) => s.themeResolved)
  const fontSize = useApp((s) => s.settings.editorFontSize)
  const fontFamily = useApp((s) => s.settings.editorFontFamily)
  return (
    <div className={className} style={{ height, width: '100%' }}>
      <Editor
        height="100%"
        language={language}
        theme={theme === 'dark' ? 'workbench-dark' : 'workbench-light'}
        value={value}
        onChange={(v) => onChange?.(v ?? '')}
        onMount={onMount}
        loading={<div className="flex h-full items-center justify-center text-[12px] text-muted-foreground">{uiText('CodeEditor.LoadingEditor')}</div>}
        options={{
          fontSize,
          fontFamily,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          wordWrap: 'on',
          tabSize: 2,
          lineNumbersMinChars: 3,
          padding: { top: 8, bottom: 8 },
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, alwaysConsumeMouseWheel: false },
          readOnly: !!readOnly,
          ...options
        }}
      />
    </div>
  )
}