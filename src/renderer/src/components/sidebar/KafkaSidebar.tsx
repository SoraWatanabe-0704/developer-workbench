import {useScope} from '../../studio/state'
import { useState } from 'react'
import { Pencil, Plus, Workflow } from 'lucide-react'
import type { Connection } from '@shared/types'
import { useApp } from '../../store/appStore'
import { connectionSubtitle, cn } from '../../lib/utils'
import { uiText } from '../../lib/i18n'
import { Button, IconButton } from '../ui'
import { ConnectionModal } from '../ConnectionModal'

const kinds = ['kafka'] as const

export function KafkaSidebar() {
  const connections = useScope().connections.filter(c => c.kind === 'kafka')
  const active = useApp(s => s.tabs.find(t => t.id === s.activeTabId)?.params.connectionId)
  const openTab = useApp(s => s.openTab)
  const envs = useApp(s => s.environments)
  const [modal, setModal] = useState<{ id?: string } | null>(null)
  const open = (conn: Connection) => openTab({
    type: 'kafka', title: conn.name, params: { connectionId: conn.id }, dedupeKey: 'kafka:' + conn.id
  })
  return <div className="h-full overflow-y-auto p-2">
    <div className="mb-2 flex h-8 items-center justify-between px-1.5 text-xs font-semibold">
      {uiText('K.title')}
      <IconButton title={uiText('K.new')} onClick={() => setModal({})}><Plus size={15} /></IconButton>
    </div>
    {!connections.length && <Button className="w-full" variant="outline" onClick={() => setModal({})}>{uiText('K.new')}</Button>}
    {connections.map(c => {
      const env = envs.find(e => e.id === c.environmentId)
      return <div key={c.id} className={cn('mb-1 flex items-center gap-1 rounded-md pr-1 hover:bg-muted', c.id === active && 'bg-primary/10 text-primary')}>
        <button data-kafka-connection={c.id} onClick={() => open(c)} className="flex min-w-0 flex-1 items-center gap-2 p-2 text-left">
          <Workflow size={16} className="shrink-0" />
          <span className="min-w-0"><span className="block truncate text-[13px] font-medium">{c.name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {env && <span style={{ color: env.color }}>{env.name} · </span>}{connectionSubtitle(c)}
            </span>
          </span>
        </button>
        <IconButton title={uiText('Common.Edit')} size="sm" onClick={() => setModal({ id: c.id })}><Pencil size={12} /></IconButton>
      </div>
    })}
    <ConnectionModal open={!!modal} initialKind="kafka" kinds={kinds} editId={modal?.id} onClose={() => setModal(null)} onSaved={open} />
  </div>
}
