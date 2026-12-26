import { useState } from 'react'
import { tr } from '../../lib/sqlInsight'
import { useApp } from '../../store/appStore'
import { Button, Checkbox, Input, Modal, Select } from '../../components/ui'
import { read, store } from './drafts'

export function SqlParams({
  names,
  scope,
  close,
  submit
}: {
  names: string[]
  scope: string
  close: () => void
  submit: (values: Record<string, string | number | null>) => void
}) {
  const key = 'db.parameters.' + JSON.stringify([scope, names])
  const [saved] = useState<Record<string, { type: string; value: string }>>(() => read(key, {}))
  const [remember, setRemember] = useState(Object.keys(saved).length > 0)
  const [fields, setFields] = useState(() =>
    Object.fromEntries(names.map((n) => [n, Object.hasOwn(saved, n) ? saved[n] : { type: 'text', value: '' }]))
  )
  return (
    <Modal
      open
      onClose={close}
      title={tr('绑定查询参数', 'Bind parameters')}
      footer={
        <Button
          variant="primary"
          onClick={() => {
            const entries = names.map((k) => {
              const { value, type } = fields[k]
              return [k, type === 'null' ? null : type === 'number' ? Number(value) : value] as const
            })
            if (entries.some(([k, v]) => typeof v === 'number' && (!fields[k].value.trim() || !Number.isFinite(v))))
              return useApp.getState().toast('error', tr('请输入数字', 'Number required'))
            store(key, remember ? fields : {})
            submit(Object.fromEntries(entries))
          }}
        >
          {tr('继续执行', 'Continue')}
        </Button>
      }
    >
      <div className="space-y-3">
        {names.map((n) => (
          <div key={n} className="grid grid-cols-[1fr_100px_2fr] items-center gap-2 text-xs">
            <span className="truncate font-mono">:{n}</span>
            <Select value={fields[n].type} onChange={(e) => setFields({ ...fields, [n]: { ...fields[n], type: e.target.value } })}>
              <option>text</option>
              <option>number</option>
              <option>null</option>
            </Select>
            <Input
              disabled={fields[n].type === 'null'}
              value={fields[n].value}
              onChange={(e) => setFields({ ...fields, [n]: { ...fields[n], value: e.target.value } })}
            />
          </div>
        ))}
        <Checkbox checked={remember} onChange={setRemember} label={tr('在本机明文记住参数', 'Remember values on this device in plain text')} />
      </div>
    </Modal>
  )
}
