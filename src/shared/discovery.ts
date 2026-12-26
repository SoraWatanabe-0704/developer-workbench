import { parseAllDocuments } from 'yaml'
import type { Origin, Resource } from './resources'

function flatten(value: unknown, fields: Map<string, string>, path = '', depth = 0) {
  if (depth > 35 || fields.size > 20000) throw Error('配置结构过大')
  if (value === null || value === undefined) return
  if (Array.isArray(value) && value.every((x) => typeof x === 'string')) fields.set(path, value.join(','))
  else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) flatten(v, fields, path ? path + '.' + k : k, depth + 1)
  else fields.set(path, String(value))
}
function documents(text: string, dataId: string) {
  const raw = text.trim()
  if (/^jdbc:\S+$/i.test(raw)) return [new Map([['url', raw]])]
  if (/\.properties$/i.test(dataId) || /^[\w.[\]-]+\s*=/m.test(raw)) {
    const entries = new Map<string, string>()
    for (const line of raw.replace(/\\\r?\n\s*/g, '').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.[\]-]+)\s*[:=]\s*(.*)$/)
      if (m) entries.set(m[1], m[2].trim())
    }
    return [entries]
  }
  return parseAllDocuments(raw, { schema: 'core', logLevel: 'silent', prettyErrors: false }).map((doc) => {
    if (doc.errors.length) throw Error('YAML / JSON 格式错误')
    const fields = new Map<string, string>()
    flatten(doc.toJS({ maxAliasCount: 0 }), fields)
    return fields
  })
}
export function discover(text: string, source: Origin) {
  if (text.length > 2_000_000) throw Error('配置超过 2 MB')
  const resources: Resource[] = []
  const skipped: string[] = []
  for (const [index, fields] of documents(text, source.dataId).entries()) {
    const service = fields.get('spring.application.name') || source.dataId.replace(/\.(yaml|yml|properties|json)$/i, '')
    for (const [key, raw] of fields) {
      const prefix = key.slice(0, key.lastIndexOf('.') + 1)
      const get = (name: string) => fields.get(prefix + name)
      const property = index ? key + ' #' + (index + 1) : key
      const base = { ...source, service, property }
      try {
        if (/^jdbc:(mysql|postgresql):/i.test(raw)) {
          const u = new URL(raw.slice(5))
          const mysql = u.protocol === 'mysql:'
          const q = u.searchParams
          const mode = q.get('sslMode') || q.get('sslmode')
          // Do not silently downgrade verification modes unsupported by the client.
          if ((mode && /verify/i.test(mode)) || u.hostname.includes(',') || u.hash) throw Error()
          const username = get('username') || get('user') || q.get('user') || decodeURIComponent(u.username)
          resources.push({
            ...base,
            kind: mysql ? 'mysql' : 'postgres',
            host: u.hostname.toLowerCase(),
            port: Number(u.port || (mysql ? 3306 : 5432)),
            database: decodeURIComponent(u.pathname.slice(1)),
            username,
            tls: mode ? !/^disable[d]?$/i.test(mode) : /^(true|1)$/i.test(q.get('useSSL') || q.get('ssl') || q.get('requireSSL') || '')
          })
        } else if (/(^|\.)redis\.(host|url)$/.test(key)) {
          if (get('cluster.nodes') || get('sentinel.master') || (key.endsWith('host') && get('url'))) continue
          const u = key.endsWith('url') ? new URL(raw) : null
          if (u && !/^rediss?:$/.test(u.protocol)) throw Error()
          resources.push({
            ...base,
            kind: 'redis',
            host: u ? u.hostname : raw,
            port: Number(u?.port || get('port') || 6379),
            username: u?.username ? decodeURIComponent(u.username) : get('username') || '',
            database: u?.pathname.slice(1) || get('database') || '0',
            tls: u?.protocol === 'rediss:' || (get('ssl.enabled') || get('ssl')) === 'true'
          })
        } else if (/(^|\.)elasticsearch\.(uris|url)$/.test(key)) {
          if (raw.includes(',') || get('api-key')) throw Error()
          const u = new URL(raw)
          if (!/^https?:$/.test(u.protocol) || u.pathname !== '/') throw Error()
          resources.push({
            ...base,
            kind: 'elasticsearch',
            host: u.hostname,
            port: Number(u.port || 9200),
            username: get('username') || decodeURIComponent(u.username),
            database: '',
            tls: u.protocol === 'https:'
          })
        } else if (/(^|\.)kafka\.bootstrap-servers$/.test(key)) {
          const protocol = get('security.protocol') || get('properties.security.protocol') || 'PLAINTEXT'
          const hosts = raw.split(',').map((x) => x.trim())
          if (!/^(PLAINTEXT|SSL)$/.test(protocol) || hosts.some((h) => !/^[-\w.]+:\d+$/.test(h) || +h.split(':')[1] > 65535)) throw Error()
          resources.push({ ...base, kind: 'kafka', host: hosts.join(','), port: 9092, database: '', username: '', tls: protocol === 'SSL' })
        }
      } catch {
        skipped.push(property)
      }
    }
  }
  return { resources, skipped }
}
