import { AiAction, AiResultActions, AiChanges } from './AiAction'
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { dtoClass, dtoMetadata, generateDto, validClass, type JavaStyle } from '@shared/javaDto'
import type { TableStructure } from '@shared/types'
import { useAiStore } from '../store/aiStore'
import { useApp } from '../store/appStore'
import { api, copyText, errMsg } from '../lib/utils'
import { uiText } from '../lib/i18n'
import { Button, Input, Modal, Select } from './ui'
import { CodeEditor } from './CodeEditor'

export function JavaDtoModal({ table, close }: { table: TableStructure; close: () => void }) {
  const [name, setName] = useState(() => dtoClass(table.table))
  const [style, setStyle] = useState<JavaStyle>('JavaBean')
  const [code, setCode] = useState(() => generateDto(table, name, style))
  const [loading, setLoading] = useState(false)
  const [proposal, setProposal] = useState('')
  const [error, setError] = useState('')
  const providers = useAiStore(s => s.providers)
  const [providerId, setProvider] = useState(useAiStore.getState().providerId || '')
  const toast = useApp(s => s.toast)
  const preview = (nextName: string, nextStyle: JavaStyle) => {
    setProposal('')
    setName(nextName)
    setStyle(nextStyle)
    setError(validClass(nextName) ? '' : uiText('DTO.badName'))
    if (validClass(nextName)) setCode(generateDto(table, nextName, nextStyle))
  }
  const generate = async () => {
    setError('')
    setLoading(true)
    try {
      const result = await api.ai.skill({ skill: 'java-dto', providerId: providerId || undefined,
        skillParams: dtoMetadata(table, name, style), messages: [] })
      if (!result.ok) throw new Error(result.error)
      const java = String(result.data?.java || '')
      const declaration = /\b(class|record)\s+([\p{L}\p{N}_$]+)/u.exec(java)
      if (declaration?.[2] !== name || declaration[1] !== (style === 'Record' ? 'record' : 'class') || !java.includes('{') || !java.includes('}')) {
        throw new Error(uiText('DTO.invalid'))
      }
      setProposal(java)
    } catch (e) { setError(errMsg(e)) } finally { setLoading(false) }
  }
  return <Modal open title={uiText('DTO.title') + ' · ' + table.table} onClose={close} width={820}
    footer={proposal ? <>
      <Button variant="ghost" disabled={loading} onClick={() => setProposal('')}>{uiText('Common.Cancel')}</Button>
      <AiResultActions busy={loading} text={proposal} retry={generate} apply={() => { setCode(proposal); setProposal('') }} />
    </> : <>
      <Button disabled={loading || !validClass(name)} onClick={() => preview(name, style)}>{uiText('DTO.local')}</Button>
      <AiAction data-dto-ai loading={loading} disabled={!validClass(name)} onClick={() => void generate()}>{uiText('DTO.generate')}</AiAction>
      <Button variant="primary" disabled={!code || !validClass(name)} icon={<Copy size={14} />} onClick={async () => {
        try { await copyText(code); toast('success', uiText('DTO.copied')) } catch (e) { toast('error', errMsg(e)) }
      }}>{uiText('DTO.copy')}</Button>
    </>}>
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Input aria-label={uiText('DTO.name')} mono disabled={loading} value={name} onChange={e => preview(e.target.value, style)} />
        <Select aria-label={uiText('DTO.style')} disabled={loading} value={style} onChange={e => preview(name, e.target.value as JavaStyle)}>
          <option>JavaBean</option><option>Lombok</option><option value="Record">Record · Java 16+</option>
        </Select>
        <Select aria-label={uiText('DTO.model')} disabled={loading} value={providerId} onChange={e => setProvider(e.target.value)}>
          <option value="">{uiText('DTO.model')}</option>
          {providers.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
        </Select>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{uiText('DTO.hint')}</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {proposal && <AiChanges before={code} after={proposal} />}
      <div data-dto-preview className="overflow-hidden rounded-lg border border-border">
        <CodeEditor fontScope="file" language="java" value={code} height="45vh" readOnly={loading || !!proposal} onChange={setCode} />
      </div>
    </div>
  </Modal>
}
