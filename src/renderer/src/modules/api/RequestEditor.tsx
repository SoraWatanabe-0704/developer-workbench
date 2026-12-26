import { AiAction } from '../../components/AiAction'
import { uiText } from '../../lib/i18n'
import { FileUp, Plus, X } from 'lucide-react'
import type { ApiAuth, ApiBodyType, ApiFormField, ApiRequestConfig } from '@shared/types'
import { useApp } from '../../store/appStore'
import { api, cn, errMsg } from '../../lib/utils'
import { Button, Field, Input, Select } from '../../components/ui'
import { CodeEditor } from '../../components/CodeEditor'
import { newKV } from './requestConfig'
import { KVEditor } from './KVEditor'

export type ReqTab = 'params' | 'auth' | 'headers' | 'body' | 'scripts'

interface RequestProps {
  reqTab: ReqTab
  setReqTab: (tab: ReqTab) => void
  cfg: ApiRequestConfig
  patch: (changes: Partial<ApiRequestConfig>) => void
  patchAuth: (changes: Partial<ApiAuth>) => void
  patchBody: (changes: Partial<ApiRequestConfig['body']>) => void
  patchScripts: (changes: Partial<ApiRequestConfig['scripts']>) => void
  saveRef: React.MutableRefObject<(silent?: boolean) => Promise<boolean>>
  aiGenerateTests: () => Promise<void>
}

export function RequestEditor({
  reqTab,
  setReqTab,
  cfg,
  patch,
  patchAuth,
  patchBody,
  patchScripts,
  saveRef,
  aiGenerateTests
}: RequestProps) {
  const toast = useApp((s) => s.toast)
  const auth = cfg.auth
  const body = cfg.body
  const enabledParams = cfg.params.filter((p) => p.enabled && p.key).length
  return (
    <div className="flex min-h-0 flex-[1.05] flex-col border-b-2 border-border">
      <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border bg-panel/60 px-2">
        {(
          [
            ['params', `Params${enabledParams ? ` (${enabledParams})` : ''}`],
            ['auth', `Auth · ${auth.type}`],
            [
              'headers',
              `Headers${cfg.headers.filter((h) => h.enabled && h.key).length ? ` (${cfg.headers.filter((h) => h.enabled && h.key).length})` : ''}`
            ],
            ['body', `Body · ${body.type}`],
            ['scripts', `Scripts${cfg.scripts.preRequest || cfg.scripts.test ? ' ●' : ''}`]
          ] as [ReqTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            className={cn(
              'h-6 rounded px-2.5 text-[12px] transition-colors',
              reqTab === k ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
            onClick={() => setReqTab(k)}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 pr-1 text-[11px] text-muted-foreground">
          <span>{uiText('ApiClient.TimeoutMs')}</span>
          <input
            className="h-5 w-[64px] rounded border border-border bg-card px-1 text-[11px] outline-none focus:border-primary"
            value={cfg.timeoutMs ?? ''}
            placeholder="30000"
            onChange={(e) => patch({ timeoutMs: e.target.value ? Number(e.target.value) || undefined : undefined })}
          />
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              className="accent-[var(--primary)]"
              checked={cfg.followRedirects !== false}
              onChange={(e) => patch({ followRedirects: e.target.checked })}
            />
            {uiText('ApiClient.FollowRedirects')}
          </label>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {reqTab === 'params' && (
          <div className="space-y-2">
            <div className="text-[11.5px] text-muted-foreground">
              {uiText('ApiClient.QueryParametersAreAppendedToThe')} {uiText('ApiClient.Variable')}
              {uiText('ApiClient.EnvironmentCollectionAndGlobalVariables')}
            </div>
            <KVEditor
              items={cfg.params}
              onChange={(items) => patch({ params: items })}
              keyPlaceholder={uiText('ApiClient.Parameter')}
              valuePlaceholder={uiText('ApiClient.ValueEGToken')}
              maskSecret
            />
          </div>
        )}

        {reqTab === 'auth' && (
          <div className="max-w-[640px] space-y-3">
            <Field label={uiText('Common.Authentication')} hint={uiText('ApiClient.InheritAuthenticationFromTheFolderOr')}>
              <Select value={auth.type} onChange={(e) => patchAuth({ type: e.target.value as ApiAuth['type'] })}>
                <option value="inherit">{uiText('ApiClient.InheritFromParent')}</option>
                <option value="none">{uiText('ApiClient.NoAuth')}</option>
                <option value="bearer">Bearer Token</option>
                <option value="basic">Basic Auth</option>
                <option value="apikey">API Key</option>
                <option value="oauth2">OAuth 2.0</option>
              </Select>
            </Field>
            {auth.type === 'inherit' && (
              <div className="rounded-lg border border-dashed border-border p-3 text-[12px] text-muted-foreground">
                {uiText('ApiClient.ResolveInheritedAuthenticationWhenSending')}
              </div>
            )}
            {auth.type === 'bearer' && (
              <Field label="Token" hint={uiText('ApiClient.SupportsVariable')}>
                <Input
                  mono
                  type="password"
                  value={auth.token ?? ''}
                  onChange={(e) => patchAuth({ token: e.target.value })}
                  placeholder="eyJhbGciOi..."
                />
              </Field>
            )}
            {auth.type === 'basic' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Username">
                  <Input mono value={auth.username ?? ''} onChange={(e) => patchAuth({ username: e.target.value })} />
                </Field>
                <Field label="Password">
                  <Input mono type="password" value={auth.password ?? ''} onChange={(e) => patchAuth({ password: e.target.value })} />
                </Field>
              </div>
            )}
            {auth.type === 'apikey' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label={uiText('Common.Key')}>
                    <Input
                      mono
                      value={auth.apiKeyName ?? ''}
                      onChange={(e) => patchAuth({ apiKeyName: e.target.value })}
                      placeholder="X-API-Key"
                    />
                  </Field>
                  <Field label="Value">
                    <Input
                      mono
                      type="password"
                      value={auth.apiKeyValue ?? ''}
                      onChange={(e) => patchAuth({ apiKeyValue: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label={uiText('ApiClient.AddTo')}>
                  <Select
                    className="w-[200px]"
                    value={auth.apiKeyIn ?? 'header'}
                    onChange={(e) => patchAuth({ apiKeyIn: e.target.value as 'header' | 'query' })}
                  >
                    <option value="header">{uiText('ApiClient.Header')}</option>
                    <option value="query">{uiText('ApiClient.Query')}</option>
                  </Select>
                </Field>
              </div>
            )}
            {auth.type === 'oauth2' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Grant Type">
                  <Select
                    value={auth.oauth2?.grantType ?? 'client_credentials'}
                    onChange={(e) =>
                      patchAuth({ oauth2: { ...auth.oauth2, grantType: e.target.value as 'client_credentials' | 'authorization_code' } })
                    }
                  >
                    <option value="client_credentials">client_credentials</option>
                    <option value="authorization_code">authorization_code</option>
                  </Select>
                </Field>
                <Field label="Token URL">
                  <Input
                    mono
                    value={auth.oauth2?.tokenUrl ?? ''}
                    onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, tokenUrl: e.target.value } })}
                  />
                </Field>
                <Field label="Client ID">
                  <Input
                    mono
                    value={auth.oauth2?.clientId ?? ''}
                    onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, clientId: e.target.value } })}
                  />
                </Field>
                <Field label="Client Secret">
                  <Input
                    mono
                    type="password"
                    value={auth.oauth2?.clientSecret ?? ''}
                    onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, clientSecret: e.target.value } })}
                  />
                </Field>
                <Field label="Scope">
                  <Input
                    mono
                    value={auth.oauth2?.scope ?? ''}
                    onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, scope: e.target.value } })}
                  />
                </Field>
                <Field label="Access Token" hint={uiText('ApiClient.LeaveBlankToRequestAClient')}>
                  <Input
                    mono
                    type="password"
                    value={auth.oauth2?.accessToken ?? ''}
                    onChange={(e) => patchAuth({ oauth2: { ...auth.oauth2, accessToken: e.target.value } })}
                  />
                </Field>
              </div>
            )}
          </div>
        )}

        {reqTab === 'headers' && (
          <div className="space-y-2">
            <div className="text-[11.5px] text-muted-foreground">
              {uiText('ApiClient.HeadersSupport')} {uiText('ApiClient.Variable')}
              {uiText('ApiClient.SensitiveHeaderValuesAreMasked')}
            </div>
            <KVEditor
              items={cfg.headers}
              onChange={(items) => patch({ headers: items })}
              keyPlaceholder={uiText('ApiClient.Header2')}
              valuePlaceholder={uiText('ApiClient.HeaderValue')}
              maskSecret
            />
          </div>
        )}

        {reqTab === 'body' && (
          <div className="flex h-full min-h-[220px] flex-col gap-2">
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-[11.5px] text-muted-foreground">{uiText('ApiClient.BodyType')}</span>
              <div className="flex gap-1">
                {(['none', 'json', 'raw', 'form-data', 'urlencoded', 'binary'] as ApiBodyType[]).map((t) => (
                  <button
                    key={t}
                    className={cn(
                      'h-6 rounded px-2 text-[11.5px] font-mono',
                      body.type === t ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
                    )}
                    onClick={() => patchBody({ type: t })}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {(body.type === 'json' || body.type === 'raw') && (
                <>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      try {
                        patchBody({ raw: JSON.stringify(JSON.parse(body.raw || ''), null, 2) })
                        toast('success', uiText('ApiClient.JsonFormatted'))
                      } catch (e) {
                        toast('error', uiText('Common.InvalidJson') + errMsg(e))
                      }
                    }}
                  >
                    {uiText('ApiClient.FormatJson')}
                  </Button>
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    {uiText('ApiClient.Supports')} {uiText('ApiClient.Variable')} {uiText('ApiClient.Substitution')}
                  </span>
                </>
              )}
            </div>
            {body.type === 'none' && (
              <div className="rounded-lg border border-dashed border-border p-4 text-[12px] text-muted-foreground">
                {uiText('ApiClient.NoRequestBody')}
              </div>
            )}
            {(body.type === 'json' || body.type === 'raw') && (
              <div className="min-h-[180px] flex-1 overflow-hidden rounded-lg border border-border">
                <CodeEditor
                  language={body.type === 'json' ? 'json' : 'plaintext'}
                  value={body.raw ?? ''}
                  onChange={(v) => patchBody({ raw: v })}
                  options={{ minimap: { enabled: false }, wordWrap: 'on' }}
                  onMount={(editor, monaco) => {
                    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current(true))
                  }}
                />
              </div>
            )}
            {body.type === 'urlencoded' && (
              <KVEditor
                items={body.urlencoded?.length ? body.urlencoded : [newKV()]}
                onChange={(items) => patchBody({ urlencoded: items })}
                keyPlaceholder={uiText('ApiClient.Field2')}
                valuePlaceholder={uiText('ApiClient.Value2')}
                maskSecret
              />
            )}
            {body.type === 'form-data' && (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <table className="w-full table-fixed text-[12.5px]">
                  <thead className="bg-panel text-[11px] text-muted-foreground">
                    <tr>
                      <th className="w-[34px] px-2 py-1.5"></th>
                      <th className="w-[26%] px-2 py-1.5 text-left font-medium">{uiText('ApiClient.Field')}</th>
                      <th className="w-[86px] px-2 py-1.5 text-left font-medium">{uiText('Common.Type')}</th>
                      <th className="px-2 py-1.5 text-left font-medium">{uiText('ApiClient.ValueFile')}</th>
                      <th className="w-[34px] px-1 py-1.5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(body.formData ?? []).map((f) => (
                      <tr key={f.id} className="border-t border-border">
                        <td className="px-2 py-1 text-center">
                          <input
                            type="checkbox"
                            className="accent-[var(--primary)]"
                            checked={f.enabled}
                            onChange={(e) =>
                              patchBody({
                                formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, enabled: e.target.checked } : x))
                              })
                            }
                          />
                        </td>
                        <td className="px-1 py-1">
                          <input
                            className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60"
                            placeholder={uiText('ApiClient.Field')}
                            value={f.key}
                            onChange={(e) =>
                              patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, key: e.target.value } : x)) })
                            }
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Select
                            className="h-6 py-0 text-[11.5px]"
                            value={f.kind ?? 'text'}
                            onChange={(e) =>
                              patchBody({
                                formData: (body.formData ?? []).map((x) =>
                                  x.id === f.id ? { ...x, kind: e.target.value as 'text' | 'file' } : x
                                )
                              })
                            }
                          >
                            <option value="text">text</option>
                            <option value="file">file</option>
                          </Select>
                        </td>
                        <td className="px-1 py-1">
                          {(f.kind ?? 'text') === 'file' ? (
                            <div className="flex items-center gap-1">
                              <input
                                className="h-6 min-w-0 flex-1 rounded px-1.5 font-mono text-[11.5px] outline-none focus:bg-muted/60"
                                placeholder={uiText('ApiClient.LocalPath')}
                                value={f.filePath ?? ''}
                                onChange={(e) =>
                                  patchBody({
                                    formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: e.target.value } : x))
                                  })
                                }
                              />
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={async () => {
                                  const p = await api.dialog.pickFile()
                                  if (p)
                                    patchBody({ formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, filePath: p } : x)) })
                                }}
                              >
                                <FileUp size={11} /> {uiText('Common.Select')}
                              </Button>
                            </div>
                          ) : (
                            <input
                              className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60"
                              placeholder={uiText('Common.Value')}
                              value={f.value}
                              onChange={(e) =>
                                patchBody({
                                  formData: (body.formData ?? []).map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x))
                                })
                              }
                            />
                          )}
                        </td>
                        <td className="px-1 py-1 text-center">
                          <button
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => patchBody({ formData: (body.formData ?? []).filter((x) => x.id !== f.id) })}
                          >
                            <X size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {(body.formData ?? []).length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-[12px] text-muted-foreground">
                          {uiText('ApiClient.NoFieldsYet')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div className="border-t border-border p-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Plus size={11} />}
                    onClick={() => patchBody({ formData: [...(body.formData ?? []), { ...newKV(), kind: 'text' } as ApiFormField] })}
                  >
                    {uiText('ApiClient.AddField')}
                  </Button>
                </div>
              </div>
            )}
            {body.type === 'binary' && (
              <div className="flex items-center gap-2">
                <Input
                  mono
                  className="flex-1"
                  placeholder={uiText('ApiClient.BinaryFilePath')}
                  value={body.binaryFilePath ?? ''}
                  onChange={(e) => patchBody({ binaryFilePath: e.target.value })}
                />
                <Button
                  variant="outline"
                  size="md"
                  icon={<FileUp size={13} />}
                  onClick={async () => {
                    const p = await api.dialog.pickFile()
                    if (p) patchBody({ binaryFilePath: p })
                  }}
                >
                  {uiText('ApiClient.ChooseFile')}
                </Button>
              </div>
            )}
          </div>
        )}

        {reqTab === 'scripts' && (
          <div className="space-y-3">
            <div className="rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
              {uiText('ApiClient.RunPostmanStyleScriptsInAn')}
              <code className="font-mono">
                pm.environment.set / get · pm.globals · pm.variables · pm.response.json() / .code / .status · pm.test / pm.expect ·
                console.log
              </code>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                <span>{uiText('ApiClient.PreRequestScript')}</span>
                <span className="text-[11px] font-normal text-muted-foreground">
                  {uiText('ApiClient.UpdateVariablesWithPmEnvironmentSet')}
                </span>
              </div>
              <div className="h-[150px] overflow-hidden rounded-lg border border-border">
                <CodeEditor
                  language="javascript"
                  value={cfg.scripts.preRequest ?? ''}
                  onChange={(v) => patchScripts({ preRequest: v })}
                  options={{ minimap: { enabled: false }, lineNumbers: 'on' }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[12px] font-semibold">
                <span>{uiText('ApiClient.PostResponseTests')}</span>
                <AiAction variant="ghost" size="xs" onClick={() => void aiGenerateTests()}>
                  {uiText('ApiClient.GenerateTests')}
                </AiAction>
              </div>
              <div className="h-[170px] overflow-hidden rounded-lg border border-border">
                <CodeEditor
                  language="javascript"
                  value={cfg.scripts.test ?? ''}
                  onChange={(v) => patchScripts({ test: v })}
                  options={{ minimap: { enabled: false }, lineNumbers: 'on' }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
