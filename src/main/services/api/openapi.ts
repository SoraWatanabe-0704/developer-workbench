import { randomUUID } from 'crypto'
import { parse as parseYaml } from 'yaml'
import type { ApiCollection, ApiFolderData, ApiItem, ApiRequestConfig, KeyValueItem } from '../../../shared/types'
import type { ImportedCollection, ImportedNode } from './postman'

// ============================================================================
// OpenAPI / Swagger 导入 & OpenAPI 文档生成
// ============================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const

function resolveRef(ref: string, root: AnyObj): AnyObj | undefined {
  if (!ref?.startsWith('#/')) return undefined
  const parts = ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
  let cur: AnyObj | undefined = root
  for (const p of parts) {
    if (cur === undefined || cur === null) return undefined
    cur = cur[p]
  }
  return cur
}

export function schemaExample(schema: AnyObj | undefined, root: AnyObj, depth = 0, seen: Set<string> = new Set()): unknown {
  if (!schema || depth > 8) return null
  if (schema.$ref) {
    if (seen.has(schema.$ref)) return {}
    const target = resolveRef(schema.$ref, root)
    if (!target) return {}
    const nextSeen = new Set(seen)
    nextSeen.add(schema.$ref)
    return schemaExample(target, root, depth + 1, nextSeen)
  }
  if (schema.example !== undefined) return schema.example
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0]
  if (schema.default !== undefined) return schema.default
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0]
  if (Array.isArray(schema.allOf)) {
    const merged: AnyObj = { type: 'object', properties: {} }
    for (const sub of schema.allOf) {
      const ex = schemaExample(sub, root, depth + 1, seen)
      if (ex && typeof ex === 'object' && !Array.isArray(ex)) Object.assign(merged.properties, ex)
    }
    return merged.properties
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length) return schemaExample(schema.oneOf[0], root, depth + 1, seen)
  if (Array.isArray(schema.anyOf) && schema.anyOf.length) return schemaExample(schema.anyOf[0], root, depth + 1, seen)
  const type = schema.type || (schema.properties ? 'object' : schema.items ? 'array' : 'string')
  switch (type) {
    case 'object': {
      const out: AnyObj = {}
      for (const [k, v] of Object.entries(schema.properties ?? {})) {
        out[k] = schemaExample(v as AnyObj, root, depth + 1, seen)
      }
      return out
    }
    case 'array':
      return [schemaExample(schema.items, root, depth + 1, seen)]
    case 'integer':
    case 'number':
      return 0
    case 'boolean':
      return true
    case 'null':
      return null
    default: {
      const fmt = String(schema.format || '')
      if (fmt === 'date') return '2024-01-01'
      if (fmt === 'date-time') return '2024-01-01T00:00:00Z'
      if (fmt === 'email') return 'user@example.com'
      if (fmt === 'uuid') return '00000000-0000-0000-0000-000000000000'
      if (fmt === 'uri' || fmt === 'url') return 'https://example.com'
      return 'string'
    }
  }
}

function paramExample(p: AnyObj, root: AnyObj): string {
  if (p.example !== undefined) return String(p.example)
  if (p.schema) {
    const ex = schemaExample(p.schema, root)
    if (ex !== null && typeof ex !== 'object') return String(ex)
  }
  if (p.default !== undefined) return String(p.default)
  // Swagger 2.0 直接在参数上描述类型
  if (p.type) {
    const ex = schemaExample({ type: p.type, format: p.format, enum: p.enum, default: p.default }, root)
    return ex === null ? '' : String(ex)
  }
  return ''
}

function bodyFromSchema(content: AnyObj, root: AnyObj): { type: ApiRequestConfig['body']['type']; raw?: string; rawContentType?: string; urlencoded?: KeyValueItem[]; formData?: KeyValueItem[] } {
  const jsonSchema = content['application/json']?.schema
  if (jsonSchema) {
    return { type: 'json', raw: JSON.stringify(schemaExample(jsonSchema, root), null, 2) }
  }
  const urlenc = content['application/x-www-form-urlencoded']?.schema
  if (urlenc) {
    const resolved = urlenc.$ref ? resolveRef(urlenc.$ref, root) ?? urlenc : urlenc
    const props = (resolved.properties ?? {}) as Record<string, AnyObj>
    const required: string[] = resolved.required ?? []
    return {
      type: 'urlencoded',
      urlencoded: Object.entries(props).map(([k, v]) => ({ id: randomUUID(), key: k, value: String(schemaExample(v, root) ?? ''), enabled: required.includes(k) }))
    }
  }
  const form = content['multipart/form-data']?.schema
  if (form) {
    const resolved = form.$ref ? resolveRef(form.$ref, root) ?? form : form
    const props = (resolved.properties ?? {}) as Record<string, AnyObj>
    const required: string[] = resolved.required ?? []
    return {
      type: 'form-data',
      formData: Object.entries(props).map(([k, v]) => {
        const isFile = v.type === 'string' && v.format === 'binary'
        return { id: randomUUID(), key: k, value: isFile ? '' : String(schemaExample(v, root) ?? ''), enabled: required.includes(k), kind: isFile ? ('file' as const) : ('text' as const) }
      })
    }
  }
  const first = Object.keys(content)[0]
  if (first && content[first]?.schema) {
    return { type: 'raw', raw: JSON.stringify(schemaExample(content[first].schema, root), null, 2), rawContentType: first }
  }
  return { type: 'none' }
}

export function importOpenApi(text: string): ImportedCollection {
  let doc: AnyObj
  try {
    doc = JSON.parse(text)
  } catch {
    try {
      doc = parseYaml(text) as AnyObj
    } catch (e) {
      throw new Error('无法解析 OpenAPI/Swagger 文档：' + (e as Error).message)
    }
  }
  if (!doc || (!doc.openapi && !doc.swagger && !doc.paths)) {
    throw new Error('不是有效的 OpenAPI / Swagger 文档（缺少 openapi/swagger/paths 字段）')
  }

  // 基础地址
  let baseUrl = ''
  if (Array.isArray(doc.servers) && doc.servers.length) {
    baseUrl = String(doc.servers[0].url ?? '')
    const vars = doc.servers[0].variables ?? {}
    baseUrl = baseUrl.replace(/\{([^}]+)\}/g, (_m: string, name: string) => String(vars[name]?.default ?? `{{${name}}}`))
  } else if (doc.host) {
    const scheme = Array.isArray(doc.schemes) && doc.schemes.length ? doc.schemes[0] : 'http'
    baseUrl = `${scheme}://${doc.host}${doc.basePath ?? ''}`
  }
  baseUrl = baseUrl.replace(/\/+$/, '')

  const variables: KeyValueItem[] = []
  if (baseUrl) variables.push({ id: randomUUID(), key: 'base_url', value: baseUrl, enabled: true })
  else variables.push({ id: randomUUID(), key: 'base_url', value: 'http://localhost:8080', enabled: true })

  const tagFolders = new Map<string, ImportedNode[]>()
  const rootNodes: ImportedNode[] = []

  const paths = doc.paths ?? {}
  for (const [rawPath, pathItem] of Object.entries(paths) as [string, AnyObj][]) {
    if (!pathItem) continue
    const pathParams: AnyObj[] = Array.isArray(pathItem.parameters) ? pathItem.parameters : []
    for (const method of HTTP_METHODS) {
      const op = pathItem[method] as AnyObj | undefined
      if (!op) continue
      const params: AnyObj[] = [...pathParams, ...(Array.isArray(op.parameters) ? op.parameters : [])].map((p) => (p.$ref ? resolveRef(p.$ref, doc) ?? p : p))

      let urlPath = rawPath
      const queryParams: KeyValueItem[] = []
      const headers: KeyValueItem[] = []
      for (const p of params) {
        if (!p || !p.name) continue
        const loc = p.in
        const ex = paramExample(p, doc)
        if (loc === 'path') {
          urlPath = urlPath.replace(new RegExp(`\\{${p.name}\\}`, 'g'), `{{${p.name}}}`)
          if (!urlPath.includes(`{{${p.name}}}`)) urlPath += ''
        } else if (loc === 'query') {
          queryParams.push({ id: randomUUID(), key: String(p.name), value: ex, enabled: !!p.required, description: p.description })
        } else if (loc === 'header') {
          headers.push({ id: randomUUID(), key: String(p.name), value: ex, enabled: !!p.required, description: p.description })
        }
      }

      let body: ApiRequestConfig['body'] = { type: 'none' }
      if (op.requestBody) {
        const rb = op.requestBody.$ref ? resolveRef(op.requestBody.$ref, doc) ?? op.requestBody : op.requestBody
        body = { ...bodyFromSchema(rb.content ?? {}, doc), type: 'none' }
        if (body.type === 'json' && !headers.some((h) => h.key.toLowerCase() === 'content-type')) {
          headers.push({ id: randomUUID(), key: 'Content-Type', value: 'application/json', enabled: true })
        }
      } else if (Array.isArray(op.parameters)) {
        // Swagger 2.0：body / formData 参数
        const bodyParam = (op.parameters as AnyObj[]).map((p) => (p.$ref ? resolveRef(p.$ref, doc) ?? p : p)).find((p) => p && p.in === 'body')
        const formParams = (op.parameters as AnyObj[]).map((p) => (p.$ref ? resolveRef(p.$ref, doc) ?? p : p)).filter((p) => p && p.in === 'formData')
        if (bodyParam?.schema) {
          body = { type: 'json', raw: JSON.stringify(schemaExample(bodyParam.schema, doc), null, 2) }
          if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) headers.push({ id: randomUUID(), key: 'Content-Type', value: 'application/json', enabled: true })
        } else if (formParams.length) {
          const isMultipart = (op.consumes ?? doc.consumes ?? []).some((c: string) => /multipart/i.test(c))
          if (isMultipart) {
            body = {
              type: 'form-data',
              formData: formParams.map((p: AnyObj) => ({ id: randomUUID(), key: String(p.name), value: p.type === 'file' ? '' : paramExample(p, doc), enabled: !!p.required, kind: p.type === 'file' ? ('file' as const) : ('text' as const) }))
            }
          } else {
            body = {
              type: 'urlencoded',
              urlencoded: formParams.map((p: AnyObj) => ({ id: randomUUID(), key: String(p.name), value: paramExample(p, doc), enabled: !!p.required }))
            }
          }
        }
      }

      const cfg: ApiRequestConfig = {
        method: method.toUpperCase() as ApiRequestConfig['method'],
        url: `{{base_url}}${urlPath.startsWith('/') ? '' : '/'}${urlPath}`,
        params: queryParams,
        headers,
        auth: { type: 'inherit' },
        body,
        scripts: {},
        timeoutMs: 30000,
        followRedirects: true
      }
      const node: ImportedNode = {
        type: 'request',
        name: String(op.summary || op.operationId || `${method.toUpperCase()} ${rawPath}`),
        data: cfg
      }
      const tag = Array.isArray(op.tags) && op.tags.length ? String(op.tags[0]) : null
      if (tag) {
        const list = tagFolders.get(tag) ?? []
        list.push(node)
        tagFolders.set(tag, list)
      } else {
        rootNodes.push(node)
      }
    }
  }

  const nodes: ImportedNode[] = [...rootNodes]
  for (const [tag, children] of tagFolders) {
    nodes.push({ type: 'folder', name: tag, data: { description: `OpenAPI tag: ${tag}` } as ApiFolderData, children })
  }

  const title = String(doc.info?.title || 'Imported API')
  return {
    name: title,
    description: String(doc.info?.description || ''),
    variables,
    auth: { type: 'none' },
    nodes
  }
}

/** 由 API 集合生成 OpenAPI 3.0 文档（JSON） */
export function generateOpenApi(collection: ApiCollection, items: ApiItem[], baseUrl = 'http://localhost:8080'): AnyObj {
  const paths: AnyObj = {}
  const requests = items.filter((i) => i.collectionId === collection.id && i.type === 'request')
  for (const item of requests) {
    const cfg = item.data as ApiRequestConfig
    let path = (cfg.url || '').replace(/^https?:\/\/[^/]+/i, '')
    path = path.replace(/\{\{\s*base_url\s*\}\}/g, '')
    path = path.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, '{$1}')
    if (!path.startsWith('/')) path = '/' + path
    if (path.includes('?')) path = path.slice(0, path.indexOf('?'))
    if (!path) continue
    const method = cfg.method.toLowerCase()
    const parameters: AnyObj[] = []
    for (const p of cfg.params ?? []) {
      if (!p.key) continue
      parameters.push({ name: p.key, in: 'query', required: false, schema: { type: inferType(p.value) }, example: p.value })
    }
    const op: AnyObj = {
      summary: item.name,
      operationId: item.name.replace(/\s+/g, '_'),
      parameters,
      responses: { '200': { description: 'OK' } }
    }
    if (cfg.body.type !== 'none' && method !== 'get' && method !== 'head') {
      if (cfg.body.type === 'json') {
        op.requestBody = { content: { 'application/json': { schema: { type: 'object' }, example: safeParseAny(cfg.body.raw) } } }
      } else if (cfg.body.type === 'urlencoded') {
        op.requestBody = {
          content: {
            'application/x-www-form-urlencoded': {
              schema: { type: 'object', properties: Object.fromEntries((cfg.body.urlencoded ?? []).filter((x) => x.key).map((x) => [x.key, { type: inferType(x.value) }])) }
            }
          }
        }
      } else if (cfg.body.type === 'form-data') {
        op.requestBody = {
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: Object.fromEntries((cfg.body.formData ?? []).filter((x) => x.key).map((x) => [x.key, x.kind === 'file' ? { type: 'string', format: 'binary' } : { type: inferType(x.value) }]))
              }
            }
          }
        }
      } else if (cfg.body.type === 'raw') {
        op.requestBody = { content: { [cfg.body.rawContentType || 'text/plain']: { schema: { type: 'string' }, example: cfg.body.raw } } }
      }
    }
    if (!paths[path]) paths[path] = {}
    paths[path][method] = op
  }
  return {
    openapi: '3.0.3',
    info: { title: collection.name, version: '1.0.0', description: collection.description },
    servers: [{ url: baseUrl }],
    paths
  }
}

function inferType(v: string): string {
  if (/^-?\d+$/.test(v)) return 'integer'
  if (/^-?\d+\.\d+$/.test(v)) return 'number'
  if (v === 'true' || v === 'false') return 'boolean'
  return 'string'
}

function safeParseAny(s: string | undefined): unknown {
  if (!s) return undefined
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}