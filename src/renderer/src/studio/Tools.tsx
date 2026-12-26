import { AiAction } from '../components/AiAction'
import { uiText as aiText } from '../lib/i18n'
import { useMemo, useState, useEffect, useRef } from 'react'
import { isLosslessNumber, parse } from 'lossless-json'
import QRCode from 'qrcode'
import type { WorkspaceTab } from '@shared/types'
import { mask } from '@shared/studio'
import { api } from '../lib/utils'
import { tr } from '../lib/dbText'
import { useApp } from '../store/appStore'
import { read, json, toolNames } from './transforms'
import { useDraft, useField, aiDraft, download, error, pretty, run, save, studio, useStudio } from './state'
import Runner from './worker?worker'
function tree(v: unknown, path: string, q: string, level = 0): React.ReactNode {
  const leaf = typeof v !== 'object' || v === null || isLosslessNumber(v)
  const label = leaf ? json(v) : Array.isArray(v) ? 'Array · ' + v.length : 'Object'
  const line = (
    <>
      <button
        title="Copy JSONPath"
        onClick={(e) => {
          e.preventDefault()
          void navigator.clipboard.writeText(path)
        }}
      >
        {path}
      </button>{' '}
      <small>{isLosslessNumber(v) ? 'number' : typeof v}</small> {label}
    </>
  )
  if (leaf) return (path + label).toLowerCase().includes(q.toLowerCase()) ? <div key={path}>{line}</div> : null
  if (level > 20) return '…'
  const nodes = Object.entries(v as object)
    .slice(0, 250)
    .map(([k, x]) => tree(x, path + '[' + (Array.isArray(v) ? k : JSON.stringify(k)) + ']', q, level + 1))
    .filter(Boolean)
  if (!nodes.length && q && !path.toLowerCase().includes(q.toLowerCase())) return null
  return (
    <details key={path} open={level < 1 || !!q}>
      <summary>{line}</summary>
      <div className="ml-4 border-l pl-3">{nodes}</div>
      {Object.keys(v as object).length > 250 && '…'}
    </details>
  )
}
function Viewer({ out, plain, compare = true }: { out: string; plain: boolean; compare?: boolean }) {
  const [mode, setMode] = useState('Code'),
    [q, query] = useState('')
  const data = useMemo(() => {
    try {
      if (plain || out.length > 120000) return null
      return read(out)
    } catch {
      return null
    }
  }, [out, plain])
  const rows = (Array.isArray(data) ? data : [data]).slice(0, 200)
  const keys = [...new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))].slice(0, 50)
  return (
    <>
      <div className="row">
        {!plain &&
          data !== null &&
          out.length <= 120000 &&
          ['Code', 'Tree', 'Table'].map((x) => (
            <button aria-pressed={x === mode} key={x} onClick={() => setMode(x)}>
              {x}
            </button>
          ))}
        <input value={q} placeholder={tr('筛选结果', 'Filter')} onChange={(e) => query(e.target.value)} />
        <button onClick={() => void navigator.clipboard.writeText(out)}>{tr('复制', 'Copy')}</button>
        <button onClick={() => download('output.txt', out)}>↓</button>
        {compare && (
          <button disabled={!out} onClick={() => studio('compare', out)}>
            Diff
          </button>
        )}
        <AiAction size="xs" onClick={() => aiDraft(out)}>
          {aiText('AI.ask')}
        </AiAction>
      </div>
      {plain || data === null || mode === 'Code' || out.length > 120000 ? (
        <pre>
          {out
            .split('\n')
            .filter((s) => s.toLowerCase().includes(q.toLowerCase()))
            .join('\n')}
        </pre>
      ) : mode === 'Tree' ? (
        <div className="tree">{tree(data, '$', q)}</div>
      ) : (
        <div className="overflow-auto">
          <table>
            <thead>
              <tr>
                {keys.map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((r) => json(r).includes(q))
                .map((r, i) => (
                  <tr key={i}>
                    {keys.map((k) => (
                      <td key={k}>{json(r?.[k])}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
export function Tools({ tab }: { tab: WorkspaceTab }) {
  const diff = tab.params.path === 'compare'
  const library = useStudio((s) => s.library)
  const draft = useDraft(tab)
  const [kind, select] = useState(diff ? 'diff' : tab.params.title || 'JSON')
  const [text, set] = useField('text', draft?.text ?? ''),
    [opt, option] = useField('opt', diff ? (draft?.right ?? '') : ''),
    [out, result] = useField('result', ''),
    [qr, setQR] = useField('qr', '')
  const [msg, fail] = useState(''),
    [busy, wait] = useState(false),
    [q, search] = useState('')
  const [hide, toggle] = useState(library.mask)
  const fav = library.favorites.includes(kind)
  const worker = useRef<Worker>()
  const matches = toolNames.filter((k) => k.toLowerCase().includes(q.trim().toLowerCase()))
  useEffect(() => () => worker.current?.terminate(), [])
  const execute = async () => {
    wait(true)
    fail('')
    setQR('')
    result('')
    try {
      if (!diff) void save((l) => ({ recent: [kind, ...l.recent.filter((x) => x !== kind)].slice(0, 6) }))
      if (kind === 'QR') setQR(await QRCode.toDataURL(text, { width: 300 }))
      else if (kind === 'DNS') result(pretty(await run({ type: 'dns', target: text.trim() })))
      else if (kind === 'Local port') {
        if (!Number.isInteger(+text) || +text < 1 || +text > 65535) throw Error('1 – 65535')
        result((await api.ssh.forwardCheck(+text)) ? 'Available' : 'In use')
      } else
        await new Promise<void>((resolve, reject) => {
          const w = (worker.current = new Runner())
          const timeout = setTimeout(() => {
            w.terminate()
            reject(Error('计算超时'))
          }, 5000)
          w.onmessage = (e) => {
            clearTimeout(timeout)
            w.terminate()
            if (e.data.error) reject(Error(e.data.error))
            else {
              result(e.data.value)
              resolve()
            }
          }
          w.onerror = (e) => {
            clearTimeout(timeout)
            w.terminate()
            reject(Error(e.message))
          }
          w.postMessage([kind, text, opt])
        })
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }
  const change = (s: string) => {
    search('')
    select(s)
    result('')
    option('')
    setQR('')
    fail('')
    useApp.getState().updateTabParams(tab.id, { title: s })
  }
  return (
    <>
      {!diff && (
        <div className="row">
          <input
            placeholder={tr('查找转换器', 'Find converter')}
            value={q}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches[0]) {
                change(matches[0])
                search('')
              }
            }}
            onChange={(e) => search(e.target.value)}
          />
          <select disabled={busy} aria-label={tr('格式与转换', 'Converters')} value={kind} onChange={(e) => change(e.target.value)}>
            {toolNames
              .filter((x) => x === kind || x.toLowerCase().includes(q.toLowerCase()))
              .map((k) => (
                <option key={k}>{k}</option>
              ))}
          </select>
          <button
            title={tr('收藏', 'Favorite')}
            aria-pressed={fav}
            onClick={() => void save((l) => ({ favorites: fav ? l.favorites.filter((x) => x !== kind) : [...l.favorites, kind] }))}
          >
            {fav ? '★' : '☆'}
          </button>
          {(q ? matches : [...new Set([...library.favorites, ...library.recent, 'JSON', 'SQL', 'Base64', 'JWT', 'Time', 'Cron'])])
            .filter((k) => k !== kind && toolNames.includes(k))
            .slice(0, 6)
            .map((k) => (
              <button
                key={k}
                aria-pressed={k === kind}
                disabled={busy}
                onClick={() => {
                  change(k)
                  search('')
                }}
              >
                {k}
              </button>
            ))}
        </div>
      )}
      <div className="row">
        {!diff && ['Regex', 'JSON', 'Time', 'Cron'].includes(kind) && (
          <input
            value={opt}
            onChange={(e) => option(e.target.value)}
            placeholder={kind === 'JSON' ? 'JSONPath  ·  $.items[*]' : kind === 'Regex' ? 'Regex' : 'Asia/Shanghai'}
          />
        )}
        <button className="action" disabled={busy} onClick={() => void execute()}>
          {busy ? '…' : tr('运行', 'Run')}
        </button>
        {kind === 'JSON' && (
          <button
            onClick={() => {
              try {
                set(
                  json(
                    parse(text, (_, v) => {
                      if (typeof v === 'string' && /^\s*[\[{]/.test(v))
                        try {
                          return read(v)
                        } catch {}
                      return v
                    })
                  )
                )
              } catch (e) {
                error(e)
              }
            }}
          >
            {tr('展开嵌套字符串', 'Expand JSON strings')}
          </button>
        )}
        <button onClick={() => toggle(!hide)}>{hide ? tr('显示原文', 'Reveal') : tr('脱敏', 'Mask')}</button>
        <button
          onClick={() => {
            set(out)
            result('')
          }}
          disabled={!out}
        >
          ↶ {tr('作为输入', 'Reuse')}
        </button>
        <button onClick={() => studio('clips', text)}>{tr('存为片段', 'Snippet')}</button>
        <label className="inline-flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={library.mask}
            onChange={(e) => {
              const value = e.target.checked
              toggle(value)
              void save(() => ({ mask: value })).catch(error)
            }}
          />
          {tr('默认脱敏', 'Mask by default')}
        </label>
        {diff && (
          <button
            onClick={() => {
              set(opt)
              option(text)
              result('')
            }}
          >
            ⇄
          </button>
        )}
      </div>
      <div className="pair">
        <textarea
          spellCheck={false}
          placeholder={
            diff
              ? 'A'
              : kind === 'Cron'
                ? '*/5 * * * *'
                : kind === 'CIDR'
                  ? '192.168.1.0/24'
                  : tr('粘贴输入 · 仅 DNS 会查询外部地址', 'Paste input · only DNS contacts a resolver')
          }
          value={text}
          onChange={(e) => set(e.target.value)}
        />
        {diff ? (
          <textarea placeholder="B" value={opt} onChange={(e) => option(e.target.value)} />
        ) : (
          <section>{qr ? <img src={qr} /> : <Viewer out={hide ? mask(out) : out} plain={kind !== 'JSON'} />}</section>
        )}
      </div>
      {diff && <Viewer out={hide ? mask(out) : out} plain compare={false} />}
      {msg && <pre className="text-destructive">{msg}</pre>}
    </>
  )
}
