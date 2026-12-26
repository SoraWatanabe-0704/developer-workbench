import { useMemo, useState, useEffect } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { DbDialect, SemanticModel, SemanticRule } from '@shared/types'
import { reviewSql, ruleText, type Review } from '@shared/semantic/review'
import { inferRules } from '@shared/semantic/model'
import { Button } from '../../components/ui'
import { tr } from '../../lib/dbText'
import { api, uid, errMsg } from '../../lib/utils'

export function Findings({ review }: { review: Review }) {
  const labels = {
    missing: tr('缺少预期过滤', 'Expected filter missing'),
    join: tr('关联键不匹配', 'Join key mismatch'),
    unknown: tr('缺少定义', 'Definition unavailable'),
    unsupported: tr('未完整校验', 'Review incomplete'),
    fanout: tr('汇总可能重复', 'Possible double counting'),
    enum: tr('未知枚举值', 'Unknown enum value')
  }
  return (
    <div className="space-y-1.5 text-xs" data-sem-findings>
      {review.issues.map(({ kind, detail }, i) => (
        <div key={i} className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 break-words">
          <strong className="mr-2 text-amber-600">{labels[kind]}</strong>
          {detail}
        </div>
      ))}
      {!review.issues.length && (
        <p className="rounded-md bg-muted p-2">
          {review.rules.length ? tr('已匹配指定过滤', 'Expected filters matched') : tr('没有适用过滤规则', 'No applicable filter rules')}
        </p>
      )}
      {review.rules.map((r, i) => (
        <p key={i} className="font-mono text-muted-foreground">
          {r}
        </p>
      ))}
    </div>
  )
}

export function GeneratedReview({
  sql,
  id,
  database,
  dialect,
  version
}: {
  sql: string
  id: string
  database?: string
  dialect: DbDialect
  version?: number
}) {
  const [review, set] = useState<Review>()
  const [error, fail] = useState('')
  useEffect(() => {
    let live = true
    set(undefined)
    fail('')
    api.db
      .semanticGet(id, database)
      .then((m) => {
        if (!live) return
        if (m.updatedAt !== version) fail(tr('定义已变更，请重新生成', 'Definitions changed. Regenerate to review.'))
        else set(reviewSql(sql, dialect, m))
      })
      .catch((e) => {
        if (live) fail(errMsg(e))
      })
    return () => {
      live = false
    }
  }, [sql, id, database, dialect, version])
  return (
    <div className="space-y-2 border-t border-border p-3 text-xs">
      <strong>{tr('语义检查', 'Semantic review')}</strong>
      {error || (review && <Findings review={review} />)}
    </div>
  )
}

export function Rules({
  model,
  patch,
  initial,
  onSql,
  dialect,
  selected
}: {
  model: SemanticModel
  patch: (p: Partial<SemanticModel>) => void
  initial: string
  onSql: (text: string) => void
  dialect: DbDialect
  selected: string
}) {
  const sql = initial
  const [table, setTable] = useState(selected || model.tables[0]?.name || '')
  const active = model.tables.find((t) => t.name === table)
  const rules = model.rules ?? []
  const change = (index: number, p: Partial<SemanticRule>) => patch({ rules: rules.map((r, i) => (i === index ? { ...r, ...p } : r)) })
  const review = useMemo(() => (sql.trim() ? reviewSql(sql, dialect, model) : null), [sql, model, dialect])
  const add = (r: SemanticRule) => patch({ rules: [{ ...r, id: uid('rule_') }, ...rules] })
  const inferred = active ? inferRules(active).filter((c) => !rules.some((r) => r.table === c.table && r.column === c.column)) : []
  const kinds = { equals: tr('固定值', 'Equals'), parameter: tr('命名参数', 'Parameter'), null: 'IS NULL', notNull: 'IS NOT NULL' }
  return (
    <div className="grid h-[480px] min-h-0 grid-cols-2 gap-3 text-xs">
      <div className="space-y-3 overflow-auto pr-1">
        <div className="flex items-center gap-2">
          <strong>{tr('业务过滤规则', 'Business filters')}</strong>
          <select className="field-sm ml-auto max-w-[40%]" value={table} onChange={(e) => setTable(e.target.value)}>
            {model.tables.map((t) => (
              <option key={t.name}>{t.name}</option>
            ))}
          </select>
          <Button
            size="xs"
            data-sem-add-rule
            disabled={!active?.columns.length}
            icon={<Plus size={12} />}
            onClick={() => add({ table, id: '', column: active!.columns[0].name, kind: 'equals', value: '', label: '' })}
          >
            {tr('新增', 'Add')}
          </Button>
        </div>
        <p className="text-muted-foreground">
          {tr(
            '规则用于生成提示和本地检查。租户隔离仍应由数据库强制执行。',
            'Rules guide generation and local checks. Enforce tenant isolation in your database.'
          )}
        </p>
        {inferred.map((r) => (
          <button
            key={r.id}
            className="block rounded border border-dashed border-primary/40 px-2 py-1.5 text-primary"
            onClick={() => add(r)}
          >
            + {tr('候选', 'Suggestion')} · {ruleText(r)}
          </button>
        ))}
        {rules.map((r, i) => (
          <div key={r.id} className="space-y-2 rounded-lg border border-border bg-panel p-2.5">
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={r.enabled !== false} onChange={(e) => change(i, { enabled: e.target.checked })} />
              <strong>{r.table}</strong>
              <input
                className="field-sm min-w-0 flex-1"
                placeholder={tr('规则说明', 'Rule label')}
                value={r.label}
                onChange={(e) => change(i, { label: e.target.value })}
              />
              <button title={tr('删除', 'Delete')} onClick={() => patch({ rules: rules.filter((x) => x.id !== r.id) })}>
                <Trash2 size={14} />
              </button>
            </div>
            <div className="flex gap-2">
              <select className="field-sm min-w-0 flex-1" value={r.column} onChange={(e) => change(i, { column: e.target.value })}>
                {[...new Set([r.column, ...(model.tables.find((t) => t.name === r.table)?.columns.map((c) => c.name) ?? [])])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                className="field-sm"
                value={r.kind}
                onChange={(e) => change(i, { kind: e.target.value as SemanticRule['kind'], value: '' })}
              >
                {Object.entries(kinds).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              {['equals', 'parameter'].includes(r.kind) && (
                <input
                  className="field-sm min-w-0 flex-1"
                  placeholder={r.kind === 'parameter' ? r.column : tr('值', 'Value')}
                  value={r.value}
                  onChange={(e) => change(i, { value: e.target.value })}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-2 overflow-auto rounded-lg border border-border bg-panel/50 p-3">
        <strong>{tr('本地校验与修正反馈', 'Local review & feedback')}</strong>
        <textarea
          data-sem-sql
          className="field h-32 w-full resize-y font-mono text-xs"
          value={sql}
          onChange={(e) => onSql(e.target.value)}
          placeholder={tr('粘贴一条 SQL，不会执行或上传', 'Paste one SQL statement. No execution or upload.')}
        />
        <p className="text-muted-foreground">
          {tr(
            '仅检查简单 WHERE 等值、空值、命名参数及 JOIN ON 等值条件。',
            'Checks simple WHERE equality, null tests, named parameters and JOIN ON equality.'
          )}
        </p>
        {review && <Findings review={review} />}
        {review && (!!review.candidates.length || !!review.joins.length) && (
          <p>
            {tr('从 SQL 提取候选。只采纳可复用的条件，避免保存敏感值。', 'Only adopt reusable conditions. Avoid saving sensitive values.')}
          </p>
        )}
        {review?.candidates.map((r, i) => (
          <button data-sem-adopt key={i} className="block break-all text-left text-primary" onClick={() => add(r)}>
            + {ruleText(r)}
          </button>
        ))}
        {review?.joins.map((r, i) => (
          <button
            key={i}
            className="block text-primary"
            onClick={() => patch({ relations: [...model.relations, { ...r, id: uid('join_') }] })}
          >
            + {r.leftTable}.{r.leftColumns.join(',')} → {r.rightTable}.{r.rightColumns.join(',')}
          </button>
        ))}
      </div>
    </div>
  )
}
