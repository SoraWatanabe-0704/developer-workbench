import { randomUUID } from 'crypto'
import type {
  ApiAuth,
  ApiBody,
  ApiCollection,
  ApiFolderData,
  ApiItem,
  ApiRequestConfig,
  KeyValueItem
} from '../../../shared/types'

// ============================================================================
// Postman Collection v2.1 导入 / 导出
// ============================================================================

interface PostmanKv {
  key?: string
  value?: string
  disabled?: boolean
  type?: string
  src?: string
  description?: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>

function kv(key: string, value: string, enabled = true): KeyValueItem {
  return { id: randomUUID(), key, value, enabled }
}

function joinExec(exec: unknown): string {
  if (Array.isArray(exec)) return exec.join('\n')
  if (typeof exec === 'string') return exec
  return ''
}

function parsePostmanAuth(auth: AnyObj | undefined): ApiAuth {
  if (!auth || !auth.type) return { type: 'inherit' }
  const get = (arr: PostmanKv[] | undefined, key: string): string => {
    if (!Array.isArray(arr)) return ''
    return arr.find((x) => x && x.key === key)?.value ?? ''
  }
  switch (auth.type) {
    case 'bearer':
      return { type: 'bearer', token: get(auth.bearer, 'token') }
    case 'basic':
      return { type: 'basic', username: get(auth.basic, 'username'), password: get(auth.basic, 'password') }
    case 'apikey':
      return {
        type: 'apikey',
        apiKeyName: get(auth.apikey, 'key'),
        apiKeyValue: get(auth.apikey, 'value'),
        apiKeyIn: get(auth.apikey, 'in') === 'query' ? 'query' : 'header'
      }
    case 'oauth2': {
      const list = Array.isArray(auth.oauth2) ? auth.oauth2 : []
      return {
        type: 'oauth2',
        oauth2: {
          grantType: get(list, 'grant_type') === 'authorization_code' ? 'authorization_code' : 'client_credentials',
          tokenUrl: get(list, 'accessTokenUrl') || get(list, 'tokenUrl'),
          clientId: get(list, 'clientId'),
          clientSecret: get(list, 'clientSecret'),
          scope: get(list, 'scope'),
          accessToken: get(list, 'accessToken')
        }
      }
    }
    case 'noauth':
      return { type: 'none' }
    default:
      return { type: 'inherit' }
  }
}

function parsePostmanUrl(url: AnyObj | string | undefined): { raw: string; params: KeyValueItem[] } {
  if (!url) return { raw: '', params: [] }
  if (typeof url === 'string') {
    const params: KeyValueItem[] = []
    const qIdx = url.indexOf('?')
    if (qIdx >= 0) {
      const sp = new URLSearchParams(url.slice(qIdx + 1))
      sp.forEach((v, k) => params.push(kv(k, v)))
      return { raw: url.slice(0, qIdx), params }
    }
    return { raw: url, params }
  }
  let raw = typeof url.raw === 'string' ? url.raw : ''
  const params: KeyValueItem[] = []
  if (Array.isArray(url.query)) {
    for (const q of url.query as PostmanKv[]) {
      if (q && q.key !== undefined) params.push({ id: randomUUID(), key: String(q.key), value: String(q.value ?? ''), enabled: !q.disabled })
    }
  }
  if (!raw) {
    const proto = url.protocol ? `${url.protocol}://` : ''
    const host = Array.isArray(url.host) ? url.host.join('.') : url.host || ''
    const path = Array.isArray(url.path) ? url.path.join('/') : url.path || ''
    raw = `${proto}${host}${path ? '/' + path : ''}`
  } else if (raw.includes('?')) {
    raw = raw.slice(0, raw.indexOf('?'))
  }
  return { raw, params }
}

function parsePostmanBody(body: AnyObj | undefined, headers: KeyValueItem[]): ApiBody {
  if (!body || !body.mode || body.mode === 'none') return { type: 'none' }
  const mode = String(body.mode)
  if (mode === 'raw') {
    const lang = body.options?.raw?.language
    const ct = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value
    if (lang === 'json' || (!lang && ct && /json/i.test(ct))) return { type: 'json', raw: typeof body.raw === 'string' ? body.raw : JSON.stringify(body.raw ?? {}, null, 2) }
    return { type: 'raw', raw: typeof body.raw === 'string' ? body.raw : JSON.stringify(body.raw ?? ''), rawContentType: ct || 'text/plain' }
  }
  if (mode === 'urlencoded') {
    return {
      type: 'urlencoded',
      urlencoded: (body.urlencoded ?? []).map((x: PostmanKv) => ({ id: randomUUID(), key: String(x.key ?? ''), value: String(x.value ?? ''), enabled: !x.disabled }))
    }
  }
  if (mode === 'formdata') {
    return {
      type: 'form-data',
      formData: (body.formdata ?? []).map((x: PostmanKv) => ({
        id: randomUUID(),
        key: String(x.key ?? ''),
        value: x.type === 'file' ? '' : String(x.value ?? ''),
        enabled: !x.disabled,
        kind: x.type === 'file' ? ('file' as const) : ('text' as const),
        filePath: x.type === 'file' ? (Array.isArray(x.src) ? String(x.src[0] ?? '') : String(x.src ?? '')) : undefined
      }))
    }
  }
  if (mode === 'file') {
    const src = body.file?.src
    return { type: 'binary', binaryFilePath: Array.isArray(src) ? String(src[0] ?? '') : String(src ?? '') }
  }
  if (mode === 'graphql') {
    const q = body.graphql?.query ?? ''
    const v = body.graphql?.variables ?? ''
    return { type: 'raw', raw: JSON.stringify({ query: q, variables: v ? safeJSON(v) : undefined }, null, 2), rawContentType: 'application/json' }
  }
  return { type: 'none' }
}

function safeJSON(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}

function parsePostmanScripts(events: AnyObj[] | undefined): { preRequest?: string; test?: string } {
  const out: { preRequest?: string; test?: string } = {}
  for (const ev of events ?? []) {
    const listen = ev?.listen
    const code = joinExec(ev?.script?.exec)
    if (listen === 'prerequest' && code) out.preRequest = code
    if (listen === 'test' && code) out.test = code
  }
  return out
}

export interface ImportedNode {
  type: 'folder' | 'request'
  name: string
  data: ApiRequestConfig | ApiFolderData
  children?: ImportedNode[]
}

export interface ImportedCollection {
  name: string
  description: string
  variables: KeyValueItem[]
  auth: ApiAuth
  nodes: ImportedNode[]
}

export function importPostmanCollection(jsonText: string): ImportedCollection {
  let parsed: AnyObj
  try {
    parsed = JSON.parse(jsonText)
  } catch (e) {
    throw new Error('不是合法的 JSON：' + (e as Error).message)
  }
  const info = parsed.info ?? {}
  const collectionAuth = parsePostmanAuth(parsed.auth)
  const variables: KeyValueItem[] = (parsed.variable ?? []).map((v: PostmanKv) => kv(String(v.key ?? ''), String(v.value ?? '')))

  const parseItem = (it: AnyObj): ImportedNode => {
    if (Array.isArray(it.item)) {
      return {
        type: 'folder',
        name: String(it.name ?? 'Folder'),
        data: { description: typeof it.description === 'string' ? it.description : '' },
        children: (it.item as AnyObj[]).map((child) => parseItem(child))
      }
    }
    const req = it.request ?? {}
    let cfg: ApiRequestConfig
    if (typeof req === 'string') {
      cfg = { method: 'GET', url: req, params: [], headers: [], auth: { type: 'inherit' }, body: { type: 'none' }, scripts: parsePostmanScripts(it.event) }
    } else {
      const headers: KeyValueItem[] = (req.header ?? []).filter((h: PostmanKv) => !h.disabled && h.key).map((h: PostmanKv) => kv(String(h.key), String(h.value ?? '')))
      const url = parsePostmanUrl(req.url)
      cfg = {
        method: String(req.method ?? 'GET').toUpperCase() as ApiRequestConfig['method'],
        url: url.raw,
        params: url.params,
        headers,
        auth: parsePostmanAuth(req.auth),
        body: parsePostmanBody(req.body, headers),
        scripts: parsePostmanScripts(it.event),
        timeoutMs: 30000,
        followRedirects: true
      }
    }
    return { type: 'request', name: String(it.name ?? 'Request'), data: cfg }
  }

  return {
    name: String(info.name ?? 'Imported Collection'),
    description: typeof info.description === 'string' ? info.description : '',
    variables,
    auth: collectionAuth,
    nodes: (parsed.item ?? []).map((it: AnyObj) => parseItem(it))
  }
}

// --------------------------------- 导出 -----------------------------------

function authToPostman(auth: ApiAuth): AnyObj | undefined {
  switch (auth.type) {
    case 'bearer':
      return { type: 'bearer', bearer: [{ key: 'token', value: auth.token ?? '', type: 'string' }] }
    case 'basic':
      return { type: 'basic', basic: [{ key: 'username', value: auth.username ?? '', type: 'string' }, { key: 'password', value: auth.password ?? '', type: 'string' }] }
    case 'apikey':
      return {
        type: 'apikey',
        apikey: [
          { key: 'key', value: auth.apiKeyName ?? '', type: 'string' },
          { key: 'value', value: auth.apiKeyValue ?? '', type: 'string' },
          { key: 'in', value: auth.apiKeyIn ?? 'header', type: 'string' }
        ]
      }
    case 'oauth2':
      return {
        type: 'oauth2',
        oauth2: [
          { key: 'grant_type', value: auth.oauth2?.grantType || 'client_credentials', type: 'string' },
          { key: 'accessTokenUrl', value: auth.oauth2?.tokenUrl ?? '', type: 'string' },
          { key: 'clientId', value: auth.oauth2?.clientId ?? '', type: 'string' },
          { key: 'clientSecret', value: auth.oauth2?.clientSecret ?? '', type: 'string' },
          { key: 'scope', value: auth.oauth2?.scope ?? '', type: 'string' },
          { key: 'accessToken', value: auth.oauth2?.accessToken ?? '', type: 'string' }
        ]
      }
    case 'none':
      return { type: 'noauth' }
    default:
      return undefined
  }
}

function requestToPostman(name: string, cfg: ApiRequestConfig): AnyObj {
  const rawUrl = cfg.url || ''
  const query = (cfg.params ?? []).map((p) => ({ key: p.key, value: p.value, disabled: !p.enabled }))
  let rawWithQuery = rawUrl
  const enabledParams = (cfg.params ?? []).filter((p) => p.enabled && p.key)
  if (enabledParams.length) {
    rawWithQuery += (rawUrl.includes('?') ? '&' : '?') + enabledParams.map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`).join('&')
  }
  const header = (cfg.headers ?? []).map((h) => ({ key: h.key, value: h.value, type: 'text', disabled: !h.enabled }))
  let body: AnyObj | undefined
  if (cfg.body.type === 'json') body = { mode: 'raw', raw: cfg.body.raw ?? '', options: { raw: { language: 'json' } } }
  else if (cfg.body.type === 'raw') body = { mode: 'raw', raw: cfg.body.raw ?? '' }
  else if (cfg.body.type === 'urlencoded') body = { mode: 'urlencoded', urlencoded: (cfg.body.urlencoded ?? []).map((x) => ({ key: x.key, value: x.value, type: 'text', disabled: !x.enabled })) }
  else if (cfg.body.type === 'form-data')
    body = {
      mode: 'formdata',
      formdata: (cfg.body.formData ?? []).map((x) => (x.kind === 'file' ? { key: x.key, type: 'file', src: x.filePath ? [x.filePath] : [] } : { key: x.key, value: x.value, type: 'text', disabled: !x.enabled }))
    }
  else if (cfg.body.type === 'binary') body = { mode: 'file', file: { src: cfg.body.binaryFilePath || '' } }
  else body = { mode: 'none' }

  const event: AnyObj[] = []
  if (cfg.scripts?.preRequest) event.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: cfg.scripts.preRequest.split('\n') } })
  if (cfg.scripts?.test) event.push({ listen: 'test', script: { type: 'text/javascript', exec: cfg.scripts.test.split('\n') } })

  return {
    name,
    event,
    request: {
      method: cfg.method,
      header,
      body,
      url: { raw: rawWithQuery, host: [rawUrl.replace(/^https?:\/\//, '').split('/')[0] || ''], query, variable: [] },
      auth: authToPostman(cfg.auth)
    }
  }
}

export function exportPostmanCollection(collection: ApiCollection, items: ApiItem[]): AnyObj {
  const byParent = new Map<string | null, ApiItem[]>()
  for (const it of items.filter((i) => i.collectionId === collection.id)) {
    const arr = byParent.get(it.parentId) ?? []
    arr.push(it)
    byParent.set(it.parentId, arr)
  }
  const build = (parentId: string | null): AnyObj[] => {
    const list = (byParent.get(parentId) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)
    return list.map((it) => {
      if (it.type === 'folder') {
        return { name: it.name, description: (it.data as ApiFolderData)?.description ?? '', item: build(it.id) }
      }
      return requestToPostman(it.name, it.data as ApiRequestConfig)
    })
  }
  return {
    info: {
      _postman_id: collection.id,
      name: collection.name,
      description: collection.description,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    },
    item: build(null),
    auth: authToPostman(collection.auth),
    variable: (collection.variables ?? []).map((v) => ({ key: v.key, value: v.value, type: 'string' }))
  }
}