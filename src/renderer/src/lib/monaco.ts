import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

// 本地打包 Monaco（不依赖 CDN，离线可用）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(self as any).MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    if (label === 'json') return new jsonWorker()
    if (label === 'typescript' || label === 'javascript') return new tsWorker()
    return new editorWorker()
  }
}

loader.config({ monaco })

// 自定义 Monaco 主题（跟随全局明暗）
monaco.editor.defineTheme('workbench-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: '1d4ed8', fontStyle: 'bold' },
    { token: 'string', foreground: '15803d' },
    { token: 'number', foreground: 'b45309' },
    { token: 'comment', foreground: '94a3b8', fontStyle: 'italic' },
    { token: 'operator', foreground: '0f766e' }
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.lineHighlightBackground': '#f1f5f9',
    'editorLineNumber.foreground': '#94a3b8',
    'editorLineNumber.activeForeground': '#334155',
    'editor.selectionBackground': '#bfdbfe',
    'editorCursor.foreground': '#2563eb',
    'editorIndentGuide.background1': '#e2e8f0'
  }
})
monaco.editor.defineTheme('workbench-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: '60a5fa', fontStyle: 'bold' },
    { token: 'string', foreground: '86efac' },
    { token: 'number', foreground: 'fbbf24' },
    { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
    { token: 'operator', foreground: '5eead4' }
  ],
  colors: {
    'editor.background': '#161922',
    'editor.lineHighlightBackground': '#1e2433',
    'editorLineNumber.foreground': '#475569',
    'editorLineNumber.activeForeground': '#cbd5e1',
    'editor.selectionBackground': '#1e3a5f',
    'editorCursor.foreground': '#60a5fa',
    'editorIndentGuide.background1': '#262c3a'
  }
})

export { monaco }