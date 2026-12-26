import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Bot, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { type McpServerConfig } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, errMsg } from '../../lib/utils'
import { Badge, Button, IconButton, Input, Modal, Select, Toggle } from '../../components/ui'
import { Card } from './shared'

// ------------------------------ MCP Client / Server ------------------------------

interface McpFormState {
  id?: string
  name: string
  transport: 'stdio' | 'http'
  command: string
  argsText: string
  envText: string
  url: string
  headersText: string
  enabled: boolean
}

export function McpCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const confirm = useApp((s) => s.confirm)
  const toast = useApp((s) => s.toast)
  const [servers, setServers] = useState<McpServerConfig[]>([])
  const [status, setStatus] = useState<{ running: boolean; port: number; url: string; token: string; error?: string } | null>(null)
  const [form, setForm] = useState<McpFormState | null>(null)
  const [portDraft, setPortDraft] = useState(String(settings.mcpServerPort || 3927))
  const [testing, setTesting] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)

  const refresh = async (): Promise<void> => {
    try {
      const [list, st] = await Promise.all([api.ai.listMcpServers(), api.ai.mcpServerStatus()])
      setServers(list)
      setStatus(st)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void refresh()
    setPortDraft(String(settings.mcpServerPort || 3927))
  }, [settings.mcpServerPort, settings.mcpServerEnabled])

  const openEdit = (srv: McpServerConfig): void => {
    setForm({
      id: srv.id,
      name: srv.name,
      transport: srv.transport,
      command: srv.command ?? '',
      argsText: (srv.args ?? []).join('\n'),
      envText: Object.keys(srv.env ?? {}).length ? JSON.stringify(srv.env, null, 2) : '',
      url: srv.url ?? '',
      headersText: Object.keys(srv.headers ?? {}).length ? JSON.stringify(srv.headers, null, 2) : '',
      enabled: srv.enabled
    })
  }

  const saveForm = async (): Promise<void> => {
    if (!form) return
    if (!form.name.trim()) return toast('warning', uiText('Settings.EnterServerName'))
    let env: Record<string, string> = {}
    let headers: Record<string, string> = {}
    try {
      if (form.envText.trim()) env = JSON.parse(form.envText) as Record<string, string>
    } catch (e) {
      return toast('error', uiText('Settings.InvalidEnvironmentVariablesJson') + (e as Error).message)
    }
    try {
      if (form.headersText.trim()) headers = JSON.parse(form.headersText) as Record<string, string>
    } catch (e) {
      return toast('error', uiText('Settings.InvalidHeadersJson') + (e as Error).message)
    }
    setSaving(true)
    try {
      await api.ai.saveMcpServer({
        id: form.id,
        name: form.name.trim(),
        transport: form.transport,
        command: form.transport === 'stdio' ? form.command.trim() : undefined,
        args: form.transport === 'stdio' ? form.argsText.split(/\r?\n/).map((a) => a.trim()).filter(Boolean) : undefined,
        env: form.transport === 'stdio' && Object.keys(env).length ? env : undefined,
        url: form.transport === 'http' ? form.url.trim() : undefined,
        headers: form.transport === 'http' && Object.keys(headers).length ? headers : undefined,
        enabled: form.enabled
      })
      toast('success', form.id ? uiText('Settings.McpServerUpdated') : uiText('Settings.McpServerAdded'))
      setForm(null)
      void refresh()
    } catch (e) {
      toast('error', errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  const testServer = async (srv: McpServerConfig): Promise<void> => {
    setTesting((t) => ({ ...t, [srv.id]: true }))
    try {
      const res = await api.ai.testMcpServer(srv.id)
      if (res.ok) toast('success', `「${srv.name}」${res.message}`)
      else toast('error', uiText('Connections.Failed', srv.name, res.message))
    } finally {
      setTesting((t) => ({ ...t, [srv.id]: false }))
    }
  }

  const serverConfigSnippet = (): string => {
    const url = status?.url || `http://127.0.0.1:${settings.mcpServerPort || 3927}/mcp`
    return JSON.stringify(
      {
        mcpServers: {
          'developer-workbench': {
            type: 'http',
            url,
            headers: status?.token ? { Authorization: `Bearer ${status.token}` } : {}
          }
        }
      },
      null,
      2
    )
  }

  return (
    <Card>
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Bot size={15} className="text-primary" />  {uiText('Settings.McpIntegration')}</div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted-foreground">
        {uiText('Settings.UseModelContextProtocolToConnect')} <b>Client</b>  {uiText('Settings.ConnectExternalServersToAgentMode')} <b>Server</b>  {uiText('Settings.ProvideReadOnlyQueriesToClients')}</p>

      {/* 内置 MCP Server */}
      <div className="mb-4 rounded-lg border border-border bg-panel p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold">
            {uiText('Settings.BuiltInMcpServer')} <Badge color={status?.running ? 'green' : 'gray'}>{status?.running ? uiText('Settings.ListeningOn', status.port) : uiText('Settings.Stopped')}</Badge>
            {status?.error && <span className="text-[11px] text-destructive">{status.error}</span>}
          </div>
          <Toggle checked={settings.mcpServerEnabled} onChange={(v) => void updateSettings({ mcpServerEnabled: v })} />
        </div>
        {settings.mcpServerEnabled && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">{uiText('Settings.ListeningPort')}</span>
              <Input className="h-7 w-[90px] text-[12px]" value={portDraft} onChange={(e) => setPortDraft(e.target.value)} />
              <Button
                variant="outline"
                size="xs"
                icon={<Save size={11} />}
                onClick={async () => {
                  const n = Number(portDraft)
                  if (!Number.isInteger(n) || n < 1024 || n > 65535) return toast('warning', uiText('Settings.ChooseAPortFromTo'))
                  await updateSettings({ mcpServerPort: n })
                  setTimeout(() => void refresh(), 400)
                  toast('success', uiText('Settings.McpServerPortUpdated'))
                }}
              >
                {uiText('Settings.SavePort')}</Button>
              <span className="text-muted-foreground">{uiText('Settings.AccessTokenBearer')}</span>
              <code className="max-w-[220px] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{status?.token || uiText('Settings.Generating')}</code>
              <Button variant="ghost" size="xs" onClick={() => { if (status?.token) { void navigator.clipboard.writeText(status.token); toast('success', uiText('Settings.TokenCopied')) } }}>{uiText('Settings.CopyToken')}</Button>
              <Button variant="ghost" size="xs" onClick={() => { void updateSettings({ mcpServerToken: '' }).then(() => setTimeout(() => void refresh(), 400)); toast('info', uiText('Settings.GenerateANewToken')) }}>{uiText('Settings.ResetToken')}</Button>
            </div>
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              {uiText('Settings.ReadOnlyToolsForDatabaseMetadata')}</div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => { void navigator.clipboard.writeText(serverConfigSnippet()); toast('success', uiText('Settings.McpConfigurationCopied')) }}>{uiText('Settings.CopyMcpConfiguration')}</Button>
              <span className="font-mono text-[10.5px] text-muted-foreground">{status?.url || `http://127.0.0.1:${settings.mcpServerPort}/mcp`}</span>
            </div>
            <pre className="selectable max-h-[130px] overflow-auto rounded-md border border-border bg-card p-2 font-mono text-[10.5px] leading-relaxed">{serverConfigSnippet()}</pre>
          </div>
        )}
      </div>

      {/* 外部 MCP Servers */}
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[12.5px] font-semibold">{uiText('Settings.ExternalMcpServers')}{servers.length}）</div>
        <Button
          variant="outline"
          size="xs"
          icon={<Plus size={12} />}
          onClick={() => setForm({ name: '', transport: 'stdio', command: '', argsText: '', envText: '', url: '', headersText: '', enabled: true })}
        >
          {uiText('Settings.AddMcpServer')}</Button>
      </div>
      {servers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">{uiText('Settings.AddAnExternalServerToMake')}</div>
      ) : (
        <div className="space-y-1.5">
          {servers.map((srv) => (
            <div key={srv.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-[12px]">
              <Badge color={srv.transport === 'http' ? 'purple' : 'blue'}>{srv.transport}</Badge>
              <span className="min-w-0 shrink-0 max-w-[160px] truncate font-medium">{srv.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{srv.transport === 'http' ? srv.url : [srv.command, ...(srv.args ?? [])].join(' ')}</span>
              <Badge color={srv.enabled ? 'green' : 'gray'}>{srv.enabled ? uiText('Common.Enabled') : uiText('Settings.Disabled')}</Badge>
              <Button variant="ghost" size="xs" loading={!!testing[srv.id]} onClick={() => void testServer(srv)}>{uiText('Common.Test')}</Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={async () => {
                  try {
                    await api.ai.saveMcpServer({ id: srv.id, name: srv.name, transport: srv.transport, command: srv.command, args: srv.args, env: srv.env, url: srv.url, headers: srv.headers, enabled: !srv.enabled })
                    void refresh()
                  } catch (e) {
                    toast('error', errMsg(e))
                  }
                }}
              >
                {srv.enabled ? uiText('Settings.Disable') : uiText('Settings.Enable')}
              </Button>
              <IconButton size="sm" title={uiText('Common.Edit')} onClick={() => openEdit(srv)}><Pencil size={12} /></IconButton>
              <IconButton
                size="sm"
                title={uiText('Common.Delete')}
                onClick={async () => {
                  const ok = await confirm({ title: uiText('Settings.DeleteMcpServer'), message: uiText('Settings.RemoveMcpConfiguration', srv.name), tone: 'danger', confirmLabel: uiText('Common.Delete') })
                  if (!ok) return
                  await api.ai.deleteMcpServer(srv.id).catch(() => undefined)
                  void refresh()
                }}
              >
                <Trash2 size={12} className="text-destructive" />
              </IconButton>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? uiText('Settings.EditMcpServer') : uiText('Settings.AddMcpServer')}
        width={600}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setForm(null)}>{uiText('Common.Cancel')}</Button>
            <Button variant="primary" size="md" loading={saving} onClick={() => void saveForm()}>{uiText('Common.Save')}</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-[12px] font-medium">{uiText('Common.Name')}</div>
                <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={uiText('Settings.EGFilesystemOrGithub')} />
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium">{uiText('Settings.Transport')}</div>
                <Select value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value as 'stdio' | 'http' })}>
                  <option value="stdio">{uiText('Settings.StdioLocalCommand')}</option>
                  <option value="http">Streamable HTTP</option>
                </Select>
              </div>
            </div>
            {form.transport === 'stdio' ? (
              <>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.Command')}</div>
                  <Input mono value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder={uiText('Settings.EGNpx')} />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.ArgumentsOnePerLine')}</div>
                  <textarea className="field h-[84px] resize-none py-2 font-mono text-[11.5px]" value={form.argsText} onChange={(e) => setForm({ ...form, argsText: e.target.value })} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/tmp'} />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.EnvironmentVariablesJsonOptional')}</div>
                  <textarea className="field h-[64px] resize-none py-2 font-mono text-[11.5px]" value={form.envText} onChange={(e) => setForm({ ...form, envText: e.target.value })} placeholder={'{ "GITHUB_TOKEN": "..." }'} />
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="mb-1 text-[12px] font-medium">URL</div>
                  <Input mono value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="http://127.0.0.1:3000/mcp" />
                </div>
                <div>
                  <div className="mb-1 text-[12px] font-medium">{uiText('Settings.HeadersOptionalJson')}</div>
                  <textarea className="field h-[64px] resize-none py-2 font-mono text-[11.5px]" value={form.headersText} onChange={(e) => setForm({ ...form, headersText: e.target.value })} placeholder={'{ "Authorization": "Bearer ..." }'} />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <input type="checkbox" className="accent-[var(--primary)]" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              {uiText('Settings.EnableToolsInAgentMode')}</label>
          </div>
        )}
      </Modal>
    </Card>
  )
}
