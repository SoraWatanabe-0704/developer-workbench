import { AiAction, AiResultActions } from '../components/AiAction'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ArrowDownLeft, Database, Monitor, Server, Workflow } from 'lucide-react'
import type { Connection, PortForwardStatus } from '@shared/types'
import { useApp } from '../store/appStore'
import { useAiStore } from '../store/aiStore'
import { useApiTree } from '../store/apiTreeStore'
import { uiText as t } from '../lib/i18n'
import { api, errMsg, fmtBytes } from '../lib/utils'
import { ConnectionModal } from '../components/ConnectionModal'
import { Badge, Button, Modal } from '../components/ui'

export const modeFlag = { local: '-L', remote: '-R', dynamic: '-D' }
const kinds = ['mysql', 'postgres', 'sqlserver', 'oracle', 'redis', 'elasticsearch'] as const
type Kind = typeof kinds[number]

function Topology({ rule, servers }: { rule: PortForwardStatus; servers: Connection[] }) {
  const reverse = rule.mode === 'remote'
  const endpoint = '127.0.0.1:' + (rule.boundPort || rule.localPort || t('Forward.auto'))
  const route = [...rule.jumpIds, rule.connectionId].flatMap(id => {
    const server = servers.find(s => s.id === id)
    if (!server) return []
    const jump = server.config.jumpHost
    const node = { icon: Server, name: server.name, text: server.config.host + ':' + (server.config.port || 22) }
    return jump?.host ? [{ icon: Server, name: 'SSH', text: jump.host + ':' + jump.port }, node] : [node]
  })
  const nodes = reverse
    ? [{ icon: Workflow, name: t('Forward.remoteNode'), text: endpoint }, ...route.reverse(),
        { icon: Monitor, name: t('Forward.localNode'), text: '127.0.0.1:' + rule.remotePort }]
    : [{ icon: Monitor, name: t('Forward.localNode'), text: endpoint }, ...route,
        { icon: Workflow, name: rule.mode === 'dynamic' ? 'SOCKS5' : t('Forward.targetNode'),
          text: rule.mode === 'dynamic' ? t('Forward.proxyTarget') : rule.remoteHost + ':' + rule.remotePort }]
  return <div data-forward-topology className="flex items-center gap-2 overflow-x-auto py-2">
    {nodes.map(({ icon: Icon, name, text }, i) => <div key={i} className="flex min-w-fit flex-1 items-center gap-1.5">
      {i > 0 && <ArrowRight size={15} className="shrink-0 text-muted-foreground" />}
      <div className="flex-1 rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex items-center gap-2 text-xs font-medium"><Icon size={14} className="text-primary" />{name}</div>
        <div className="mt-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">{text}</div>
      </div>
    </div>)}
  </div>
}

export function ForwardDetails({ rule, servers, close }: { rule: PortForwardStatus; servers: Connection[]; close: () => void }) {
  const providerId = useAiStore(s => s.providerId)
  const toast = useApp(s => s.toast)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [preset, setPreset] = useState<{ kind: Kind; port: number; name: string; environmentId: string | null }>()
  const port = rule.boundPort
  const diagnose = async () => {
    setBusy(true)
    try {
      const result = await api.ai.skill({ skill: 'forward-diagnose', messages: [], providerId: providerId || undefined, skillParams: { ruleId: rule.id } })
      if (!result.ok) throw new Error(result.error)
      setAnswer(result.text)
    } catch (e) { toast('error', errMsg(e)) } finally { setBusy(false) }
  }
  const connect = (kind: Kind) => {
    if (!port) return
    const server = servers.find(s => s.id === rule.connectionId)
    setPreset({ kind, port, name: rule.name + ' · ' + kind, environmentId: server?.environmentId ?? null })
  }
  const createRequest = async () => {
    if (!port || busy) return
    setBusy(true)
    try {
      const name = 'SSH · ' + rule.name
      const folder = 'SSH · Port forwarding'
      const collection = (await api.api.listCollections()).find(c => c.name === folder) ?? await api.api.createCollection({ name: folder })
      const item = await api.api.createItem({ collectionId: collection.id, type: 'request', name,
        data: { method: 'GET', url: 'http://127.0.0.1:' + port + '/', auth: { type: 'none' } } })
      useApiTree.getState().bump()
      close()
      useApp.getState().openTab({ type: 'api', title: name, params: { requestId: item.id, collectionId: collection.id }, dedupeKey: 'api:' + item.id })
    } catch (e) { toast('error', errMsg(e)) } finally { setBusy(false) }
  }
  return <>
    <Modal open width={880} title={t('Forward.details') + ' · ' + rule.name} onClose={close}>
      <div className="space-y-4 text-xs">
        <section>
          <div className="flex flex-wrap items-center gap-2"><strong>{t('Forward.topology')}</strong><Badge color="blue">SSH {modeFlag[rule.mode]}</Badge>
            {rule.autoStart && <Badge>{t('Forward.autoStart')}</Badge>}{rule.reconnect && <Badge>{t('Forward.reconnect')}</Badge>}
            {rule.notify && <Badge>{t('Forward.notify')}</Badge>}
          </div>
          <Topology rule={rule} servers={servers} />
          {rule.error && <p className="break-words text-destructive">{rule.error}</p>}
        </section>
        <div className="grid grid-cols-2 gap-3">
          {(['upload', 'download'] as const).map(key => {
            const up = key === 'upload'
            const Icon = up ? ArrowUpRight : ArrowDownLeft
            return <div key={key} className="rounded-lg border border-border p-3">
              <div className="flex items-center gap-1 text-muted-foreground"><Icon size={15} className="text-primary" />{t(up ? 'Forward.upload' : 'Forward.download')}</div>
              <div className="mt-1 flex items-baseline justify-between tabular-nums">
                <strong className="text-lg">{fmtBytes(up ? rule.uploadRate : rule.downloadRate)}/s</strong>
                {t('Forward.total', fmtBytes(up ? rule.uploaded : rule.downloaded))}
              </div>
            </div>
          })}
        </div>
        <section className="space-y-2">
          <strong>{t('Forward.link')}</strong>
          {rule.mode === 'local' && port ? <>
            <p className="text-muted-foreground">{t('Forward.linkHint')}</p>
            <div className="flex flex-wrap gap-2">
              <Button data-link-db icon={<Database size={13} />} onClick={() => connect(({5432:'postgres', 1433:'sqlserver', 1521:'oracle'} as Record<number, Kind>)[rule.remotePort] ?? 'mysql')}>{t('Forward.db')}</Button>
              <Button data-link-redis onClick={() => connect('redis')}>Redis</Button>
              <Button data-link-es onClick={() => connect('elasticsearch')}>Elasticsearch</Button>
              <Button disabled={busy} data-link-api onClick={() => void createRequest()}>{t('Forward.api')}</Button>
            </div>
          </> : <p className="text-muted-foreground">{t('Forward.linkOnly')}</p>}
        </section>
        <section className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between">
            <strong>{t('Forward.diagnose')}</strong>
            {answer && <AiResultActions text={answer} />}
            <AiAction variant="primary" data-forward-ai loading={busy} onClick={() => void diagnose()}>{answer ? t('AI.regenerate') : t('Forward.diagnoseNow')}</AiAction>
          </div>
          <p className="text-muted-foreground">{t('Forward.aiHint')}</p>
          {answer && <div data-forward-answer className="selectable whitespace-pre-wrap break-words rounded-lg bg-muted p-3 leading-relaxed">{answer}</div>}
        </section>
      </div>
    </Modal>
    {preset && <ConnectionModal open kinds={kinds} initialKind={preset.kind} forwardPreset={preset} onClose={() => setPreset(undefined)} />}
  </>
}
