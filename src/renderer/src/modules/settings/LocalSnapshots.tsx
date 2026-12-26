import { useEffect, useState } from 'react'
import type { Snapshot } from '@shared/studio'
import { tr } from '../../lib/dbText'
import { Button } from '../../components/ui'
import { useApp } from '../../store/appStore'
import { error, load, run, studio } from '../../studio/state'
import { Card } from './shared'

export function LocalSnapshots() {
  const [data, setData] = useState<Snapshot>()
  const [busy, setBusy] = useState(false)
  const refresh = async () => setData(await run<Snapshot>({ type: 'status' }))
  useEffect(() => {
    void refresh().catch(error)
  }, [])

  async function execute(action: { type: 'restore'; id: string } | { type: 'backup' | 'update' | 'install' }) {
    setBusy(true)
    try {
      await run(action)
      if (action.type === 'restore') {
        await load()
        useApp.getState().toast('success', tr('恢复完成，请重启应用', 'Restored. Restart the app to finish.'))
      }
    } catch (e) {
      error(e)
    } finally {
      await refresh().catch(error)
      setBusy(false)
    }
  }
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-medium">{tr('本机加密快照', 'Encrypted local snapshots')}</h3>
        <Button size="sm" variant="ghost" onClick={() => studio('schedule')}>
          {tr('配置自动备份', 'Schedule')}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void execute({ type: 'backup' })}>
          {tr('立即备份', 'Back up')}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {tr(
          '保留最近 10 份，包含凭证、项目、片段和 API 配置。需使用本机密钥恢复。',
          'Keeps the last 10 snapshots, including credentials, projects, snippets and API settings. Restoration requires this device’s key.'
        )}
      </p>
      {!!data?.backups.length && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs">
            {tr('查看快照', 'View snapshots')} · {data.backups.length}
          </summary>
          {data.backups.map((id) => (
            <div key={id} className="mt-2 flex items-center justify-between text-xs">
              {new Date(+id.slice(0, 13)).toLocaleString()}
              <Button variant="outline" size="xs" disabled={busy} onClick={() => void execute({ type: 'restore', id })}>
                {tr('合并恢复', 'Merge and restore')}
              </Button>
            </div>
          ))}
        </details>
      )}
      {data && !data.feed && (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          {tr('应用更新 · 当前版本未配置更新源', 'Updates · No update feed configured for this build')}
        </p>
      )}
      {data?.feed && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="mr-auto">
            {tr('应用更新', 'Updates')} · {data.update}
          </span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void execute({ type: 'update' })}>
            {tr('检查更新', 'Check for updates')}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void execute({ type: 'install' })}>
            {tr('下载并重启', 'Download and restart')}
          </Button>
        </div>
      )}
    </Card>
  )
}
