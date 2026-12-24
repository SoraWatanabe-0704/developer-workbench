import { createServer } from 'node:http'
import { httpUrl, expand, type Rule } from '../../../shared/studio'
export function portNumber(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口范围 1–65535')
  return port
}
export async function readBounded(response: Response) {
  const reader = response.body?.getReader()
  const chunks: Buffer[] = []
  let size = 0
  if (reader)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if ((size += value.length) > 4 * 1024 * 1024) throw Error('响应超过 4 MiB')
        chunks.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  return Buffer.concat(chunks)
}
export function debugServer(port: number, rules: Rule[], target: string, log: (s: string) => void) {
  portNumber(port)
  const base = target ? httpUrl(target) : null
  if (!Array.isArray(rules)) throw Error('规则需为数组')
  return createServer(async (req, res) => {
    const start = Date.now()
    try {
      const host = '127.0.0.1:' + port
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        res.writeHead(403).end()
        return
      }
      const url = new URL(req.url || '/', 'http://' + host)
      if (url.host !== host) throw Error('非法请求地址')
      const parts: Buffer[] = []
      let n = 0
      for await (const chunk of req) {
        if ((n += chunk.length) > 1048576) {
          res.writeHead(413).end()
          return
        }
        parts.push(chunk)
      }
      const data = Buffer.concat(parts)
      const match = rules.find(
        (r) =>
          r.path === url.pathname &&
          r.method.toUpperCase() === req.method &&
          (!r.contains || data.includes(r.contains)) &&
          Object.entries(r.query || {}).every(([k, v]) => url.searchParams.get(k) === v)
      )
      if (match) {
        if (match.delay) await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(10000, match.delay!))))
        const body = JSON.stringify(match.body, (_k, v) => (typeof v === 'string' ? expand(v, Object.fromEntries(url.searchParams)) : v))
        res.writeHead(match.status || 200, { 'content-type': 'application/json; charset=utf-8' }).end(body)
      } else if (base) {
        const dest = new URL(base)
        dest.pathname = base.pathname.replace(/\/$/, '') + url.pathname
        dest.search = url.search
        const headers: Record<string, string> = {}
        for (const k of ['accept', 'content-type', 'authorization', 'x-request-id']) if (req.headers[k]) headers[k] = String(req.headers[k])
        const upstream = await fetch(dest, {
          headers,
          method: req.method,
          redirect: 'manual',
          body: ['GET', 'HEAD'].includes(req.method!) ? undefined : data,
          signal: AbortSignal.timeout(15000)
        })
        const buf = await readBounded(upstream)
        res
          .writeHead(upstream.status, {
            'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
            'content-security-policy': "default-src 'none'"
          })
          .end(buf)
      } else res.writeHead(404).end('No rule')
    } catch {
      if (!res.headersSent) res.writeHead(502)
      res.end('Request failed')
    } finally {
      log(
        [new Date().toISOString(), req.method, (req.url || '').split('?')[0].slice(0, 500), res.statusCode, Date.now() - start + 'ms'].join(' ')
      )
    }
  })
}
