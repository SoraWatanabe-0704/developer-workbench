import { uiText } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { Check, Globe2, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { ENVIRONMENT_TYPE_META, type Environment, type EnvironmentType } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, cn, errMsg, fmtTime } from '../lib/utils'
import { Badge, Button, Empty, Field, IconButton, Input, Modal, Select, Toggle } from '../components/ui'

const TYPES = Object.keys(ENVIRONMENT_TYPE_META) as EnvironmentType[]
const COLORS = ['#22c55e', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#0ea5e9', '#ec4899', '#14b8a6', '#64748b']

interface EnvForm {
  id?: string
  name: string
  type: EnvironmentType
  color: string
  isProduction: boolean
}

export function Environments(): React.JSX.Element {
  const environments = useApp((s) => s.environments)
  const connections = useApp((s) => s.connections)
  const settings = useApp((s) => s.settings)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const refreshEnvironments = useApp((s) => s.refreshEnvironments)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const updateSettings = useApp((s) => s.updateSettings)

  const [modal, setModal] = useState<EnvForm | null>(null)
  const [saving, setSaving] = useState(false)

  const countMap = useMemo(() => {
    const m: Record<string, number> = {}
    for (const c of connections) if (c.environmentId) m[c.environmentId] = (m[c.environmentId] ?? 0) + 1
    return m
  }, [connections])

  const openCreate = (): void => setModal({ name: '', type: 'development', color: ENVIRONMENT_TYPE_META.development.color, isProduction: false })
  const openEdit = (e: Environment): void => setModal({ id: e.id, name: e.name, type: e.type, color: e.color, isProduction: e.isProduction })

  const save = async (): Promise<void> => {
    if (!modal) return
    if (!modal.name.trim()) return toast('warning', uiText('Common.EnterEnvironmentName'))
    setSaving(true)
    try {
      if (modal.id) await api.environments.update(modal.id, { name: modal.name.trim(), type: modal.type, color: modal.color, isProduction: modal.isProduction })
      else await api.environments.create({ name: modal.name.trim(), type: modal.type, color: modal.color, isProduction: modal.isProduction })
      await refreshEnvironments()
      await refreshConnections()
      toast('success', modal.id ? uiText('Environments.EnvironmentUpdated') : uiText('Common.EnvironmentCreated'))
      setModal(null)
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (e: Environment): Promise<void> => {
    const cnt = countMap[e.id] ?? 0
    const ok = await confirm({
      title: uiText('Common.DeleteEnvironment'),
      message: uiText('Environments.Delete', e.name),
      details: cnt > 0 ? [uiText('Environments.ConnectionsWillBeLeftWithoutAn', cnt), e.isProduction ? uiText('Environments.ThisRemovesProductionWarningsForLinked') : ''].filter(Boolean) : undefined,
      tone: 'danger',
      confirmLabel: uiText('Common.DeleteEnvironment'),
      requireCheck: e.isProduction ? uiText('Environments.IConfirmDeletionOfThisProduction') : undefined
    })
    if (!ok) return
    try {
      await api.environments.remove(e.id)
      if (settings.activeEnvironmentId === e.id) await updateSettings({ activeEnvironmentId: null })
      await refreshEnvironments()
      await refreshConnections()
      toast('success', uiText('Environments.EnvironmentDeleted'))
    } catch (err) {
      toast('error', errMsg(err))
    }
  }

  const setActive = async (e: Environment): Promise<void> => {
    await updateSettings({ activeEnvironmentId: settings.activeEnvironmentId === e.id ? null : e.id })
    toast('success', settings.activeEnvironmentId === e.id ? uiText('Environments.EnvironmentCleared') : uiText('Environments.Active', e.name))
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-4 py-1.5">
        <Globe2 size={16} className="shrink-0 text-primary" />
        <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold">{uiText('MiscSidebar.Environments')}</span>
        <Badge color="gray" className="shrink-0 whitespace-nowrap">{environments.length}  {uiText('Environments.Environments')}</Badge>
        <span className="ml-2 min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground" title={uiText('Environments.GroupConnectionsAndIdentifyProductionSystems')}>{uiText('Environments.GroupConnectionsAndIdentifyProductionSystems')}</span>
        <div className="shrink-0">
          <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={openCreate}>
            {uiText('Common.NewEnvironment')}</Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {environments.length === 0 ? (
          <Empty icon={<Globe2 size={28} />} title={uiText('Environments.NoEnvironments')} desc={uiText('Environments.CreateEnvironmentsForDevelopmentTestingStaging')} action={<Button variant="primary" size="md" icon={<Plus size={14} />} onClick={openCreate}>{uiText('Common.NewEnvironment')}</Button>} />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {environments.map((e) => {
              const active = settings.activeEnvironmentId === e.id
              return (
                <div key={e.id} className={cn('rounded-xl border bg-card p-4 transition-shadow hover:shadow-sm', active ? 'border-primary ring-1 ring-primary/30' : 'border-border')}>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 inline-block h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: e.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold">{e.name}</span>
                        {e.isProduction && (
                          <Badge color="red">
                            <ShieldAlert size={10} className="mr-0.5 inline" />  {uiText('MiscSidebar.Production')}</Badge>
                        )}
                        {active && <Badge color="blue">{uiText('Environments.ActiveEnvironment')}</Badge>}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {ENVIRONMENT_TYPE_META[e.type].label} · {countMap[e.id] ?? 0}  {uiText('Environments.ConnectionsCreated')} {fmtTime(e.createdAt).slice(0, 10)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton size="sm" title={active ? uiText('Environments.Deactivate') : uiText('Environments.Activate')} onClick={() => void setActive(e)}>
                        <Check size={13} className={active ? 'text-primary' : 'text-muted-foreground'} />
                      </IconButton>
                      <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => openEdit(e)}>
                        <Pencil size={13} />
                      </IconButton>
                      <IconButton size="sm" title={uiText('Common.Delete')} onClick={() => void remove(e)}>
                        <Trash2 size={13} className="text-destructive" />
                      </IconButton>
                    </div>
                  </div>
                  {e.isProduction && (
                    <div className="mt-3 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
                      {uiText('Environments.ProductionOperationsMayRequireAdditionalConfirmation')}</div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.id ? uiText('Environments.EditEnvironment') : uiText('Common.NewEnvironment')}
        width={460}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setModal(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void save()}>{modal?.id ? uiText('Common.Save') : uiText('Common.Create')}</Button>
          </>
        }
      >
        {modal && (
          <div className="space-y-3">
            <Field label={uiText('Common.EnvironmentName')} required>
              <Input autoFocus value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} placeholder={uiText('Environments.EGProductionUatLocal')} onKeyDown={(e) => e.key === 'Enter' && void save()} />
            </Field>
            <Field label={uiText('Environments.EnvironmentType')}>
              <Select
                value={modal.type}
                onChange={(e) => {
                  const t = e.target.value as EnvironmentType
                  const meta = ENVIRONMENT_TYPE_META[t]
                  setModal({ ...modal, type: t, color: meta.color, isProduction: meta.production })
                }}
              >
                {TYPES.map((t) => (
                  <option key={t} value={t}>{ENVIRONMENT_TYPE_META[t].label}</option>
                ))}
              </Select>
            </Field>
            <Field label={uiText('Environments.Color')}>
              <div className="flex flex-wrap gap-1.5">
                {COLORS.map((c) => (
                  <button key={c} onClick={() => setModal({ ...modal, color: c })} className={cn('h-6 w-6 rounded-full border-2', modal.color === c ? 'border-foreground' : 'border-transparent')} style={{ background: c }} title={c} />
                ))}
              </div>
            </Field>
            <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
              <div>
                <div className="text-[12.5px] font-medium">{uiText('Environments.MarkAsProduction')}</div>
                <div className="text-[11px] text-muted-foreground">{uiText('Environments.ProductionWritesAndHighRiskCommands')}</div>
              </div>
              <Toggle checked={modal.isProduction} onChange={(v) => setModal({ ...modal, isProduction: v })} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}