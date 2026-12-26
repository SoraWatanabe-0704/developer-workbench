import { uiText } from '../../lib/i18n'
import { X } from 'lucide-react'
import type { KeyValueItem } from '@shared/types'
import { newKV, isSecretName } from './requestConfig'

// ------------------------------ KeyValue 表格 ------------------------------

interface KVEditorProps {
  items: KeyValueItem[]
  onChange: (items: KeyValueItem[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
  maskSecret?: boolean
}
export function KVEditor({ items, onChange, keyPlaceholder = 'Key', valuePlaceholder = 'Value', maskSecret = false }: KVEditorProps): React.JSX.Element {
  const update = (id: string, patch: Partial<KeyValueItem>): void => {
    const next = items.map((it) => (it.id === id ? { ...it, ...patch } : it))
    // 末行有输入时自动追加空行
    const last = next[next.length - 1]
    if (last && (last.key || last.value)) next.push(newKV())
    onChange(next)
  }
  const remove = (id: string): void => {
    const next = items.filter((it) => it.id !== id)
    onChange(next.length ? next : [newKV()])
  }
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <table className="w-full table-fixed text-[12.5px]">
        <thead className="bg-panel text-[11px] text-muted-foreground">
          <tr>
            <th className="w-[34px] px-2 py-1.5"></th>
            <th className="w-[32%] px-2 py-1.5 text-left font-medium">{keyPlaceholder}</th>
            <th className="px-2 py-1.5 text-left font-medium">{valuePlaceholder}</th>
            <th className="w-[34px] px-1 py-1.5"></th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id} className="border-t border-border">
              <td className="px-2 py-1 text-center">
                <input type="checkbox" checked={it.enabled} onChange={(e) => update(it.id, { enabled: e.target.checked })} className="accent-[var(--primary)]" />
              </td>
              <td className="px-1 py-1">
                <input className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60" placeholder={keyPlaceholder} value={it.key} onChange={(e) => update(it.id, { key: e.target.value })} />
              </td>
              <td className="px-1 py-1">
                <input
                  type={maskSecret && isSecretName(it.key) && !it.secret ? 'password' : 'text'}
                  className="h-6 w-full rounded px-1.5 font-mono text-[12px] outline-none focus:bg-muted/60"
                  placeholder={valuePlaceholder}
                  value={it.value}
                  onChange={(e) => update(it.id, { value: e.target.value })}
                />
              </td>
              <td className="px-1 py-1 text-center">
                <button className="text-muted-foreground hover:text-destructive" title={uiText('ApiClient.DeleteRow')} onClick={() => remove(it.id)}>
                  <X size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ------------------------------ 主体 ------------------------------
