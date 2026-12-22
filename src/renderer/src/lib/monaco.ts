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
    { token: 'keyword', foreground: '4649c9', fontStyle: 'bold' },
    { token: 'string', foreground: '15803d' },
    { token: 'number', foreground: 'b45309' },
    { token: 'comment', foreground: '677993', fontStyle: 'italic' },
    { token: 'operator', foreground: '0f766e' }
  ],
  colors: {
    'focusBorder': '#868aea',
    'editor.background': '#ffffff',
    'editor.lineHighlightBackground': '#f1f5f9',
    'editorLineNumber.foreground': '#677993',
    'editorLineNumber.activeForeground': '#334155',
    'editor.selectionBackground': '#d9deff',
    'editorCursor.foreground': '#494fd6',
    'editorIndentGuide.background1': '#e2e8f0'
  }
})
monaco.editor.defineTheme('workbench-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'a1a9ff', fontStyle: 'bold' },
    { token: 'string', foreground: '86efac' },
    { token: 'number', foreground: 'fbbf24' },
    { token: 'comment', foreground: '99a8c3', fontStyle: 'italic' },
    { token: 'operator', foreground: '5eead4' }
  ],
  colors: {
    'focusBorder': '#737ddd',
    'editor.background': '#1a2031',
    'editor.lineHighlightBackground': '#252d3f',
    'editorLineNumber.foreground': '#8393af',
    'editorLineNumber.activeForeground': '#cbd5e1',
    'editor.selectionBackground': '#363f75',
    'editorCursor.foreground': '#a1a9ff',
    'editorIndentGuide.background1': '#262c3a'
  }
})

export { monaco }