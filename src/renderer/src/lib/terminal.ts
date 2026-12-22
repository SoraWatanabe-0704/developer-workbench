import { uiText } from './i18n'
import type { Connection } from '@shared/types'
import { useApp } from '../store/appStore'
import { uid } from './utils'

export function openLocalTerminal(shell = 'bash'): void {
  const termId = uid('term_')
  useApp.getState().openTab({ type: 'terminal', title: uiText('Common.LocalTerminal'), params: { termKind: 'local', shell, title: termId, path: termId } })
}

export function openSshTerminal(conn: Connection): void {
  const termId = uid('term_')
  useApp.getState().openTab({ type: 'terminal', title: `SSH · ${conn.name}`, params: { termKind: 'ssh', connectionId: conn.id, title: termId, path: termId } })
}