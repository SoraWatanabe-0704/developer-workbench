import { Spinner } from '../components/ui'
import { AiResultActions } from '../components/AiAction'
import { useState } from 'react'
import { type Page } from '@shared/diagram'
import { mask } from '@shared/studio'
import { api, errMsg } from '../lib/utils'
import { tr as t } from '../lib/dbText'
import { download } from '../studio/state'
import { useAiStore } from '../store/aiStore'
import { useApp } from '../store/appStore'
import { compose, ddl, generate, java } from './generate'

const examples = {
  compose: 'services:\n  api:\n    image: app:1.0\n    depends_on: [db]\n  db:\n    image: postgres:16',
  ddl: 'CREATE TABLE users(id BIGINT PRIMARY KEY, name VARCHAR(80));\nCREATE TABLE orders(id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(id));',
  java: 'class Order {\n  private Long id;\n  private User customer;\n}\nrecord User(Long id, String name) {}',
  generate: '',
  review: '',
  docs: ''
}
type Mode = keyof typeof examples
export function Assistant({ p, apply, close }: { p: Page; apply: (doc: Partial<Page>) => void; close: () => void }) {
  const [mode, set] = useState<Mode>('generate'),
    [inputs, update] = useState(examples)
  const [message, fail] = useState(''),
    [result, show] = useState(''),
    [busy, wait] = useState(false)
  const local = mode === 'java' || mode === 'compose' || mode === 'ddl'
  const providers = useAiStore((s) => s.providers)
  const [providerId, choose] = useState('')
  const content = mask(
    JSON.stringify({
      language: t('中文', 'English'),
      request: inputs[mode],
      ...(mode === 'generate'
        ? {}
        : p.mode === 'mermaid'
          ? { source: p.source }
          : {
              nodes: p.nodes.map(({ id, title, kind }) => ({ id, title, kind })),
              edges: p.edges.map(({ from, to, title }) => ({ from, to, title }))
            })
    })
  )
  const run = async () => {
    wait(true)
    fail('')
    show('')
    try {
      let drawing
      if (mode === 'compose' || mode === 'ddl' || mode === 'java') drawing = { compose, ddl, java }[mode](inputs[mode])
      else {
        if (content.length > 50000) throw Error('Input too long')
        if (!(await useApp.getState().confirm({ title: t('确认发送给 AI 的内容', 'Review content sent to AI'), details: [content] })))
          return
        const res = await api.ai.skill({
          skill: 'diagram',
          messages: [],
          providerId: providerId || undefined,
          skillParams: { task: mode, content }
        })
        if (!res.ok) throw Error(res.error)
        if (mode !== 'generate') {
          show(res.text)
          return
        }
        const data = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1))
        if (!Array.isArray(data.nodes) || data.nodes.length > 80 || !Array.isArray(data.edges) || data.edges.length > 250)
          throw Error('Invalid AI diagram')
        drawing = generate(data)
      }
      apply({ ...drawing, title: local ? mode.toUpperCase() : 'AI · ' + inputs[mode].slice(0, 32), mode: 'canvas' })
      close()
    } catch (e) {
      fail(errMsg(e))
    } finally {
      wait(false)
    }
  }
  return (
    <div className="dg-shade">
      <section className="dg-dialog" role="dialog" aria-label="Diagram generator">
        <div className="dg-row">
          <strong className="grow">{t('生成与分析', 'Generate & analyze')}</strong>
          <button onClick={close} disabled={busy}>
            ×
          </button>
        </div>
        <div className="dg-row">
          {(Object.keys(examples) as Mode[]).reverse().map((k) => (
            <button
              disabled={busy}
              data-gen={k}
              key={k}
              data-on={mode === k}
              onClick={() => {
                set(k)
                show('')
                fail('')
              }}
            >
              {
                {
                  compose: 'Compose',
                  ddl: 'SQL DDL',
                  java: 'Java',
                  generate: t('AI 绘图', 'AI diagram'),
                  review: t('架构分析', 'Review'),
                  docs: t('技术文档', 'Docs')
                }[k]
              }
            </button>
          ))}
        </div>
        <p>
          {local
            ? t('本地解析常见声明，不会执行代码或上传内容。', 'Common declarations only. No execution or upload.')
            : t(
                '使用已配置的模型。发送前可核对请求，分析仅附节点与连线名称或 Mermaid 源码。',
                'Review the prompt and diagram labels or Mermaid source before sending.'
              )}
        </p>
        {!local && (
          <select value={providerId} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('默认模型', 'Default model')}</option>
            {providers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        <textarea
          rows={local ? 10 : 4}
          value={inputs[mode]}
          onChange={(e) => update({ ...inputs, [mode]: e.target.value })}
          placeholder={
            mode === 'generate'
              ? t('描述系统或流程，例如含网关、缓存和订单服务的电商系统', 'Describe a system or workflow')
              : t('补充要求（可选）', 'Additional instructions (optional)')
          }
        />
        {message && <p className="text-destructive">{message}</p>}
        {result && (
          <>
            <pre>{result}</pre>
            <AiResultActions text={result} />
            <button onClick={() => download(p.title + '.md', result)}>Markdown ↓</button>
          </>
        )}
        <button
          className="primary"
          data-run-gen
          disabled={busy || ((local || mode === 'generate') && !inputs[mode].trim())}
          onClick={() => void run()}
        >
          {busy ? <Spinner /> : local ? t('生成可编辑图表', 'Generate diagram') : t('预览并发送', 'Review & send')}
        </button>
      </section>
    </div>
  )
}
