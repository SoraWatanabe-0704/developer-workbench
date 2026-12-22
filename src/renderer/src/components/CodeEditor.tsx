import { resolveFont, type FontScope } from '@shared/fonts'
import { uiText } from '../lib/i18n'
import Editor, { type OnMount } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { useApp } from '../store/appStore'
import '../lib/monaco'

export interface CodeEditorProps {
  fontScope?: FontScope
  value: string
  onChange?: (v: string) => void
  language?: string
  height?: string | number
  readOnly?: boolean
  onMount?: OnMount
  options?: editor.IStandaloneEditorConstructionOptions
  className?: string
}

export function CodeEditor({ fontScope, value, onChange, language = 'plaintext', height = '100%', readOnly, onMount, options, className }: CodeEditorProps): React.JSX.Element {
  const theme = useApp((s) => s.themeResolved)
  const font = resolveFont(useApp(s => s.settings), fontScope)
  return (
    <div data-font-scope={fontScope} className={className} style={{ height, width: '100%' }}>
      <Editor
        height="100%"
        language={language}
        theme={theme === 'dark' ? 'workbench-dark' : 'workbench-light'}
        value={value}
        onChange={(v) => onChange?.(v ?? '')}
        onMount={onMount}
        loading={<div className="flex h-full items-center justify-center text-[12px] text-muted-foreground">{uiText('CodeEditor.LoadingEditor')}</div>}
        options={{
          fontSize: font.size,
          fontFamily: font.family,
          lineHeight: font.lineHeight ? Math.round(font.size * font.lineHeight) : 0,
          fontWeight: String(font.weight),
          fontLigatures: font.ligatures,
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