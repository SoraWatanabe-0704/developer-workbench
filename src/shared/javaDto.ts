import type { TableStructure } from './types'

const reserved = new Set(('abstract assert boolean break byte case catch char class const continue default do double else enum ' +
  'extends final finally float for goto if implements import instanceof int interface long native new package private ' +
  'protected public return short static strictfp super switch synchronized this throw throws transient try void ' +
  'volatile while true false null _ record sealed permits var yield hashCode toString clone finalize getClass notify notifyAll wait').split(' '))

export type JavaStyle = 'JavaBean' | 'Lombok' | 'Record'
export const validClass = (name: string) => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name) && !reserved.has(name)
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function identifier(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(s => s === s.toUpperCase() ? s.toLowerCase() : s)
  const camel = words.map((s, i) => i ? capital(s) : s.charAt(0).toLowerCase() + s.slice(1)).join('') || 'field'
  if (/^\p{N}/u.test(camel)) return 'field' + camel
  return reserved.has(camel) ? camel + 'Value' : camel
}

export const dtoClass = (table: string) => capital(identifier(table)) + 'DTO'

export function javaType(type: string): string {
  const t = type.toLowerCase().trim()
  if (t.endsWith('[]')) return javaType(t.slice(0, -2)) + '[]'
  if (/^(bool(?:ean)?\b|bit(?:\(1\))?$|tinyint\(1\))/.test(t)) return 'Boolean'
  if (/^(bigint|int8\b|bigserial)/.test(t)) return t.includes('unsigned') ? 'BigInteger' : 'Long'
  if (/^(int(eger|2|4)?|smallint|tinyint|mediumint|serial|smallserial)\b/.test(t)) return t.includes('unsigned') ? 'Long' : 'Integer'
  if (/^(numeric|decimal|number|money)/.test(t)) return 'BigDecimal'
  if (/^(double|float|real)/.test(t)) return 'Double'
  if (/^(timestamp|datetime)/.test(t)) return /with time zone|timestamptz|datetimeoffset/.test(t) ? 'OffsetDateTime' : 'LocalDateTime'
  if (t === 'date') return 'LocalDate'
  if (/^(time\b|timetz\b)/.test(t)) return /with time zone|timetz/.test(t) ? 'OffsetTime' : 'LocalTime'
  if (/^(bit\b|binary|varbinary|bytea|.*blob|raw\b)/.test(t)) return 'byte[]'
  if (/^(uuid|uniqueidentifier)/.test(t)) return 'UUID'
  return 'String'
}

export function dtoMetadata(st: TableStructure, className: string, style: JavaStyle) {
  return { table: st.table, className, style, columns: st.columns.map(({ name, dataType, nullable }) => ({ name, dataType, nullable })) }
}

export function generateDto(st: TableStructure, name: string, style: JavaStyle): string {
  if (!validClass(name)) throw new Error('Invalid Java class name')
  const used = new Set<string>()
  const imports = new Set<string>()
  const fields = st.columns.map(c => {
    const base = identifier(c.name)
    let key = base
    for (let n = 2; used.has(capital(key)); n++) key = base + n
    used.add(capital(key))
    const type = javaType(c.dataType)
    const simple = type.replace(/\[\]/g, '')
    if (simple.startsWith('Big')) imports.add('java.math.' + simple)
    if (/Date|Time/.test(simple)) imports.add('java.time.' + simple)
    if (simple === 'UUID') imports.add('java.util.UUID')
    return { key, type }
  })
  if (style === 'Lombok') imports.add('lombok.Data')
  const lines = [...imports].sort().map(i => 'import ' + i + ';')
  if (lines.length) lines.push('')
  if (style === 'Record') {
    lines.push('public record ' + name + '(', fields.map(f => '    ' + f.type + ' ' + f.key).join(',\n'), ') {}')
  } else {
    if (style === 'Lombok') lines.push('@Data')
    lines.push('public class ' + name + ' {', ...fields.map(f => '    private ' + f.type + ' ' + f.key + ';'))
    if (style === 'JavaBean') for (const { key, type } of fields) {
      lines.push('', '    public ' + type + ' get' + capital(key) + '() { return ' + key + '; }',
        '    public void set' + capital(key) + '(' + type + ' ' + key + ') { this.' + key + ' = ' + key + '; }')
    }
    lines.push('}')
  }
  return lines.join('\n')
}
