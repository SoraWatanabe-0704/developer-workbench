import { parseBrokers } from '@shared/kafka'
import { uiText } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Eye, EyeOff, FolderOpen, PlugZap, ShieldCheck, XCircle } from 'lucide-react'
import type { Connection, ConnectionConfig, ConnectionKind, ConnectionTestResult } from '@shared/types'
import { CONNECTION_KIND_META } from '@shared/types'
import { useApp } from '../store/appStore'
import { api, errMsg } from '../lib/utils'
import { Badge, Button, Checkbox, Field, Input, Modal, Select, Toggle, cn } from './ui'
import { ExpandableTextarea } from './ExpandableTextarea'

interface Props {
  open: boolean
  initialKind?: ConnectionKind
  forwardPreset?: { port: number; name: string; environmentId: string | null }
  /** 限定可选的连接类型（模块侧栏新建时只保留本类）；不传则展示全部类型 */
  kinds?: readonly ConnectionKind[]
  editId?: string | null
  onClose: () => void
  onSaved?: (conn: Connection) => void
  onDeleted?: (id: string) => void
}

const DB_HOST_KINDS: ConnectionKind[] = ['mysql', 'postgres', 'oracle', 'sqlserver']
const SECRET_FIELDS: Record<string, string> = {
  get password() { return uiText('ConnectionModal.Password3') },
  apiKey: 'API Key',
  get sentinelPassword() { return uiText('ConnectionModal.SentinelPassword') },
  get privateKeyPem() { return uiText('ConnectionModal.PrivateKey2') },
  get passphrase() { return uiText('ConnectionModal.Passphrase') },
  get 'jumpHost.password'() { return uiText('ConnectionModal.JumpHostPassword') },
  get 'jumpHost.passphrase'() { return uiText('ConnectionModal.JumpHostPassphrase') },
  get 'jumpHost.privateKeyPem'() { return uiText('ConnectionModal.JumpHostKey') },
  get 'sshTunnel.password'() { return uiText('ConnectionModal.TunnelPassword') },
  get 'sshTunnel.passphrase'() { return uiText('ConnectionModal.TunnelPassphrase') },
  get 'sshTunnel.privateKeyPem'() { return uiText('ConnectionModal.TunnelKey') }
}

function defaultConfig(kind: ConnectionKind): ConnectionConfig {
  switch (kind) {
    case 'mysql':
      return { host: '127.0.0.1', port: 3306, username: 'root', database: '', timeoutMs: 10000 }
    case 'postgres':
      return { host: '127.0.0.1', port: 5432, username: 'postgres', database: 'postgres', timeoutMs: 10000 }
    case 'oracle':
      return { host: '127.0.0.1', port: 1521, username: 'system', serviceName: 'ORCL', timeoutMs: 15000 }
    case 'sqlserver':
      return { host: '127.0.0.1', port: 1433, username: 'sa', database: '', timeoutMs: 15000 }
    case 'sqlite':
      return { filePath: '' }
    case 'ssh':
      return { host: '', port: 22, username: 'root', authType: 'password', timeoutMs: 15000, keepAliveInterval: 15000 }
    case 'redis':
      return { host: '127.0.0.1', port: 6379, redisMode: 'standalone', db: 0, timeoutMs: 10000 }
    case 'kafka':
      return { kafkaBrokers: '127.0.0.1:9092', ssl: false }
    case 'elasticsearch':
      return { esScheme: 'http', host: '127.0.0.1', port: 9200, esAuthType: 'none', timeoutMs: 15000 }
  }
}

function SecretInput({
  label,
  value,
  onChange,
  saved,
  onClear,
  placeholder,
  textarea
}: {
  label: string
  value: string
  onChange: (v: string) => void
  saved?: boolean
  onClear?: () => void
  placeholder?: string
  textarea?: boolean
}): React.JSX.Element {
  const [show, setShow] = useState(false)
  return (
    <Field
      label={
        <span className="flex items-center gap-2">
          {label}
          {saved && <Badge color="teal">{uiText('ConnectionModal.Encrypted')}</Badge>}
        </span>
      }
    >
      <div className="relative">
        {textarea ? (
          <ExpandableTextarea
            className="field-mono"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder ?? (saved ? uiText('ConnectionModal.LeaveBlankToKeep') : '-----BEGIN OPENSSH PRIVATE KEY-----')}
            expandedHeight={240}
            expandedWidth={560}
          />
        ) : (
          <Input
            type={show ? 'text' : 'password'}
            className="pr-14"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder ?? (saved ? uiText('ConnectionModal.LeaveBlankToKeep') : '')}
            autoComplete="new-password"
          />
        )}
        {!textarea && (
          <button type="button" className="absolute right-7 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setShow((s) => !s)} title={show ? uiText('Common.Hide') : uiText('ConnectionModal.Show')}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        )}
        {saved && onClear && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-destructive hover:underline" onClick={onClear} title={uiText('ConnectionModal.ClearSavedValue')}>
            {uiText('ConnectionModal.Clear')}</button>
        )}
      </div>
    </Field>
  )
}

export function ConnectionModal({ open, initialKind = 'mysql', forwardPreset, kinds, editId, onClose, onSaved, onDeleted }: Props): React.JSX.Element {
  const kindOptions = useMemo<readonly ConnectionKind[]>(() => (kinds && kinds.length > 0 ? kinds : (Object.keys(CONNECTION_KIND_META) as ConnectionKind[])), [kinds])
  const environments = useApp((s) => s.environments)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const toast = useApp((s) => s.toast)

  const [kind, setKind] = useState<ConnectionKind>(initialKind)
  const [name, setName] = useState('')
  const [group, setGroup] = useState('')
  const [environmentId, setEnvironmentId] = useState<string | null>(null)
  const [remark, setRemark] = useState('')
  const [favorite, setFavorite] = useState(false)
  const [cfg, setCfg] = useState<ConnectionConfig>(defaultConfig(initialKind))
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [removeSecrets, setRemoveSecrets] = useState<string[]>([])
  const [secretKeys, setSecretKeys] = useState<string[]>([])
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<ConnectionTestResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setResult(null)
    setError(null)
    setAdvancedOpen(false)
    if (editId) {
      void api.connections
        .get(editId)
        .then((c) => {
          if (!c) return
          setKind(c.kind)
          setName(c.name)
          setGroup(c.group)
          setEnvironmentId(c.environmentId)
          setRemark(c.remark)
          setFavorite(c.favorite)
          setCfg({ ...defaultConfig(c.kind), ...c.config })
          setSecrets({})
          setRemoveSecrets([])
          setSecretKeys(c.secretKeys)
        })
        .catch((e) => setError(errMsg(e)))
    } else {
      const k0 = kindOptions.includes(initialKind) ? initialKind : kindOptions[0]
      setKind(k0)
      setName(forwardPreset?.name ?? '')
      setGroup('')
      setEnvironmentId(forwardPreset?.environmentId ?? null)
      setRemark('')
      setFavorite(false)
      setCfg({ ...defaultConfig(k0), ...(forwardPreset && { host: '127.0.0.1', port: forwardPreset.port }) })
      setSecrets({})
      setRemoveSecrets([])
      setSecretKeys([])
    }
  }, [open, editId, initialKind, kindOptions, forwardPreset])

  const isEdit = !!editId
  const isSavedSecret = (k: string): boolean => secretKeys.includes(k) && !removeSecrets.includes(k)
  const set = (patch: Partial<ConnectionConfig>): void => setCfg((c) => ({ ...c, ...patch }))
  const setSec = (k: string, v: string): void => setSecrets((s) => ({ ...s, [k]: v }))
  const clearSecret = (k: string): void => {
    setSecrets((s) => {
      const n = { ...s }
      delete n[k]
      return n
    })
    setRemoveSecrets((r) => (r.includes(k) ? r : [...r, k]))
  }

  const meta = CONNECTION_KIND_META[kind]
  const isDbHost = DB_HOST_KINDS.includes(kind)
  const supportsTunnel = isDbHost || kind === 'redis' || kind === 'elasticsearch'

  const buildInput = (): { id?: string; kind: ConnectionKind; name: string; group: string; environmentId: string | null; favorite: boolean; remark: string; config: ConnectionConfig; secrets: Record<string, string>; removeSecrets: string[] } => {
    const cleanSecrets: Record<string, string> = {}
    for (const [k, v] of Object.entries(secrets)) if (v !== undefined && v !== null && v !== '') cleanSecrets[k] = v
    return { ...(editId ? { id: editId } : {}), kind, name: name.trim(), group: group.trim(), environmentId, favorite, remark: remark.trim(), config: cfg, secrets: cleanSecrets, removeSecrets }
  }

  const validate = (): string | null => {
    if (!name.trim()) return uiText('ConnectionModal.EnterAConnectionName')
    if (kind === 'sqlite') {
      if (!cfg.filePath?.trim()) return uiText('ConnectionModal.SelectASqliteDatabaseFile')
      return null
    }
    if (kind === 'kafka') {
      try { parseBrokers(cfg.kafkaBrokers) } catch { return uiText('K.bad') }
      if (cfg.kafkaSasl && (!cfg.username?.trim() || (!secrets.password && !isSavedSecret('password')))) return uiText('K.auth')
      return null
    }
    if (!cfg.host?.trim()) return uiText('ConnectionModal.EnterAHost')
    if (kind === 'ssh' && !cfg.username?.trim()) return uiText('ConnectionModal.EnterAnSshUsername')
    return null
  }

  const handleTest = async (): Promise<void> => {
    const v = validate()
    if (v) {
      setError(v)
      return
    }
    setError(null)
    setTesting(true)
    setResult(null)
    try {
      const res = await api.connections.test(buildInput())
      setResult(res)
    } catch (e) {
      setResult({ ok: false, message: errMsg(e) })
    } finally {
      setTesting(false)
    }
  }

  const trustHostKey = async (): Promise<void> => {
    if (!result?.hostKey) return
    try {
      await api.connections.trustHost(`${result.hostKey.host}:${result.hostKey.port}`, result.hostKey.fingerprint)
      toast('success', uiText('ConnectionModal.HostKeyTrustedRetesting'))
      await handleTest()
    } catch (e) {
      toast('error', errMsg(e))
    }
  }

  const handleSave = async (): Promise<void> => {
    const v = validate()
    if (v) {
      setError(v)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const input = buildInput()
      const saved = editId ? await api.connections.update({ ...input, id: editId }) : await api.connections.create(input)
      await refreshConnections()
      toast('success', editId ? uiText('ConnectionModal.ConnectionUpdated') : uiText('ConnectionModal.ConnectionCreated'))
      onSaved?.(saved)
      onClose()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  // ------------------------- 隧道表单片段（DB / Redis / ES） -------------------------
  const tunnel = cfg.sshTunnel

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={640}
      title={
        <span className="flex items-center gap-2">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold text-white" style={{ background: '#2563eb' }}>
            {editId ? '✎' : '+'}
          </span>
          {editId ? uiText('ConnectionModal.EditConnection', meta.label) : uiText('ConnectionModal.NewConnection', meta.label)}
        </span>
      }
      footer={
        <>
          {isEdit && onDeleted && (
            <Button
              variant="ghost"
              size="md"
              className="mr-auto text-destructive hover:bg-destructive/10"
              onClick={async () => {
                const ok = await useApp.getState().confirm({ title: uiText('Common.DeleteConnection'), message: uiText('ConnectionModal.DeleteConnectionAndItsSavedCredentials', name), details: kind === 'ssh' ? [uiText('Forward.cascade')] : undefined, tone: 'danger', confirmLabel: uiText('Common.Delete') })
                if (!ok || !editId) return
                try {
                  await api.connections.remove(editId)
                  await refreshConnections()
                  toast('success', uiText('Common.ConnectionDeleted'))
                  onDeleted(editId)
                  onClose()
                } catch (e) {
                  toast('error', errMsg(e))
                }
              }}
            >
              {uiText('Common.DeleteConnection')}</Button>
          )}
          <Button variant="ghost" size="md" onClick={onClose}>
            {uiText('Common.Cancel')}</Button>
          <Button variant="outline" size="md" loading={testing} icon={<PlugZap size={14} />} onClick={() => void handleTest()}>
            {uiText('Common.TestConnection')}</Button>
          <Button variant="primary" size="md" loading={saving} onClick={() => void handleSave()}>
            {uiText('Common.Save')}</Button>
        </>
      }
    >
      <div className="space-y-3.5">
        {/* 基本信息 */}
        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-12">
            <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('ConnectionModal.ConnectionType')}</div>
            <div className="flex flex-wrap gap-1.5">
              {kindOptions.map((k) => (
                <button
                  key={k}
                  disabled={isEdit}
                  onClick={() => {
                    setKind(k)
                    setCfg({ ...defaultConfig(k), ...(forwardPreset && { host: '127.0.0.1', port: forwardPreset.port }) })
                    setSecrets({})
                    setRemoveSecrets([])
                    setResult(null)
                  }}
                  className={cn(
                    'h-7 rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:cursor-not-allowed',
                    kind === k ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground/80 hover:border-primary/50',
                    isEdit && kind !== k && 'opacity-40'
                  )}
                >
                  {CONNECTION_KIND_META[k].label}
                  {(k === 'sqlserver' || k === 'oracle') && <span className="ml-1 text-[10px] opacity-75">Beta</span>}
                </button>
              ))}
            </div>
            {(kind === 'sqlserver' || kind === 'oracle') && (
              <div className="mt-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-400">
                {CONNECTION_KIND_META[kind].label}  {uiText('ConnectionModal.BetaAdapterTestTheConnectionTo')}</div>
            )}
          </div>
          <Field label={uiText('ConnectionModal.ConnectionName')} required className="col-span-7">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'sqlite' ? uiText('ConnectionModal.LocalDemo') : uiText('ConnectionModal.Production', meta.label)} autoFocus />
          </Field>
          <Field label={uiText('ConnectionModal.Environment')} className="col-span-5">
            <Select value={environmentId ?? ''} onChange={(e) => setEnvironmentId(e.target.value || null)}>
              <option value="">{uiText('ConnectionModal.None')}</option>
              {environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* 类型相关配置 */}
        {kind === 'sqlite' && (
          <Field label={uiText('ConnectionModal.DatabaseFile')} required hint={uiText('ConnectionModal.RelativeOrAbsolutePathAMissing')}>
            <div className="flex gap-2">
              <Input mono value={cfg.filePath ?? ''} onChange={(e) => set({ filePath: e.target.value })} placeholder="/path/to/database.db" />
              <Button
                variant="outline"
                size="md"
                icon={<FolderOpen size={14} />}
                onClick={async () => {
                  const p = await api.dialog.pickSavePath('database.db', [{ name: 'SQLite', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }])
                  if (p) set({ filePath: p })
                }}
              >
                {uiText('Common.Select')}</Button>
            </div>
          </Field>
        )}

        {isDbHost && (
          <>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('ConnectionModal.Host')} required className="col-span-7">
                <Input mono value={cfg.host ?? ''} onChange={(e) => set({ host: e.target.value })} placeholder={uiText('ConnectionModal.IpOrDomain')} />
              </Field>
              <Field label={uiText('ConnectionModal.Port')} className="col-span-2">
                <Input mono type="number" value={cfg.port ?? ''} onChange={(e) => set({ port: Number(e.target.value) || undefined })} />
              </Field>
              <Field label={uiText('ConnectionModal.Username')} className="col-span-3">
                <Input mono value={cfg.username ?? ''} onChange={(e) => set({ username: e.target.value })} />
              </Field>
            </div>
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-7">
                <SecretInput label={uiText('ConnectionModal.Password')} value={secrets.password ?? ''} onChange={(v) => setSec('password', v)} saved={isSavedSecret('password')} onClear={() => clearSecret('password')} />
              </div>
              <Field label={kind === 'oracle' ? 'Service Name' : uiText('Common.DefaultDatabase')} className="col-span-5" hint={kind === 'postgres' ? uiText('ConnectionModal.EnterAnExistingPostgresqlDatabase') : undefined}>
                {kind === 'oracle' ? (
                  <Input mono value={cfg.serviceName ?? ''} onChange={(e) => set({ serviceName: e.target.value })} placeholder="ORCL / XEPDB1" />
                ) : (
                  <Input mono value={cfg.database ?? ''} onChange={(e) => set({ database: e.target.value })} placeholder={kind === 'mysql' ? uiText('ConnectionModal.Optional') : ''} />
                )}
              </Field>
            </div>
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-[12.5px]">
                <Checkbox checked={!!cfg.ssl} onChange={(v) => set({ ssl: v })} label={kind === 'postgres' ? uiText('ConnectionModal.EnableSsl') : kind === 'sqlserver' ? uiText('ConnectionModal.EncryptConnection') : uiText('ConnectionModal.EnableSslTls')} />
              </label>
              <label className="flex items-center gap-2 text-[12.5px]">
                {uiText('ConnectionModal.TimeoutMs')} <Input mono type="number" className="h-7 w-[90px] text-[12px]" value={cfg.timeoutMs ?? 10000} onChange={(e) => set({ timeoutMs: Number(e.target.value) || 10000 })} />
              </label>
              {kind === 'sqlserver' && (
                <label className="flex items-center gap-2 text-[12.5px]">
                  {uiText('ConnectionModal.InstanceName')} <Input mono className="h-7 w-[100px] text-[12px]" value={cfg.instanceName ?? ''} onChange={(e) => set({ instanceName: e.target.value })} placeholder="SQLEXPRESS" />
                </label>
              )}
            </div>
          </>
        )}

        {kind === 'ssh' && (
          <>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('ConnectionModal.Host')} required className="col-span-7">
                <Input mono value={cfg.host ?? ''} onChange={(e) => set({ host: e.target.value })} placeholder={uiText('ConnectionModal.IpAddressOrHostname')} />
              </Field>
              <Field label={uiText('ConnectionModal.Port')} className="col-span-2">
                <Input mono type="number" value={cfg.port ?? 22} onChange={(e) => set({ port: Number(e.target.value) || 22 })} />
              </Field>
              <Field label={uiText('ConnectionModal.Username')} required className="col-span-3">
                <Input mono value={cfg.username ?? ''} onChange={(e) => set({ username: e.target.value })} placeholder="root" />
              </Field>
            </div>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('Common.Authentication')} className="col-span-4">
                <Select value={cfg.authType ?? 'password'} onChange={(e) => set({ authType: e.target.value as 'password' | 'privateKey' })}>
                  <option value="password">{uiText('ConnectionModal.Password2')}</option>
                  <option value="privateKey">{uiText('ConnectionModal.PrivateKey')}</option>
                </Select>
              </Field>
              {cfg.authType === 'privateKey' ? (
                <Field label={uiText('ConnectionModal.PrivateKeyFile')} className="col-span-8" hint={uiText('ConnectionModal.PastedKeysTakePrecedenceOverThe')}>
                  <div className="flex gap-2">
                    <Input mono value={cfg.privateKeyPath ?? ''} onChange={(e) => set({ privateKeyPath: e.target.value })} placeholder="~/.ssh/id_ed25519" />
                    <Button
                      variant="outline"
                      size="md"
                      icon={<FolderOpen size={14} />}
                      onClick={async () => {
                        const p = await api.dialog.pickFile({ title: uiText('ConnectionModal.SelectPrivateKey') })
                        if (p) set({ privateKeyPath: p })
                      }}
                    >
                      {uiText('Common.Select')}</Button>
                  </div>
                </Field>
              ) : (
                <div className="col-span-8">
                  <SecretInput label={uiText('ConnectionModal.Password')} value={secrets.password ?? ''} onChange={(v) => setSec('password', v)} saved={isSavedSecret('password')} onClear={() => clearSecret('password')} />
                </div>
              )}
            </div>
            {cfg.authType === 'privateKey' && (
              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-8">
                  <SecretInput label={uiText('ConnectionModal.PrivateKeyPem')} textarea value={secrets.privateKeyPem ?? ''} onChange={(v) => setSec('privateKeyPem', v)} saved={isSavedSecret('privateKeyPem')} onClear={() => clearSecret('privateKeyPem')} />
                </div>
                <div className="col-span-4">
                  <SecretInput label={uiText('ConnectionModal.PassphraseOptional')} value={secrets.passphrase ?? ''} onChange={(v) => setSec('passphrase', v)} saved={isSavedSecret('passphrase')} onClear={() => clearSecret('passphrase')} />
                </div>
              </div>
            )}
            <div className="flex items-center gap-6 text-[12.5px]">
              <label className="flex items-center gap-2">
                {uiText('ConnectionModal.KeepaliveS')} <Input mono type="number" className="h-7 w-[80px] text-[12px]" value={Math.round((cfg.keepAliveInterval ?? 15000) / 1000)} onChange={(e) => set({ keepAliveInterval: (Number(e.target.value) || 15) * 1000 })} />
              </label>
            </div>
            <div className="rounded-lg border border-border bg-panel p-3">
              <Checkbox checked={!!cfg.jumpHost?.host || !!cfg.jumpHost} onChange={(v) => set({ jumpHost: v ? { host: '', port: 22, username: 'root', authType: 'password' } : undefined })} label={<span className="font-medium">{uiText('ConnectionModal.UseJumpHost')}</span>} />
              {cfg.jumpHost && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-12 gap-3">
                    <Field label={uiText('ConnectionModal.JumpHost')} className="col-span-6">
                      <Input mono value={cfg.jumpHost.host} onChange={(e) => set({ jumpHost: { ...cfg.jumpHost!, host: e.target.value } })} />
                    </Field>
                    <Field label={uiText('ConnectionModal.Port')} className="col-span-2">
                      <Input mono type="number" value={cfg.jumpHost.port} onChange={(e) => set({ jumpHost: { ...cfg.jumpHost!, port: Number(e.target.value) || 22 } })} />
                    </Field>
                    <Field label={uiText('ConnectionModal.Username')} className="col-span-4">
                      <Input mono value={cfg.jumpHost.username} onChange={(e) => set({ jumpHost: { ...cfg.jumpHost!, username: e.target.value } })} />
                    </Field>
                  </div>
                  <div className="grid grid-cols-12 gap-3">
                    <Field label={uiText('Common.Authentication')} className="col-span-4">
                      <Select value={cfg.jumpHost.authType} onChange={(e) => set({ jumpHost: { ...cfg.jumpHost!, authType: e.target.value as 'password' | 'privateKey' } })}>
                        <option value="password">{uiText('ConnectionModal.Password')}</option>
                        <option value="privateKey">{uiText('ConnectionModal.PrivateKeyPath')}</option>
                      </Select>
                    </Field>
                    {cfg.jumpHost.authType === 'password' ? (
                      <div className="col-span-8">
                        <SecretInput label={uiText('ConnectionModal.JumpPassword')} value={secrets['jumpHost.password'] ?? ''} onChange={(v) => setSec('jumpHost.password', v)} saved={isSavedSecret('jumpHost.password')} onClear={() => clearSecret('jumpHost.password')} />
                      </div>
                    ) : (
                      <Field label={uiText('ConnectionModal.JumpKeyPath')} className="col-span-8">
                        <Input mono value={cfg.jumpHost.privateKeyPath ?? ''} onChange={(e) => set({ jumpHost: { ...cfg.jumpHost!, privateKeyPath: e.target.value } })} placeholder="~/.ssh/jump_key" />
                      </Field>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {kind === 'redis' && (
          <>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('Common.Mode')} className="col-span-3">
                <Select value={cfg.redisMode ?? 'standalone'} onChange={(e) => set({ redisMode: e.target.value as ConnectionConfig['redisMode'] })}>
                  <option value="standalone">{uiText('ConnectionModal.Standalone')}</option>
                  <option value="sentinel">{uiText('ConnectionModal.Sentinel')}</option>
                  <option value="cluster">{uiText('ConnectionModal.Cluster')}</option>
                </Select>
              </Field>
              <Field label={uiText('ConnectionModal.Host')} className="col-span-5">
                <Input mono value={cfg.host ?? ''} onChange={(e) => set({ host: e.target.value })} />
              </Field>
              <Field label={uiText('ConnectionModal.Port')} className="col-span-2">
                <Input mono type="number" value={cfg.port ?? 6379} onChange={(e) => set({ port: Number(e.target.value) || 6379 })} />
              </Field>
              <Field label="DB" className="col-span-2">
                <Input mono type="number" value={cfg.db ?? 0} onChange={(e) => set({ db: Number(e.target.value) || 0 })} />
              </Field>
            </div>
            {(cfg.redisMode === 'sentinel' || cfg.redisMode === 'cluster') && (
              <div className="grid grid-cols-12 gap-3">
                <Field label={cfg.redisMode === 'sentinel' ? uiText('ConnectionModal.SentinelNodesHostPortPerLine') : uiText('ConnectionModal.ClusterNodesHostPortPerLine')} className="col-span-7" hint={uiText('ConnectionModal.ANodeListCanReplaceThe')}>
                  <ExpandableTextarea
                    className="field-mono"
                    value={(cfg.sentinels ?? []).map((s) => `${s.host}:${s.port}`).join('\n')}
                    onChange={(e) =>
                      set({
                        sentinels: e.target.value
                          .split('\n')
                          .map((l) => l.trim())
                          .filter(Boolean)
                          .map((l) => {
                            const [h, p] = l.split(':')
                            return { host: h || '127.0.0.1', port: Number(p) || 26379 }
                          })
                      })
                    }
                    placeholder="127.0.0.1:26379"
                    expandedHeight={180}
                    expandedWidth={560}
                  />
                </Field>
                {cfg.redisMode === 'sentinel' && (
                  <Field label={uiText('ConnectionModal.MasterName')} className="col-span-5">
                    <Input mono value={cfg.sentinelName ?? ''} onChange={(e) => set({ sentinelName: e.target.value })} placeholder="mymaster" />
                  </Field>
                )}
              </div>
            )}
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('ConnectionModal.AclUserOptional')} className="col-span-4">
                <Input mono value={cfg.username ?? ''} onChange={(e) => set({ username: e.target.value })} placeholder="default" />
              </Field>
              <div className="col-span-5">
                <SecretInput label={uiText('ConnectionModal.Password')} value={secrets.password ?? ''} onChange={(v) => setSec('password', v)} saved={isSavedSecret('password')} onClear={() => clearSecret('password')} />
              </div>
              <div className="col-span-3 flex items-end pb-1.5">
                <Checkbox checked={!!cfg.tls} onChange={(v) => set({ tls: v })} label="TLS" />
              </div>
            </div>
          </>
        )}

        {kind === 'kafka' && (
          <>
            <Field label={uiText('K.seed')} required>
              <ExpandableTextarea className="field-mono" value={cfg.kafkaBrokers ?? ''} onChange={e => set({ kafkaBrokers: e.target.value })} placeholder="broker-1:9092, broker-2:9092" />
            </Field>
            <div className="grid grid-cols-2 items-center gap-3">
              <Field label="SASL">
                <Select value={cfg.kafkaSasl ?? ''} onChange={e => set({ kafkaSasl: (e.target.value || undefined) as ConnectionConfig['kafkaSasl'] })}>
                  <option value="">{uiText('ConnectionModal.None2')}</option>
                  {['PLAIN', 'SCRAM-SHA-256', 'SCRAM-SHA-512'].map(s => <option key={s}>{s}</option>)}
                </Select>
              </Field>
              <Toggle label="SSL / TLS" checked={!!cfg.ssl} onChange={ssl => set({ ssl })} />
            </div>
            {cfg.kafkaSasl && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={uiText('ConnectionModal.Username')} required><Input value={cfg.username ?? ''} onChange={e => set({ username: e.target.value })} /></Field>
                <SecretInput label={uiText('ConnectionModal.Password3')} saved={isSavedSecret('password')} value={secrets.password || ''} onChange={value => setSec('password', value)} onClear={() => clearSecret('password')} />
              </div>
            )}
            {cfg.ssl ? <Field label={uiText('K.ca')}>
              <ExpandableTextarea className="field-mono" value={cfg.kafkaCa ?? ''} onChange={e => set({ kafkaCa: e.target.value })} placeholder="-----BEGIN CERTIFICATE-----" />
            </Field> : <div className="text-xs text-amber-600">{uiText('K.insecure')}</div>}
          </>
        )}

        {kind === 'elasticsearch' && (
          <>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('ConnectionModal.Protocol')} className="col-span-3">
                <Select value={cfg.esScheme ?? 'http'} onChange={(e) => set({ esScheme: e.target.value as 'http' | 'https' })}>
                  <option value="http">http</option>
                  <option value="https">https</option>
                </Select>
              </Field>
              <Field label={uiText('ConnectionModal.Host')} required className="col-span-5">
                <Input mono value={cfg.host ?? ''} onChange={(e) => set({ host: e.target.value })} />
              </Field>
              <Field label={uiText('ConnectionModal.Port')} className="col-span-4">
                <Input mono type="number" value={cfg.port ?? 9200} onChange={(e) => set({ port: Number(e.target.value) || 9200 })} />
              </Field>
            </div>
            <div className="grid grid-cols-12 gap-3">
              <Field label={uiText('Common.Authentication')} className="col-span-4">
                <Select value={cfg.esAuthType ?? 'none'} onChange={(e) => set({ esAuthType: e.target.value as ConnectionConfig['esAuthType'] })}>
                  <option value="none">{uiText('ConnectionModal.None2')}</option>
                  <option value="basic">{uiText('ConnectionModal.Basic')}</option>
                  <option value="apiKey">API Key</option>
                </Select>
              </Field>
              {cfg.esAuthType === 'basic' && (
                <>
                  <Field label={uiText('ConnectionModal.Username')} className="col-span-3">
                    <Input mono value={cfg.username ?? ''} onChange={(e) => set({ username: e.target.value })} placeholder="elastic" />
                  </Field>
                  <div className="col-span-5">
                    <SecretInput label={uiText('ConnectionModal.Password')} value={secrets.password ?? ''} onChange={(v) => setSec('password', v)} saved={isSavedSecret('password')} onClear={() => clearSecret('password')} />
                  </div>
                </>
              )}
              {cfg.esAuthType === 'apiKey' && (
                <div className="col-span-8">
                  <SecretInput label="API Key" value={secrets.apiKey ?? ''} onChange={(v) => setSec('apiKey', v)} saved={isSavedSecret('apiKey')} onClear={() => clearSecret('apiKey')} />
                </div>
              )}
            </div>
          </>
        )}

        {/* SSH 隧道 */}
        {supportsTunnel && (
          <div className="rounded-lg border border-border bg-panel p-3">
            <Toggle
              checked={!!tunnel?.enabled}
              onChange={(v) => set({ sshTunnel: v ? { enabled: true, host: '', port: 22, username: 'root', authType: 'password' } : { enabled: false, host: '', port: 22, username: 'root', authType: 'password' } })}
              label={<span className="font-medium">{uiText('ConnectionModal.UseSshTunnel')}</span>}
            />
            {tunnel?.enabled && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-12 gap-3">
                  <Field label={uiText('ConnectionModal.SshHost')} className="col-span-6">
                    <Input mono value={tunnel.host} onChange={(e) => set({ sshTunnel: { ...tunnel, host: e.target.value } })} />
                  </Field>
                  <Field label={uiText('ConnectionModal.Port')} className="col-span-2">
                    <Input mono type="number" value={tunnel.port} onChange={(e) => set({ sshTunnel: { ...tunnel, port: Number(e.target.value) || 22 } })} />
                  </Field>
                  <Field label={uiText('ConnectionModal.Username')} className="col-span-4">
                    <Input mono value={tunnel.username} onChange={(e) => set({ sshTunnel: { ...tunnel, username: e.target.value } })} />
                  </Field>
                </div>
                <div className="grid grid-cols-12 gap-3">
                  <Field label={uiText('Common.Authentication')} className="col-span-4">
                    <Select value={tunnel.authType} onChange={(e) => set({ sshTunnel: { ...tunnel, authType: e.target.value as 'password' | 'privateKey' } })}>
                      <option value="password">{uiText('ConnectionModal.Password')}</option>
                      <option value="privateKey">{uiText('ConnectionModal.PrivateKeyPath')}</option>
                    </Select>
                  </Field>
                  {tunnel.authType === 'password' ? (
                    <div className="col-span-8">
                      <SecretInput label={uiText('ConnectionModal.SshPassword')} value={secrets['sshTunnel.password'] ?? ''} onChange={(v) => setSec('sshTunnel.password', v)} saved={isSavedSecret('sshTunnel.password')} onClear={() => clearSecret('sshTunnel.password')} />
                    </div>
                  ) : (
                    <Field label={uiText('ConnectionModal.KeyPath')} className="col-span-8">
                      <Input mono value={tunnel.privateKeyPath ?? ''} onChange={(e) => set({ sshTunnel: { ...tunnel, privateKeyPath: e.target.value } })} placeholder="~/.ssh/id_rsa" />
                    </Field>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 分组与备注 */}
        <div className="grid grid-cols-12 gap-3">
          <Field label={uiText('ConnectionModal.GroupOptional')} className="col-span-5">
            <Input value={group} onChange={(e) => setGroup(e.target.value)} placeholder={uiText('ConnectionModal.EGProductionOrders')} />
          </Field>
          <Field label={uiText('ConnectionModal.NotesOptional')} className="col-span-7">
            <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder={uiText('ConnectionModal.Description')} />
          </Field>
        </div>
        <Checkbox checked={favorite} onChange={setFavorite} label={uiText('ConnectionModal.Favorite')} />

        {/* 测试结果 */}
        {(result || error) && (
          <div
            className={cn(
              'rounded-lg border px-3 py-2.5 text-[12.5px]',
              error || result?.ok === false ? 'border-destructive/35 bg-destructive/8 text-destructive' : 'border-emerald-500/35 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400'
            )}
          >
            {error ? (
              <div className="flex items-start gap-2">
                <XCircle size={15} className="mt-[1px] shrink-0" /> {error}
              </div>
            ) : result?.ok ? (
              <div className="flex items-start gap-2">
                <CheckCircle2 size={15} className="mt-[1px] shrink-0" />
                <div>
                  {uiText('ConnectionModal.Connected')} {result.message}
                  {result.latencyMs !== undefined && <span className="ml-2 opacity-80">{uiText('ConnectionModal.Latency')} {result.latencyMs} ms</span>}
                  {result.serverVersion && <div className="mt-1 font-mono text-[11.5px] opacity-80">{result.serverVersion}</div>}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-start gap-2">
                  <XCircle size={15} className="mt-[1px] shrink-0" />
                  <div className="min-w-0 flex-1 break-words">
                    {result?.message}
                    {result?.detail && <div className="mt-1 font-mono text-[11px] opacity-80">{result.detail}</div>}
                  </div>
                </div>
                {result?.hostKey && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-300">
                    <div className="mb-1 flex items-center gap-1.5 font-medium">
                      <ShieldCheck size={14} />
                      {result.hostKey.reason === 'unknown' ? uiText('ConnectionModal.FirstConnectionUnknownSshHostKey') : uiText('ConnectionModal.WarningSshHostKeyDiffersFrom')}
                    </div>
                    <div className="font-mono text-[11.5px] break-all">
                      {result.hostKey.host}:{result.hostKey.port}
                      <br />
                      {uiText('ConnectionModal.Fingerprint')}{result.hostKey.fingerprint}
                      {result.hostKey.previous && (
                        <>
                          <br />
                          {uiText('ConnectionModal.Saved')}{result.hostKey.previous}
                        </>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Button size="xs" variant="primary" onClick={() => void trustHostKey()}>
                        {result.hostKey.reason === 'unknown' ? uiText('ConnectionModal.TrustFingerprintAndContinue') : uiText('ConnectionModal.AcceptNewFingerprintAndContinue')}
                      </Button>
                      <span className="text-[11px] opacity-80">{uiText('ConnectionModal.VerifyTheFingerprintWithTheServer')}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {advancedOpen && (
          <div className="rounded-md bg-muted/50 p-2 font-mono text-[11px] text-muted-foreground">secretKeys: {secretKeys.join(', ') || uiText('ConnectionModal.None3')} · removeSecrets: {removeSecrets.join(', ') || uiText('ConnectionModal.None3')}</div>
        )}
        <button className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setAdvancedOpen((v) => !v)} type="button">
          {advancedOpen ? uiText('Common.Collapse') : uiText('ConnectionModal.CredentialStatus')}
        </button>
      </div>
    </Modal>
  )
}