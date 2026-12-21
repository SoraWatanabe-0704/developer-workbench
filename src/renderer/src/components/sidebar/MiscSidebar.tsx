import { useState } from 'react'
import {
  Bot,
  Database,
  Download,
  FileText,
  Keyboard,
  Layers,
  Pencil,
  Plus,
  ScrollText,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  Activity
} from 'lucide-react'
import type { Connection, EnvironmentType } from '@shared/types'
import { CONNECTION_KIND_META, ENVIRONMENT_TYPE_META } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg, fmtTime, KIND_COLORS, KIND_SHORT, connectionSubtitle } from '../../lib/utils'
import { Badge, Button, Empty, IconButton, Modal, Field, Input, Select, Spinner, cn } from '../ui'
import { ConnectionModal } from '../ConnectionModal'
import { SidebarHeader } from './DbSidebar'

// ------------------------------ 连接管理（全部类型） ------------------------------

export function ConnectionsSidebar(): React.JSX.Element {
  const connections = useApp((s) => s.connections)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const toast = useApp((s) => s.toast)
  const confirm = useApp((s) => s.confirm)
  const [modal, setModal] = useState<{ open: boolean; editId?: string | null; kind?: Connection['kind'] }>({ open: false })
  const [busy, setBusy] = useState(false)

  const doExport = async (includeSecrets: boolean): Promise<void> => {
    setBusy(true)
    try {
      const res = await api.backup.exportToFile('connections', includeSecrets)
      if (res) toast('success', `已导出 ${res.size} 字节到 ${res.path}${includeSecrets ? '（含凭据，请妥善保管）' : '（不含凭据）'}`)
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const doImport = async (): Promise<void> => {
    setBusy(true)
    try {
      const path = await api.dialog.pickFile({ title: '选择连接导出文件', filters: [{ name: 'JSON', extensions: ['json'] }] })
      if (!path) return
      const text = await api.file.readText(path)
      const count = await api.connections.importJSON(text)
      await refreshConnections()
      toast('success', `已导入 ${count} 个连接`)
    } catch (e) {
      toast('error', '导入失败：' + errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (c: Connection): Promise<void> => {
    const ok = await confirm({ title: '删除连接', message: `确定删除连接「${c.name}」吗？`, tone: 'danger', confirmLabel: '删除' })
    if (!ok) return
    try {
      await api.connections.remove(c.id)
      await refreshConnections()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const sorted = [...connections].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))

  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="连接管理">
        <IconButton size="sm" title="导入连接" disabled={busy} onClick={() => void doImport()}>
          <Upload size={13} />
        </IconButton>
        <IconButton size="sm" title="导出连接（不含凭据）" disabled={busy} onClick={() => void doExport(false)}>
          <Download size={13} />
        </IconButton>
        <IconButton
          size="sm"
          title="导出连接（含凭据）"
          disabled={busy}
          onClick={async () => {
            const ok = await confirm({ title: '导出连接（含凭据）', message: '导出文件将包含已保存的密码 / 私钥等敏感信息，等同于明文凭据，请妥善保管。', tone: 'danger', confirmLabel: '包含凭据导出', requireCheck: '我确认只在可信环境中保存该文件' })
            if (ok) await doExport(true)
          }}
        >
          <Shield size={13} />
        </IconButton>
        <IconButton size="sm" title="新建连接" onClick={() => setModal({ open: true, editId: null })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {sorted.length === 0 ? (
          <Empty icon={<SlidersHorizontal size={28} />} title="还没有任何连接" desc="支持数据库、SSH、Redis、Elasticsearch 四类连接。" action={<Button size="xs" variant="primary" onClick={() => setModal({ open: true, editId: null })}>新建连接</Button>} />
        ) : (
          sorted.map((c) => (
            <div key={c.id} className="group flex h-[36px] cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-muted/70" onClick={() => setModal({ open: true, editId: c.id })}>
              <span className="inline-flex h-[18px] min-w-[26px] shrink-0 items-center justify-center rounded px-1 text-[9.5px] font-bold leading-none text-white" style={{ background: KIND_COLORS[c.kind] }}>
                {KIND_SHORT[c.kind]}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium leading-tight">{c.name}</div>
                <div className="truncate text-[10.5px] leading-tight text-muted-foreground">{connectionSubtitle(c)}</div>
              </div>
              <span className="hidden items-center group-hover:flex">
                <IconButton size="sm" title="编辑" onClick={(e) => { e.stopPropagation(); setModal({ open: true, editId: c.id }) }}>
                  <Pencil size={12} />
                </IconButton>
                <IconButton size="sm" title="删除" onClick={(e) => { e.stopPropagation(); void remove(c) }}>
                  <Trash2 size={12} />
                </IconButton>
              </span>
            </div>
          ))
        )}
      </div>
      <ConnectionModal open={modal.open} editId={modal.editId} initialKind={modal.kind ?? 'mysql'} onClose={() => setModal({ open: false })} />
    </div>
  )
}

// ------------------------------ 环境管理 ------------------------------

export function EnvironmentsSidebar(): React.JSX.Element {
  const environments = useApp((s) => s.environments)
  const refreshEnvironments = useApp((s) => s.refreshEnvironments)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const toast = useApp((s) => s.toast)
  const [creating, setCreating] = useState<{ name: string; type: EnvironmentType } | null>(null)

  const create = async (): Promise<void> => {
    if (!creating?.name.trim()) return
    try {
      await api.environments.create({ name: creating.name.trim(), type: creating.type })
      await refreshEnvironments()
      setCreating(null)
      toast('success', '环境已创建')
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="环境管理">
        <IconButton size="sm" title="新建环境" onClick={() => setCreating({ name: '', type: 'custom' })}>
          <Plus size={15} />
        </IconButton>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {environments.map((env) => (
          <div key={env.id} className="group flex h-[32px] cursor-pointer items-center gap-2 rounded-md px-2 text-[12.5px] hover:bg-muted/70" onClick={() => setActiveModule('environments')}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: env.color }} />
            <span className="min-w-0 flex-1 truncate font-medium">{env.name}</span>
            {env.isProduction && (
              <Badge color="red" className="gap-0.5">
                <Shield size={9} /> 生产
              </Badge>
            )}
            <span className="text-[10.5px] text-muted-foreground">{ENVIRONMENT_TYPE_META[env.type]?.label ?? env.type}</span>
          </div>
        ))}
        <div className="px-2 pt-3 text-[11px] leading-relaxed text-muted-foreground">
          环境用于给连接分组并标记「生产环境」。标记为生产后：AI 生成或改写的 SQL / 危险命令一律需要人工确认；危险操作需二次确认。
        </div>
      </div>
      <Modal
        open={!!creating}
        onClose={() => setCreating(null)}
        title="新建环境"
        width={400}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setCreating(null)}>取消</Button>
            <Button variant="primary" size="md" onClick={() => void create()}>创建</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="环境名称" required>
            <Input autoFocus value={creating?.name ?? ''} onChange={(e) => setCreating((c) => (c ? { ...c, name: e.target.value } : c))} placeholder="例如：预发环境" onKeyDown={(e) => e.key === 'Enter' && void create()} />
          </Field>
          <Field label="类型" hint="Production 类型默认标记为生产环境">
            <Select value={creating?.type ?? 'custom'} onChange={(e) => setCreating((c) => (c ? { ...c, type: e.target.value as EnvironmentType } : c))}>
              {(Object.keys(ENVIRONMENT_TYPE_META) as EnvironmentType[]).map((t) => (
                <option key={t} value={t}>
                  {ENVIRONMENT_TYPE_META[t].label}
                  {ENVIRONMENT_TYPE_META[t].production ? '（生产）' : ''}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>
    </div>
  )
}

// ------------------------------ 操作日志 ------------------------------

const LOG_MODULES = ['database', 'ssh', 'sftp', 'redis', 'elasticsearch', 'api', 'ai', 'connections', 'settings']

export function LogsSidebar(): React.JSX.Element {
  const setActiveModule = useApp((s) => s.setActiveModule)
  const setLogsPath = useApp((s) => s.setLogsPath)
  const logsPath = useApp((s) => s.logsPath)
  const open = (mod?: string): void => {
    // 操作日志是整页（不占 Tab）：点击类型只切换页内筛选
    setActiveModule('logs')
    setLogsPath(mod ?? '')
  }
  const itemCls = (active: boolean): string =>
    cn('flex w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-muted/70', active && 'bg-accent font-medium text-accent-foreground')
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="操作日志" />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <button className={itemCls(!logsPath) + ' h-[30px]'} onClick={() => open()}>
          <ScrollText size={14} className="text-primary" /> 全部日志
        </button>
        <div className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">按模块筛选</div>
        {LOG_MODULES.map((m) => (
          <button key={m} className={itemCls(logsPath === m) + ' h-[28px]'} onClick={() => open(m)}>
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" /> {m}
          </button>
        ))}
        <div className="px-2 pt-3 text-[11px] leading-relaxed text-muted-foreground">日志自动脱敏（密码、Token、私钥等不会以明文写入）；支持按模块、结果、时间范围和关键字过滤，并可导出 JSON / CSV。</div>
      </div>
    </div>
  )
}

// ------------------------------ 设置导航 ------------------------------

const SETTINGS_SECTIONS: { key: string; label: string; icon: React.ReactNode }[] = [
  { key: 'general', label: '通用与外观', icon: <SettingsIcon size={14} /> },
  { key: 'ai', label: 'AI 模型', icon: <Bot size={14} /> },
  { key: 'sql', label: 'SQL 执行与安全', icon: <Database size={14} /> },
  { key: 'shortcuts', label: '快捷键', icon: <Keyboard size={14} /> },
  { key: 'backup', label: '数据与备份', icon: <Download size={14} /> },
  { key: 'about', label: '关于', icon: <FileText size={14} /> }
]

export function SettingsSidebar(): React.JSX.Element {
  const setActiveModule = useApp((s) => s.setActiveModule)
  const setSettingsPath = useApp((s) => s.setSettingsPath)
  const settingsPath = useApp((s) => s.settingsPath)
  return (
    <div className="flex h-full flex-col">
      <SidebarHeader title="设置" />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {SETTINGS_SECTIONS.map((s) => (
          <button
            key={s.key}
            className={cn('flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-muted/70', settingsPath === s.key && 'bg-accent font-medium text-accent-foreground')}
            onClick={() => {
              setActiveModule('settings')
              setSettingsPath(s.key)
            }}
          >
            {s.icon}
            {s.label}
          </button>
        ))}
      </div>
    </div>
  )
}
