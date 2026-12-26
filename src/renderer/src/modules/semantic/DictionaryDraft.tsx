import { useState } from 'react'
import type { SemanticTable } from '@shared/types'
import { applyDictionary, dictionaryInput } from '@shared/semantic/model'
import { tr } from '../../lib/dbText'
import { api, errMsg } from '../../lib/utils'
import { AiAction } from '../../components/AiAction'
import { Button } from '../../components/ui'

export function DictionaryDraft({ table, apply }: { table: SemanticTable; apply: (t: SemanticTable) => void }) {
  const [busy, setBusy] = useState(false)
  const [review, show] = useState(false)
  const [text, setText] = useState('')
  const [error, fail] = useState('')
  if (table.enabled === false || !table.columns.some((c) => c.enabled !== false)) return null
  const input = dictionaryInput(table)
  const generate = async () => {
    setBusy(true)
    fail('')
    setText('')
    try {
      const res = await api.ai.skill({ skill: 'semantic-draft', messages: [], skillParams: input })
      if (!res.ok) throw Error(res.error)
      applyDictionary(table, res.text)
      setText(res.text)
    } catch (e) {
      fail(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  if (!review)
    return (
      <Button data-sem-draft size="xs" variant="outline" onClick={() => show(true)}>
        {tr('AI 词典草稿', 'AI dictionary draft')}
      </Button>
    )
  return (
    <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs">
      <p>
        {tr(
          '仅发送当前表名与可共享字段名、类型，最多 120 列。采纳后只填空白项，保存后生效。',
          'Send only this table name and up to 120 shared column names and types. Fills blanks only. Save to publish.'
        )}
      </p>
      <details>
        <summary className="cursor-pointer">
          {tr('查看发送内容', 'Inspect payload')} · {input.columns.length}
        </summary>
        <pre className="max-h-36 overflow-auto">{JSON.stringify(input, null, 2)}</pre>
      </details>
      {text && <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words">{text}</pre>}
      {error && <p className="text-destructive">{error}</p>}
      <div className="flex gap-2">
        <AiAction data-sem-generate size="xs" variant="primary" loading={busy} onClick={() => void generate()}>
          {tr('确认发送', 'Confirm & send')}
        </AiAction>
        {text && (
          <Button
            data-sem-accept
            size="xs"
            onClick={() => {
              apply(applyDictionary(table, text))
              show(false)
              setText('')
            }}
          >
            {tr('填入草稿', 'Fill draft')}
          </Button>
        )}
        <Button
          size="xs"
          onClick={() => {
            show(false)
            setText('')
          }}
        >
          {tr('关闭', 'Close')}
        </Button>
      </div>
    </div>
  )
}
