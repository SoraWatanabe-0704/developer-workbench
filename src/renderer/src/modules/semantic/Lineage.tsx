import { useEffect, useState } from 'react'
import { wire, type Item, type Wire } from '@shared/diagram'
import type { SemanticModel } from '@shared/types'
import { ruleText } from '@shared/semantic/review'
import { tr } from '../../lib/dbText'
import { api, errMsg } from '../../lib/utils'
import { Button } from '../../components/ui'
import { useApp } from '../../store/appStore'

export function Lineage({
  model,
  patch,
  close,
  save
}: {
  save: () => Promise<boolean>
  model: SemanticModel
  patch: (p: Partial<SemanticModel>) => void
  close: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [names, setNames] = useState(new Map<string, string>())
  const [error, fail] = useState('')
  const [focus, setFocus] = useState('')
  const links = model.apiLinks ?? []
  const toast = useApp((s) => s.toast)
  useEffect(() => {
    if (links.length)
      void Promise.all(
        [...new Set(links.map((l) => l.requestId))].map(async (id) => {
          const req = await api.api.getItem(id).catch(() => undefined)
          return [id, req?.name || id] as const
        })
      ).then((rows) => setNames(new Map(rows)))
  }, [model.apiLinks])
  const relations = model.relations.filter((r) => r.enabled !== false && (!focus || r.leftTable === focus || r.rightTable === focus))
  const scope = new Set(focus ? [focus, ...relations.flatMap((r) => [r.leftTable, r.rightTable])] : model.tables.map((t) => t.name))
  const filtered = links.filter((l) => scope.has(l.table))
  const create = async () => {
    setBusy(true)
    fail('')
    try {
      const { arrange, shape } = await import('../../diagram/generate')
      const { createPage } = await import('../../diagram/resources')
      const nodes: Item[] = [],
        edges: Wire[] = []
      const tables = new Map<string, string>()
      const connect = (from: string, to: string, label: string) => edges.push(wire('edge_' + edges.length, from, to, label))
      for (const t of model.tables) {
        if (!scope.has(t.name)) continue
        const id = 'table_' + tables.size
        tables.set(t.name, id)
        const detail = t.columns
          .slice(0, 12)
          .map((c) => [c.name, c.businessName || c.dataType].filter(Boolean).join(' · '))
          .join('\n')
        nodes.push({
          ...shape('table', id, t.name + (t.businessName ? ' · ' + t.businessName : ''), detail),
          link: { connectionId: model.connectionId, database: model.database, table: t.name }
        })
      }
      for (const r of relations) {
        const a = tables.get(r.leftTable),
          b = tables.get(r.rightTable)
        if (a && b) connect(a, b, (r.cardinality ?? '') + ' ' + (r.condition || r.leftColumns.join(',') + ' → ' + r.rightColumns.join(',')))
      }
      for (const g of model.glossary) {
        const target = g.table && tables.get(g.table)
        if (!target || g.enabled === false) continue
        const id = 'term_' + nodes.length
        nodes.push(shape('note', id, g.term, g.definition))
        connect(target, id, g.column || '')
      }
      for (const r of model.rules ?? []) {
        const source = tables.get(r.table)
        if (!source || r.enabled === false) continue
        const id = 'rule_' + nodes.length
        nodes.push(shape('decision', id, r.label || r.column, ruleText(r)))
        connect(source, id, r.column)
      }
      for (const l of filtered) {
        const source = tables.get(l.table)
        if (!source) continue
        const id = 'api_' + nodes.length
        nodes.push({ ...shape('api', id, names.get(l.requestId) || l.requestId, l.path), requestId: l.requestId })
        connect(source, id, l.column + ' → ' + l.path)
      }
      const scene = arrange({ nodes, edges })
      if (!(await save())) return
      await createPage({
        ...scene,
        title:
          tr('语义血缘', 'Semantic lineage') +
          ' · ' +
          (focus || model.database || useApp.getState().connOf(model.connectionId)?.name || 'DB')
      })
      toast('success', tr('已创建可编辑的血缘快照', 'Created an editable lineage snapshot'))
      close()
    } catch (e) {
      fail(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="h-[480px] overflow-auto space-y-3 text-xs">
      <div className="flex items-center gap-2">
        <select className="field-sm" value={focus} onChange={(e) => setFocus(e.target.value)}>
          <option value="">{tr('全部已加载表', 'All loaded tables')}</option>
          {model.tables.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </select>
        <span>
          {scope.size} {tr('张表', 'tables')} · {relations.length} JOIN · {filtered.length} API
        </span>
        <Button
          className="ml-auto"
          variant="primary"
          data-sem-diagram
          size="sm"
          disabled={!scope.size || scope.size > 200}
          loading={busy}
          onClick={() => void create()}
        >
          {tr('保存并新建血缘图', 'Save & create lineage diagram')}
        </Button>
      </div>
      <p className="text-muted-foreground">
        {tr(
          '基于草稿新建本地图表，包含已配置的关联、术语、规则和接口字段。图表独立保存，不会自动更新。超过 200 张表请选择中心表。',
          'Creates a separate local snapshot from this draft, including relationships, terms, rules and API fields. Select a focus above 200 tables.'
        )}
      </p>
      {error && <p className="text-destructive">{error}</p>}
      {relations.map((r) => (
        <div className="rounded-md border border-border p-3" key={r.id}>
          {r.leftTable}.{r.leftColumns.join(',')} → {r.rightTable}.{r.rightColumns.join(',')} · {r.cardinality} {r.description}
        </div>
      ))}
      <strong className="block">{tr('在 API 响应区关联字段', 'Map fields from API responses')}</strong>
      {filtered.map((l) => (
        <div className="flex items-center gap-2 rounded-md bg-muted p-2" key={l.requestId + l.path}>
          <span>
            {l.table}.{l.column} → {names.get(l.requestId) || l.requestId} · {l.path}
          </span>
          <Button className="ml-auto" size="xs" onClick={() => patch({ apiLinks: links.filter((other) => other !== l) })}>
            {tr('移除', 'Remove')}
          </Button>
        </div>
      ))}
    </div>
  )
}
