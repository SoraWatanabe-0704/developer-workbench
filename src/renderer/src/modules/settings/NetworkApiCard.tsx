import { uiText } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { Globe, RefreshCw, Save, Trash2 } from 'lucide-react'
import { useApp } from '../../store/appStore'
import { api, fmtTime } from '../../lib/utils'
import { Button, Input, Toggle } from '../../components/ui'
import { Card } from './shared'

// ------------------------------ 网络代理与 API Cookie ------------------------------

export function NetworkApiCard(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  const toast = useApp((s) => s.toast)
  const [proxy, setProxy] = useState(settings.apiProxyUrl ?? '')
  const [cookies, setCookies] = useState<Awaited<ReturnType<typeof api.api.listCookies>>>([])

  const loadCookies = async (): Promise<void> => {
    try {
      setCookies(await api.api.listCookies())
    } catch {
      setCookies([])
    }
  }

  useEffect(() => {
    setProxy(settings.apiProxyUrl ?? '')
  }, [settings.apiProxyUrl])

  useEffect(() => {
    void loadCookies()
  }, [])

  return (
    <Card className="mt-4">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Globe size={15} className="text-primary" />  {uiText('Settings.ApiNetworkSettings')}</div>
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[12px] font-medium text-foreground/80">{uiText('Settings.HttpHttpsProxy')}</div>
          <div className="flex items-center gap-2">
            <Input mono className="max-w-[360px]" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder={uiText('Settings.EGHttpBlankForSystem')} />
            <Button
              variant="primary"
              size="sm"
              icon={<Save size={12} />}
              onClick={async () => {
                await updateSettings({ apiProxyUrl: proxy.trim() })
                toast('success', proxy.trim() ? uiText('Settings.ApiProxySaved') : uiText('Settings.SystemNetworkRestored'))
              }}
            >
              {uiText('Settings.SaveProxy')}</Button>
          </div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{uiText('Settings.ConfigureTheHttpProxyForApi')}</div>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-3">
          <div>
            <div className="text-[12.5px] font-medium">{uiText('Settings.SaveAndSendCookies')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">{uiText('Settings.ApplyDomainPathExpiryAndSecure')}</div>
          </div>
          <Toggle checked={settings.apiUseCookies} onChange={(v) => void updateSettings({ apiUseCookies: v })} />
        </div>

        <div className="border-t border-border pt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <div className="text-[12px] font-medium text-foreground/80">{uiText('Settings.Cookies')}{cookies.length}）</div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="xs" icon={<RefreshCw size={11} />} onClick={() => void loadCookies()}>{uiText('Common.Refresh')}</Button>
              <Button
                variant="ghost"
                size="xs"
                icon={<Trash2 size={11} />}
                disabled={cookies.length === 0}
                onClick={async () => {
                  await api.api.clearCookies()
                  setCookies([])
                }}
              >
                {uiText('Settings.ClearCookies')}</Button>
            </div>
          </div>
          {cookies.length === 0 ? (
            <div className="text-[11.5px] text-muted-foreground">{uiText('Settings.NoCookies')}</div>
          ) : (
            <div className="max-h-[160px] overflow-auto rounded-lg border border-border">
              <table className="w-full text-[11.5px]">
                <thead className="bg-panel text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Settings.Domain')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Common.Name')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Common.Value')}</th>
                    <th className="px-2 py-1 text-left font-medium">{uiText('Settings.CookieExpires')}</th>
                  </tr>
                </thead>
                <tbody>
                  {cookies.map((c, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-2 py-1 font-mono">
                        {c.domain}{c.path}
                        <div className="text-muted-foreground">{[c.secure && 'Secure', c.httpOnly && 'HttpOnly'].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="px-2 py-1 font-mono">{c.name}</td>
                      <td className="max-w-[280px] truncate px-2 py-1 font-mono text-muted-foreground" title={c.value}>{c.value}</td>
                      <td className="whitespace-nowrap px-2 py-1">{c.expires ? fmtTime(c.expires) : uiText('Settings.CookieSession')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}
