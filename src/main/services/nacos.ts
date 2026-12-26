import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { isIP } from 'node:net'
import type { AppContext } from '../appContext'
import type { Profile, Query, NacosResult } from '../../shared/resources'

export function endpoint(input: string) {
  const u = new URL(input)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
    throw Error('请使用不含凭据和参数的 HTTP(S) 地址')
  return u.href.replace(/\/+$/, '')
}
export function requestSpec(p: Profile, q: Query) {
  const v3 = p.api === 'v3'
  const ns = q.namespace || (v3 ? 'public' : '')
  const group = q.group
  const config = v3 ? 'cs/config' : 'cs/configs'
  const paths = {
    namespaces: v3 ? 'core/namespace/list' : 'console/namespaces',
    list: v3 ? 'cs/config/list' : config,
    read: config,
    publish: config,
    history: v3 ? 'cs/history/list' : 'cs/history',
    version: 'cs/history',
    services: 'ns/service/list',
    instances: 'ns/instance/list'
  }
  const path = paths[q.action]
  if (typeof path !== 'string') throw Error('未知操作')
  const url = new URL(endpoint(p.url) + (v3 ? '/v3/admin/' : '/v1/') + path)
  const page = { pageNo: String(q.page || 1), pageSize: '50' }
  const configParams: Record<string, string> = v3 ? { namespaceId: ns, groupName: group } : { tenant: ns, group }
  let params: Record<string, string> = { ...configParams, dataId: q.dataId }
  switch (q.action) {
    case 'namespaces':
      params = {}
      break
    case 'list':
      params = { ...params, ...page, search: 'blur', dataId: q.dataId ? '*' + q.dataId + '*' : '*' }
      if (!group) params[v3 ? 'groupName' : 'group'] = '*'
      break
    case 'services':
      params = { namespaceId: ns, groupName: group || 'DEFAULT_GROUP', ...page }
      break
    case 'instances':
      params = { namespaceId: ns, groupName: group || 'DEFAULT_GROUP', serviceName: q.dataId }
      break
    case 'history':
      params = { ...params, ...page, search: 'accurate' }
      break
    case 'version':
      params.nid = q.version || ''
      break
    case 'publish':
      params.content = q.content ?? ''
      if (q.type) params.type = q.type
      break
  }
  const data = new URLSearchParams(params).toString()
  if (q.action !== 'publish') url.search = data
  return { url, body: q.action === 'publish' ? data : undefined }
}
async function request(ctx: AppContext, p: Profile, q: Query, auth: string) {
  const { url, body } = requestSpec(p, q)
  const headers: Record<string, string> = { Connection: 'close' }
  if (auth.startsWith('accessToken=')) url.searchParams.set('accessToken', auth.slice(12))
  else if (auth) headers.Authorization = auth
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
  const secure = url.protocol === 'https:'
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const options: http.RequestOptions = { method: body ? 'POST' : 'GET', headers, signal: AbortSignal.timeout(20000) }
  if (p.sshId) {
    const { connection, secrets } = ctx.requireSsh(p.sshId)
    const { client } = await ctx.ssh.connect(connection, secrets)
    options.createConnection = (_, done) => {
      client.forwardOut('127.0.0.1', 0, host, Number(url.port || (secure ? 443 : 80)), (err, stream) => {
        if (err) return done(err, undefined as never)
        if (options.signal?.aborted) {
          stream.destroy()
          return
        }
        done(null, secure ? tls.connect({ socket: stream, host, servername: isIP(host) ? undefined : host }) : stream)
      })
      return undefined as never
    }
  } else options.agent = false
  return new Promise<string>((resolve, reject) => {
    const req = (secure ? https : http).request(url, options, (res) => {
      if (res.statusCode !== 200) {
        res.destroy()
        return reject(Error('Nacos HTTP ' + res.statusCode))
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (buf: Buffer) => {
        size += buf.length
        if (size > 8 * 1024 * 1024) res.destroy(Error('Nacos 响应超过 8 MB'))
        else chunks.push(buf)
      })
      res.on('error', reject)
      res.on('end', () => resolve(Buffer.concat(chunks).toString()))
    })
    req.on('error', reject)
    req.end(body)
  })
}

export function parseResponse(p: Profile, q: Query, raw: string): NacosResult {
  if (q.action === 'read' && p.api === 'v1') return { content: raw }
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    throw Error('Nacos 返回格式异常，请检查地址、版本和认证')
  }
  if (p.api === 'v3' && Number(json?.code) !== 0) throw Error('Nacos API 错误 ' + String(json?.code))
  const result = json?.data ?? json
  if (q.action === 'publish') {
    if (result !== true && result !== 'true') throw Error('发布失败')
    return {}
  }
  if (q.action === 'read' || q.action === 'version') {
    if (typeof result?.content !== 'string') throw Error('未获取到配置内容')
    return { content: result.content, type: result.type }
  }
  const rows = result?.pageItems ?? result?.doms ?? result?.hosts ?? result
  if (!Array.isArray(rows)) throw Error('Nacos 列表响应异常')
  if (q.action === 'list') return { items: rows.map((r) => ({ dataId: r.dataId, group: r.groupName ?? r.group, type: r.type })) }
  if (q.action === 'instances') return { instances: rows.map((r) => ({ ip: r.ip, port: r.port, healthy: r.healthy, enabled: r.enabled })) }
  return {
    choices: rows.map((r) => {
      if (q.action === 'namespaces')
        return { value: r.namespace ?? r.namespaceId ?? '', label: r.namespaceShowName || r.namespaceName || r.namespace || 'public' }
      if (q.action === 'services') {
        const name = String(r.name || r.serviceName || r)
          .split('@@')
          .pop()!
        return { value: name, label: name }
      }
      const id = String(r.nid ?? r.id)
      return { value: id, label: [id, r.opType, r.lastModifiedTime || r.modifyTime].filter(Boolean).join(' · ') }
    })
  }
}
export async function nacos(ctx: AppContext, p: Profile, q: Query, auth: string) {
  if (q.action === 'publish') {
    if (!q.dataId || !q.group || typeof q.content !== 'string' || q.content === q.before) throw Error('请先读取并修改配置')
    const current = await nacosRead(ctx, p, { ...q, action: 'read' }, auth)
    if (current.content !== q.before) throw Error('远端已变更，请重新读取对比')
  }
  return nacosRead(ctx, p, q, auth)
}
async function nacosRead(ctx: AppContext, p: Profile, q: Query, auth: string) {
  return parseResponse(p, q, await request(ctx, p, q, auth))
}
