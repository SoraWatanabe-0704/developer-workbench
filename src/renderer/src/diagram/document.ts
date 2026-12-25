import { page, type Page } from '@shared/diagram'
import type { WorkspaceTab } from '@shared/types'
import { api, errMsg } from '../lib/utils'
import { useApp } from '../store/appStore'
import { createStore, type StoreApi } from 'zustand'

const opened = new Map<string, Promise<DocumentState>>()
export function acquire(tab: WorkspaceTab) {
  const id = tab.params.path || tab.id
  let current = opened.get(id)
  if (!current) {
    current = api.diagram
      .read(id)
      .then((p) => new DocumentState(p || page({ id, title: tab.title, project: tab.params.projectId })))
      .catch((e) => {
        opened.delete(id)
        throw e
      })
    opened.set(id, current)
  }
  return current
}
export class DocumentState {
  readonly state: StoreApi<{ doc: Page; error: string; dirty: boolean }>
  private queue = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private users = 0
  constructor(initial: Page) {
    this.state = createStore<{ doc: Page; error: string; dirty: boolean }>(() => ({ doc: initial, error: '', dirty: false }))
  }
  get doc() {
    return this.state.getState().doc
  }
  attach() {
    this.users++
    const flush = () => void this.save()
    window.addEventListener('beforeunload', flush)
    return () => {
      this.users--
      window.removeEventListener('beforeunload', flush)
      void this.save().finally(() => {
        if (!this.users && !this.state.getState().dirty) opened.delete(this.doc.id)
      })
    }
  }
  // Only release a conflicted draft after its replacement is safely persisted.
  releaseCopy() {
    clearTimeout(this.timer)
    this.state.setState({ dirty: false, error: '' })
    opened.delete(this.doc.id)
  }
  patch(change: Partial<Page>) {
    this.state.setState({ doc: { ...this.doc, ...change }, dirty: true })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), 420)
  }
  save(manual = false) {
    clearTimeout(this.timer)
    this.queue = this.queue.then(async () => {
      if (!manual && (!this.state.getState().dirty || this.state.getState().error.includes('Revision conflict'))) return
      const sent = this.doc
      try {
        const revision = await api.diagram.save(sent, manual)
        this.state.setState({ doc: { ...this.doc, ...revision }, dirty: sent !== this.doc, error: '' })
      } catch (e) {
        this.state.setState({ error: errMsg(e), dirty: true })
        useApp.getState().toast('error', errMsg(e))
      }
    })
    return this.queue
  }
}
