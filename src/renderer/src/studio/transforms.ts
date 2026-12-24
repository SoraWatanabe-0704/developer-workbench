import { parse, stringify, isLosslessNumber } from 'lossless-json'
import { parse as yaml, stringify as toYaml } from 'yaml'
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser'
import Papa from 'papaparse'
import { format } from 'sql-formatter'
import { ulid } from 'ulid'
import { JSONPath } from 'jsonpath-plus'
import { CronExpressionParser } from 'cron-parser'
import { diffLines } from 'diff'
export const toolNames = [
  'JSON',
  'JSON → Java',
  'JSON → TS',
  'JSON → YAML',
  'YAML → JSON',
  'JSON → XML',
  'XML → JSON',
  'JSON → CSV',
  'CSV → JSON',
  'SQL',
  'Base64',
  'Base64 decode',
  'URL',
  'URL decode',
  'HTML',
  'HTML decode',
  'Unicode',
  'Unicode decode',
  'JWT',
  'Time',
  'Cron',
  'Regex',
  'Sort',
  'Unique',
  'camelCase',
  'snake_case',
  'UUID',
  'ULID',
  'Random',
  'Mock',
  'QR',
  'CIDR',
  'DNS',
  'Local port'
]
export const json = (v: unknown) => stringify(v, null, 2) || ''
export function read(text: string, path = '') {
  const data = parse(text)
  return path ? JSONPath({ json: data as object, path, eval: false, wrap: true }) : data
}
export function delta(left: string, right: string) {
  const parts = diffLines(left, right, { timeout: 500, maxEditLength: 5000 })
  if (!parts) throw Error('差异过大')
  return parts
    .map((p) =>
      p.value
        .replace(/\n$/, '')
        .split('\n')
        .map((line) => (p.added ? '+ ' : p.removed ? '- ' : '  ') + line)
        .join('\n')
    )
    .join('\n')
}
function dto(data: unknown, java: boolean) {
  const obj = Array.isArray(data) ? data[0] : data
  if (!obj || typeof obj !== 'object' || isLosslessNumber(obj)) throw Error('需要对象')
  const lines = Object.entries(obj).map(([k, v]) => {
    const type = isLosslessNumber(v)
      ? java
        ? /[.eE]/.test(v.value)
          ? 'java.math.BigDecimal'
          : 'java.math.BigInteger'
        : 'number'
      : typeof v === 'boolean'
        ? java
          ? 'Boolean'
          : 'boolean'
        : typeof v === 'string'
          ? java
            ? 'String'
            : 'string'
          : Array.isArray(v)
            ? java
              ? 'java.util.List<Object>'
              : 'unknown[]'
            : java
              ? 'Object'
              : 'unknown'
    return java ? '  private ' + type + ' ' + k.replace(/\W/g, '_').replace(/^(\d)/, '_$1') + ';' : '  ' + JSON.stringify(k) + ': ' + type + ';'
  })
  return (java ? 'public class DataDto' : 'export interface DataDto') + ' {\n' + lines.join('\n') + '\n}'
}
const decode = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))
export function convert(kind: string, text: string, opt = ''): string {
  if (text.length > 2000000) throw Error('输入最多 2M 字符')
  switch (kind) {
    case 'JSON':
      return json(read(text, opt))
    case 'JSON → TS':
    case 'JSON → Java':
      return dto(read(text), kind.endsWith('Java'))
    case 'JSON → YAML':
      return toYaml(JSON.parse(text))
    case 'YAML → JSON':
      return json(yaml(text, { intAsBigInt: true }))
    case 'JSON → XML':
      return new XMLBuilder({ format: true }).build(JSON.parse(text))
    case 'XML → JSON':
      if (XMLValidator.validate(text) !== true) throw Error('XML 格式错误')
      return json(new XMLParser({ processEntities: false, ignoreAttributes: false, parseTagValue: false }).parse(text))
    case 'CSV → JSON':
      return json(Papa.parse(text, { header: true, skipEmptyLines: true }).data)
    case 'JSON → CSV':
      return Papa.unparse(JSON.parse(text), { escapeFormulae: true })
    case 'SQL':
      return format(text)
    case 'URL':
      return encodeURIComponent(text)
    case 'URL decode':
      return decodeURIComponent(text)
    case 'Base64':
      return btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''))
    case 'Base64 decode':
      return decode(text)
    case 'Unicode':
      return text
        .split('')
        .map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
        .join('')
    case 'Unicode decode':
      return text.replace(/\\u([\da-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16)))
    case 'HTML':
      return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
    case 'HTML decode':
      return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
    case 'JWT': {
      const [h, p] = text.trim().split('.')
      return json({ verified: false, header: read(decode(h)), payload: read(decode(p)) })
    }
    case 'Time': {
      const d = !text ? new Date() : /^-?\d+$/.test(text) ? new Date(Number(text) * (text.length <= 10 ? 1000 : 1)) : new Date(text)
      return [d.toISOString(), d.toLocaleString('zh-CN', { timeZone: opt || undefined }), d.getTime()].join('\n')
    }
    case 'Cron':
      return CronExpressionParser.parse(text, { tz: opt || undefined })
        .take(6)
        .map((d) => d.toISOString())
        .join('\n')
    case 'Regex':
      if (!opt) throw Error('请输入正则')
      return json(Array.from(text.matchAll(new RegExp(opt, 'gu')), (m) => [m.index, ...m]).slice(0, 1000))
    case 'Sort':
      return text.split(/\r?\n/).sort().join('\n')
    case 'Unique':
      return [...new Set(text.split(/\r?\n/))].join('\n')
    case 'snake_case':
    case 'camelCase':
      return text
        .trim()
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[\s_-]+/)
        .map((s, i) => (kind === 'camelCase' && i ? s[0].toUpperCase() + s.slice(1) : s))
        .join(kind === 'camelCase' ? '' : '_')
    case 'UUID':
      return crypto.randomUUID()
    case 'ULID':
      return ulid()
    case 'Random':
      return Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => x.toString(16).padStart(2, '0')).join('')
    case 'Mock':
      return json(
        Array.from({ length: Math.min(1000, Math.max(1, Number(text) || 10)) }, (_, i) => ({
          id: ulid(),
          name: 'User ' + (i + 1),
          active: Math.random() > 0.5
        }))
      )
    case 'CIDR': {
      const [addr, bits] = text.split('/'),
        a = addr.split('.'),
        b = Number(bits)
      if (a.length !== 4 || !a.every((x) => /^\d{1,3}$/.test(x) && +x < 256) || !/^\d+$/.test(bits) || b > 32) throw Error('IPv4 CIDR')
      const n = a.reduce((n, x) => (n << 8) | +x, 0),
        mask = b ? -1 << (32 - b) : 0
      const ip = (v: number) => [24, 16, 8, 0].map((s) => (v >>> s) & 255).join('.')
      return json({ network: ip(n & mask), broadcast: ip(n | ~mask), mask: ip(mask), size: 2 ** (32 - b) })
    }
    default:
      throw Error(kind)
  }
}
