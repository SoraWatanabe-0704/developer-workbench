import type { AppContext } from '../appContext'
import { DiagramStore } from '../services/diagrams'
import { registerResources } from './resources'
import { StudioRuntime } from '../services/studio/runtime'
import type { Register, ApprovalFor } from './registration'

export function registerWorkspace(ctx: AppContext, h: Register, approvalFor: ApprovalFor): void {
  const diagrams = new DiagramStore(ctx.db)
  h('diagram:list', () => diagrams.list())
  h('diagram:read', (_e, id: string, revision?: number) => diagrams.get(id, revision))
  h('diagram:history', (_e, id: string) => diagrams.history(id))
  h('diagram:save', (_e, page: import('../../shared/diagram').Page, checkpoint?: boolean) => {
    const result = diagrams.save(page, checkpoint)
    ctx.broadcast('diagram:changed', page.id)
    return result
  })
  h('diagram:remove', (_e, id: string, revision: number) => {
    diagrams.remove(id, revision)
    ctx.broadcast('diagram:changed', id)
    return true
  })
  const studio = new StudioRuntime(ctx)
  registerResources(ctx, h, studio)
  h('studio:run', (event, action: import('../../shared/studio').Action) => studio.run(action, approvalFor(event)))
}
