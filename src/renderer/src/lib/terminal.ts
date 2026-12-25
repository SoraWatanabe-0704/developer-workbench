import { uiText } from './i18n'
import type { Connection } from '@shared/types'
import { useApp } from '../store/appStore'
import { uid } from './utils'

export function openLocalTerminal(shell?: string, cwd?: string): void {
  const { settings, scope } = useApp.getState()
  const opts = settings.terminalOptions
  const custom = opts?.projects?.[scope.current]
  shell = shell || custom?.shell || opts?.shell || 'system'
  cwd = cwd || custom?.cwd || opts?.cwd || undefined
  const termId = uid('term_')
  useApp.getState().openTab({
    type: 'terminal',
    title: uiText('Common.LocalTerminal'),
    params: { termKind: 'local', shell, terminalCwd: cwd, title: termId, path: termId }
  })
}

export function openSshTerminal(conn: Connection, terminalCwd?: string): void {
  const termId = uid('term_')
  useApp.getState().openTab({
    type: 'terminal',
    title: `SSH · ${conn.name}`,
    params: { termKind: 'ssh', terminalCwd, connectionId: conn.id, title: termId, path: termId }
  })
}
