import { useEffect, useMemo, useState } from 'react'
import { DB_KINDS, type SemanticModel, type SemanticRevision } from '@shared/types'
import { diffDefinitions, impact, reuseDefinitions } from '@shared/semantic/model'
import { api, errMsg, fmtTime } from '../../lib/utils'
import { tr } from '../../lib/dbText'
import { Button } from '../../components/ui'
import { useApp } from '../../store/appStore'

export function Versions({ model, base, apply }: { model: SemanticModel; base: SemanticModel; apply: (m: SemanticModel) => void }) {
  const connections = useApp((s) => s.connections).filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const [versions, setVersions] = useState<SemanticRevision[]>([])
  const [id, choose] = useState('')
  const [db, setDB] = useState('')
  const [next, setNext] = useState<SemanticModel>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [label, setLabel] = useState('')
  const [revision, select] = useState<number>()
  const delta = useMemo(() => diffDefinitions(next ? model : base, next ?? model), [base, model, next])
  const drift = useMemo(() => impact(next ? model : base, next ?? model), [base, model, next])
  useEffect(() => {
    api.db
      .semanticHistory(model.connectionId, model.database)
      .then(setVersions)
      .catch((e) => fail(errMsg(e)))
  }, [model.connectionId, model.database])
  const preview = async (version?: number) => {
    setBusy(true)
    fail('')
    setNext(undefined)
    try {
      if (version) {
        const snapshot = await api.db.semanticRevision(model.connectionId, model.database, version)
        setNext({ ...snapshot, updatedAt: model.updatedAt })
        setLabel(tr('恢复版本', 'Restore') + ' · ' + fmtTime(version))
      } else {
        const source = await api.db.semanticGet(id, db.trim())
        if (!source.updatedAt) throw Error(tr('来源没有已保存的定义', 'No saved source definitions'))
        setNext(reuseDefinitions(model, source))
        setLabel(tr('合并来源', 'Merge source') + ' · ' + connections.find((c) => c.id === id)?.name + ' / ' + db)
      }
    } catch (e) {
      fail(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid h-[480px] grid-cols-[260px_1fr] gap-3 text-xs">
      <div className="min-h-0 space-y-3 overflow-auto rounded-lg border border-border p-3">
        <strong>{tr('跨环境复用', 'Reuse definitions')}</strong>
        <select
          className="field-sm w-full"
          value={id}
          disabled={busy}
          onChange={(e) => {
            choose(e.target.value)
            setNext(undefined)
          }}
        >
          <option value="">{tr('来源连接', 'Source connection')}</option>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input
          className="field-sm w-full"
          disabled={busy}
          value={db}
          placeholder={tr('来源库，留空使用默认库', 'Source database (optional)')}
          onChange={(e) => {
            setDB(e.target.value)
            setNext(undefined)
          }}
        />
        <p className="text-muted-foreground">
          {tr(
            '只合并已加载且匹配的对象。保留目标禁用设置，不复制接口映射或自定义 SQL。',
            'Merge matching loaded objects. Preserve exclusions. Skip API mappings and custom SQL.'
          )}
        </p>
        <Button disabled={busy || !id} onClick={() => void preview()}>
          {tr('预览合并', 'Preview merge')}
        </Button>
        <div className="border-t border-border pt-3 font-medium">{tr('最近 20 个版本', 'Last 20 versions')}</div>
        {versions.map((v) => (
          <button
            key={v.version} data-sem-version={v.version}
            disabled={busy}
            className={
              'block w-full rounded-md border border-border p-2 text-left hover:bg-muted ' + (revision === v.version ? 'bg-muted' : '')
            }
            onClick={() => {
              select(v.version)
              void preview(v.version)
            }}
          >
            <strong>{fmtTime(v.version)}</strong>
            <div className="mt-1 text-muted-foreground">
              {v.tables} {tr('张表', 'tables')} · {v.rules} {tr('条规则', 'rules')} · {v.relations} JOIN
            </div>
          </button>
        ))}
      </div>
      <div className="min-h-0 space-y-2 overflow-auto">
        <div className="flex items-center gap-2">
          <strong>
            {next ? label : tr('当前草稿与已保存定义', 'Draft vs. saved definitions')} · {delta.length}
          </strong>
          {next && (
            <>
              <Button size="xs" data-sem-restore disabled={!delta.length} onClick={() => apply(next)}>
                {tr('应用到草稿', 'Apply to draft')}
              </Button>
              <Button size="xs" onClick={() => setNext(undefined)}>
                {tr('取消', 'Cancel')}
              </Button>
            </>
          )}
        </div>
        {error && <p className="text-destructive">{error}</p>}
        {!!drift.changes.length && (
          <div className="rounded-md bg-muted p-2">
            {tr('结构变化', 'Schema changes')} · {drift.changes.join(' · ')}
          </div>
        )}
        {!!drift.affected.length && (
          <div className="rounded-md bg-amber-500/10 p-2 text-amber-600">
            {tr('受影响的定义', 'Affected definitions')} · {drift.affected.join(' · ')}
          </div>
        )}
        {delta.map((d) => (
          <details key={d.key} className="rounded-lg border border-border p-2">
            <summary className="cursor-pointer break-all">
              {!d.before ? '+ ' : !d.after ? '− ' : 'Δ '}
              {d.key}
            </summary>
            {d.before && <pre className="mt-1 whitespace-pre-wrap break-all text-destructive">− {d.before}</pre>}
            {d.after && <pre className="mt-1 whitespace-pre-wrap break-all text-emerald-600">+ {d.after}</pre>}
          </details>
        ))}
      </div>
    </div>
  )
}
