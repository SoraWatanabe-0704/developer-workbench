import { useState, useMemo, useEffect } from 'react'
import { DB_KINDS, type SemanticModel } from '@shared/types'
import { apiPaths } from '@shared/semantic/model'
import { api, errMsg } from '../../lib/utils'
import { useApp } from '../../store/appStore'
import { tr } from '../../lib/dbText'
import { Modal, Button } from '../../components/ui'

export function ApiMapping({ requestId, body, close }: { requestId: string; body: string; close: () => void }) {
  const connections = useApp((s) => s.connections).filter((c) => (DB_KINDS as readonly string[]).includes(c.kind))
  const open = useApp((s) => s.openTab)
  const paths = useMemo(() => apiPaths(body), [body])
  const [id, choose] = useState('')
  const [db, database] = useState('')
  const [table, select] = useState('')
  const [field, setField] = useState('')
  const [path, setPath] = useState(paths[0] ?? '')
  const [error, fail] = useState('')
  const [model, set] = useState<SemanticModel>()
  const [busy, loading] = useState(false)
  const toast = useApp((s) => s.toast)
  useEffect(() => {
    let active = true
    set(undefined)
    select('')
    setField('')
    fail('')
    if (id) {
      const timeout = setTimeout(
        () =>
          void api.db
            .semanticGet(id, db.trim())
            .then((m) => {
              if (active) set(m)
            })
            .catch((e) => {
              if (active) fail(errMsg(e))
            }),
        180
      )
      return () => {
        active = false
        clearTimeout(timeout)
      }
    }
  }, [id, db])
  const current = model?.connectionId === id && (model.database ?? '') === db.trim() ? model : undefined
  const fields = current?.tables.find((t) => t.name === table)?.columns ?? []
  const save = async () => {
    if (!current || !path || !requestId || !fields.some((f) => f.name === field)) return
    loading(true)
    try {
      const links = (current.apiLinks ?? []).filter((l) => l.requestId !== requestId || l.path !== path)
      set(await api.db.semanticSave({ ...current, apiLinks: [...links, { requestId, path, table, column: field }] }))
      toast('success', tr('已保存字段映射', 'Field mapping saved'))
    } catch (e) {
      fail(errMsg(e))
    } finally {
      loading(false)
    }
  }
  return (
    <Modal
      open
      onClose={close}
      width={620}
      title={tr('响应字段溯源', 'Response field lineage')}
      footer={
        <Button
          variant="primary"
          data-sem-map-save
          loading={busy}
          disabled={!current || !field || !path || !requestId}
          onClick={() => void save()}
        >
          {tr('保存映射', 'Save mapping')}
        </Button>
      }
    >
      <div className="space-y-3 text-xs" data-sem-mapping>
        <p>
          {tr(
            '只记录请求 ID 和字段路径。选择已维护语义的数据库，已有同路径映射将被替换。',
            'Only request IDs and field paths are recorded. Choose a database with saved definitions. Matching paths will be replaced.'
          )}
        </p>
        {!requestId && <p>{tr('请先保存请求', 'Save the request first')}</p>}
        {!paths.length && <p>{tr('未识别到 JSON 字段（最多 2 MB）', 'No JSON paths detected (2 MB maximum)')}</p>}
        <select className="field-sm w-full" value={path} onChange={(e) => setPath(e.target.value)}>
          {paths.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <select
            className="field-sm"
            disabled={busy}
            value={id}
            onChange={(e) => {
              choose(e.target.value)
              database('')
            }}
          >
            <option value="">{tr('连接', 'Connection')}</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            className="field-sm"
            disabled={busy}
            value={db}
            placeholder={tr('库名（默认留空）', 'Database (optional)')}
            onChange={(e) => database(e.target.value)}
          />
          <select
            className="field-sm"
            value={table}
            onChange={(e) => {
              select(e.target.value)
              setField('')
            }}
          >
            <option value="">{tr('已保存的表', 'Saved tables')}</option>
            {current?.tables.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} {t.businessName}
              </option>
            ))}
          </select>
          <select className="field-sm" value={field} onChange={(e) => setField(e.target.value)}>
            <option value="">{tr('来源字段', 'Source field')}</option>
            {fields.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} {c.businessName}
              </option>
            ))}
          </select>
        </div>
        {error && <p className="text-destructive">{error}</p>}
        {current?.apiLinks
          ?.filter((l) => l.requestId === requestId)
          .map((l) => (
            <button
              className="block text-primary"
              key={l.path}
              onClick={() => {
                open({ type: 'table-structure', title: l.table, params: { connectionId: id, database: current.database, table: l.table } })
                close()
              }}
            >
              {l.path} → {l.table}.{l.column} ↗
            </button>
          ))}
      </div>
    </Modal>
  )
}
