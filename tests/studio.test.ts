import { RedisService } from '../src/main/services/redisService'
import { describe, it, expect, vi } from 'vitest'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { debugServer, portNumber } from '../src/main/services/studio/debugServer'
import { mask, httpUrl, expand } from '../src/shared/studio'
import { convert, delta } from '../src/renderer/src/studio/transforms'
const port = (server: Server) => (server.address() as { port: number }).port
async function listen(s: Server, n = 0) {
  s.listen(n, '127.0.0.1')
  await once(s, 'listening')
  return port(s)
}
async function free() {
  const s = createServer()
  const n = await listen(s)
  s.close()
  await once(s, 'close')
  return n
}
describe('Studio', () => {
  it('keeps numeric precision, including paths', () => {
    expect(convert('JSON', '{"id":90071992547409931234}', '$.id')).toContain('90071992547409931234')
    expect(convert('JSON → Java', '{"id":90071992547409931234}')).toContain('BigInteger id')
    expect(convert('JSON → TS', '{"title":"Hey"}')).toContain('"title": string')
    expect(() => convert('JSON', '[]', '$[?(@.price<10)]')).toThrow()
  })
  it('converts text, timestamps, cron, CIDR and compares lines', () => {
    const original = '开发 / 👋'
    expect(convert('Base64 decode', convert('Base64', original))).toBe(original)
    expect(convert('Unicode decode', convert('Unicode', original))).toBe(original)
    expect(convert('Cron', '0 12 * * *', 'UTC').split('\n')).toHaveLength(6)
    expect(convert('Time', '1700000000')).toContain('1700000000000')
    expect(convert('CIDR', '10.1.1.5/24')).toContain('10.1.1.255')
    expect(() => convert('CIDR', '1.0.0.0/33')).toThrow()
    expect(delta('a', 'b')).toContain('+ b')
  })
  it('masks values, only reads own variables and validates destinations', () => {
    expect(mask('Authorization: Bearer hello\n{"password":"do not log"}')).not.toMatch(/hello|do not log/)
    expect(expand('{{a}} {{constructor}}', { a: '42' })).toBe('42 {{constructor}}')
    expect(() => httpUrl('file:///tmp/test')).toThrow()
    expect(() => httpUrl('https://u:p@example.com')).toThrow()
    expect(() => portNumber(0)).toThrow()
  })
  it('matches local mock rules and forwards unmatched requests only to the chosen target', async () => {
    const upstream = createServer((req, res) => res.end(req.url))
    const n = await listen(upstream),
      listenPort = await free(),
      logs: string[] = []
    const server = debugServer(
      listenPort,
      [{ method: 'POST', path: '/ping', query: { q: 'hello' }, contains: 'ok', body: { message: '{{q}}' }, status: 201 }],
      'http://127.0.0.1:' + n + '/base',
      (s) => logs.push(s)
    )
    try {
      await listen(server, listenPort)
      const base = 'http://127.0.0.1:' + listenPort
      const res = await fetch(base + '/ping?q=hello', { method: 'POST', body: 'ok' })
      expect(res.status).toBe(201)
      expect(await res.json()).toEqual({ message: 'hello' })
      expect(await (await fetch(base + '/next?token=hidden')).text()).toBe('/base/next?token=hidden')
      expect((await fetch(base, { headers: { origin: 'https://example.com' } })).status).toBe(403)
      expect(logs.join('')).not.toContain('hidden')
    } finally {
      for (const s of [upstream, server]) {
        s.close()
        s.closeAllConnections()
      }
    }
  })
})

describe('Redis conflict protection', () => {
  it('rejects stale edits without falling back to SET', async () => {
    const client = { eval: vi.fn().mockResolvedValue(0), set: vi.fn() }
    const service = Object.assign(Object.create(RedisService.prototype) as RedisService, { getClient: vi.fn().mockResolvedValue(client) })
    await expect(service.setString('source', 'k', 'new', 10, 'old')).rejects.toThrow(/已被其他客户端/)
    expect(client.eval).toHaveBeenCalledWith(expect.stringContaining('GET'), 1, 'k', 'old', 'new', 10)
    expect(client.set).not.toHaveBeenCalled()
  })
  it('uses binary-safe values and refuses destination conflicts', async () => {
    const value = Buffer.from([0, 1, 255])
    const get = vi.fn().mockReturnThis()
    const source = {
      multi: () => ({
        getBuffer: get,
        pttl: vi.fn().mockReturnThis(),
        exec: async () => [
          [null, value],
          [null, -1]
        ]
      })
    }
    const target = { set: vi.fn().mockResolvedValue(null) }
    const service = Object.assign(Object.create(RedisService.prototype) as RedisService, {
      getClient: vi.fn().mockResolvedValueOnce(source).mockResolvedValueOnce(target)
    })
    await expect(service.copyString('a', 'b', 'k')).rejects.toThrow(/已存在/)
    expect(target.set).toHaveBeenCalledWith('k', value, 'NX')
  })
})
