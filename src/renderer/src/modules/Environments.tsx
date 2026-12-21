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
    if (!modal.name.trim()) return toast('warning', '请输入环境名称')
    setSaving(true)
    try {
      if (modal.id) await api.environments.update(modal.id, { name: modal.name.trim(), type: modal.type, color: modal.color, isProduction: modal.isProduction })
      else await api.environments.create({ name: modal.name.trim(), type: modal.type, color: modal.color, isProduction: modal.isProduction })
      await refreshEnvironments()
      await refreshConnections()
      toast('success', modal.id ? '环境已更新' : '环境已创建')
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
      title: '删除环境',
      message: `确定删除环境「${e.name}」吗？`,
      details: cnt > 0 ? [`有 ${cnt} 个连接属于该环境，删除后这些连接将变为「未分配环境」。`, e.isProduction ? '这是一个生产环境，关联连接上的生产保护提示将不再生效。' : ''].filter(Boolean) : undefined,
      tone: 'danger',
      confirmLabel: '删除环境',
      requireCheck: e.isProduction ? '我确认删除该生产环境' : undefined
    })
    if (!ok) return
    try {
      await api.environments.remove(e.id)
      if (settings.activeEnvironmentId === e.id) await updateSettings({ activeEnvironmentId: null })
      await refreshEnvironments()
      await refreshConnections()
      toast('success', '环境已删除')
    } catch (err) {
      toast('error', errMsg(err))
    }
  }

  const setActive = async (e: Environment): Promise<void> => {
    await updateSettings({ activeEnvironmentId: settings.activeEnvironmentId === e.id ? null : e.id })
    toast('success', settings.activeEnvironmentId === e.id ? '已取消当前环境标记' : `当前工作环境：${e.name}`)
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-4 py-1.5">
        <Globe2 size={16} className="shrink-0 text-primary" />
        <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold">环境管理</span>
        <Badge color="gray" className="shrink-0 whitespace-nowrap">{environments.length} 个环境</Badge>
        <span className="ml-2 min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground" title="为连接标注环境（开发 / 测试 / 预发 / 生产），生产环境会触发更强的危险操作保护与标识">为连接标注环境（开发 / 测试 / 预发 / 生产），生产环境会触发更强的危险操作保护与标识</span>
        <div className="shrink-0">
          <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={openCreate}>
            新建环境
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {environments.length === 0 ? (
          <Empty icon={<Globe2 size={28} />} title="还没有环境" desc="创建开发、测试、预发、生产等环境，用于给连接分组并标识生产环境。" action={<Button variant="primary" size="md" icon={<Plus size={14} />} onClick={openCreate}>新建环境</Button>} />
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
                            <ShieldAlert size={10} className="mr-0.5 inline" /> 生产
                          </Badge>
                        )}
                        {active && <Badge color="blue">当前环境</Badge>}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {ENVIRONMENT_TYPE_META[e.type].label} · {countMap[e.id] ?? 0} 个连接 · 创建于 {fmtTime(e.createdAt).slice(0, 10)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton size="sm" title={active ? '取消当前环境' : '设为当前环境'} onClick={() => void setActive(e)}>
                        <Check size={13} className={active ? 'text-primary' : 'text-muted-foreground'} />
                      </IconButton>
                      <IconButton size="sm" title="编辑" onClick={() => openEdit(e)}>
                        <Pencil size={13} />
                      </IconButton>
                      <IconButton size="sm" title="删除" onClick={() => void remove(e)}>
                        <Trash2 size={13} className="text-destructive" />
                      </IconButton>
                    </div>
                  </div>
                  {e.isProduction && (
                    <div className="mt-3 rounded-lg bg-destructive/8 px-2.5 py-1.5 text-[11.5px] text-destructive">
                      生产环境保护：归属该环境的连接在执行写操作、危险 SQL / Redis 命令、AI 工具调用时需要显式确认。
                    </div>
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
        title={modal?.id ? '编辑环境' : '新建环境'}
        width={460}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setModal(null)}>取消</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void save()}>{modal?.id ? '保存' : '创建'}</Button>
          </>
        }
      >
        {modal && (
          <div className="space-y-3">
            <Field label="环境名称" required>
              <Input autoFocus value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} placeholder="如：生产环境 / UAT / 本地开发" onKeyDown={(e) => e.key === 'Enter' && void save()} />
            </Field>
            <Field label="环境类型">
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
            <Field label="标识颜色">
              <div className="flex flex-wrap gap-1.5">
                {COLORS.map((c) => (
                  <button key={c} onClick={() => setModal({ ...modal, color: c })} className={cn('h-6 w-6 rounded-full border-2', modal.color === c ? 'border-foreground' : 'border-transparent')} style={{ background: c }} title={c} />
                ))}
              </div>
            </Field>
            <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
              <div>
                <div className="text-[12.5px] font-medium">标记为生产环境</div>
                <div className="text-[11px] text-muted-foreground">生产环境下的写操作 / 危险命令需要额外确认，并在界面中显著标示</div>
              </div>
              <Toggle checked={modal.isProduction} onChange={(v) => setModal({ ...modal, isProduction: v })} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}