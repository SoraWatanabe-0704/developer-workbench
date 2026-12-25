import { useApp } from '../store/appStore'
import { tr } from '../lib/dbText'
import { uid } from '../lib/utils'
export function openDiagram(id = uid('diagram_'), title = tr('未命名图表', 'Untitled diagram'), project?: string) {
  const app = useApp.getState()
  const found = app.tabs.find((t) => t.type === 'diagram' && t.params.path === id)
  if (found) {
    app.setActiveTab(found.id)
    return found.id
  }
  return app.openTab({ type: 'diagram', title, params: { path: id, projectId: project ?? app.scope.current } })
}
