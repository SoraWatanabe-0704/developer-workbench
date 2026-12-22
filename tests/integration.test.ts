import { describe, expect, it, vi } from 'vitest'
import { EventEmitter, once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Server, utils } from 'ssh2'
import { PostgresAdapter } from '../src/main/services/database/postgres'
import { QueryRegistry } from '../src/main/services/database/queryControl'
import { SshService } from '../src/main/services/sshService'
import { WindowStreams } from '../src/main/services/api/apiStreamService'
import { chatCompletion, chatCompletionStream, chatCompletionTools } from '../src/main/services/ai/gateway'
import type { AiProvider, ApiStreamEvent, ApiStreamRequest, Connection } from '../src/shared/types'
import { SessionCookies } from '../src/main/services/api/cookies'

describe('Local integration', () => {
  it('masks chat, stream and agent content on the wire without altering provider authentication', async () => {
    const requests: { body: string; auth?: string }[] = []
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      requests.push({ body, auth: req.headers.authorization })
      res.end(JSON.parse(body).stream ? 'data: [DONE]\n\n' : '{"choices":[{"message":{"content":"ok"}}]}')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const baseUrl = 'http://127.0.0.1:' + (server.address() as { port: number }).port
      const provider = { type: 'openai', baseUrl, model: 'fixture' } as AiProvider
      const messages = [{ role: 'user' as const, content: 'user@example.net' }]
      await chatCompletion(provider, 'fixture', messages)
      await chatCompletionStream(provider, 'fixture', messages, {}, () => {})
      await chatCompletionTools(provider, 'fixture', [
        ...messages, { role: 'tool', content: '{"password":"private-value"}', tool_call_id: 'ref' }
      ], [{ type: 'function', function: { name: 'example', description: 'support@example.net' } }])
      expect(requests).toHaveLength(3)
      for (const request of requests) {
        expect(request.auth).toBe('Bearer fixture')
        expect(request.body).not.toMatch(/@example\.net|private-value/)
        expect(JSON.parse(request.body).messages[0].content).toContain('[邮箱]')
      }
    } finally {
      server.close()
      server.closeAllConnections()
    }
  })

  it('verifies a real SSH host key and round-trips a command without running a shell', async () => {
    const key = utils.generateKeyPairSync('ed25519')
    const server = new Server({ hostKeys: [key.private] }, client => {
      client.on('error', () => undefined)
      client.on('authentication', auth => {
        if (auth.method === 'password' && auth.username === 'fixture' && auth.password === 'test') auth.accept()
        else auth.reject()
      })
      client.on('ready', () => client.on('session', accept => {
        accept().on('exec', (approve, _reject, info) => {
          const channel = approve()
          channel.write('received ' + info.command)
          channel.exit(0)
          channel.end()
        })
      }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = (server.address() as { port: number }).port
    const host = '127.0.0.1'
    const hosts: Record<string, string> = {}
    const ssh = new SshService({ getKnownHosts: () => hosts } as never)
    const connection = { id: 'fixture', kind: 'ssh', config: { host, port, username: 'fixture', timeoutMs: 3000 } } as Connection
    const secrets = { password: 'test' }
    try {
      await expect(ssh.connect(connection, secrets)).rejects.toMatchObject({ reason: 'unknown' })
      const blob = Buffer.from(key.public.split(' ')[1], 'base64')
      hosts[host + ':' + port] = 'SHA256:' + createHash('sha256').update(blob).digest('hex')
      const result = await ssh.exec(connection, secrets, 'fixture-status', 3000)
      expect(result).toMatchObject({ stdout: 'received fixture-status', code: 0 })
    } finally {
      ssh.disconnectAll()
      server.close()
    }
  })

  it('routes identical SSE IDs independently and cancels only the requesting window', async () => {
    const streams = new WindowStreams({} as never, { buildVariableScope: () => ({}) } as never)
    const responses = new Map<string, import('node:http').ServerResponse>()
    const server = createServer((req, res) => {
      responses.set(req.url!, res)
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: ' + req.url + '\n\n')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const open = (path: string) => {
      const events: ApiStreamEvent[] = []
      const sender = Object.assign(new EventEmitter(), {
        send: (_channel: string, event: ApiStreamEvent) => events.push(event), isDestroyed: () => false
      }) as unknown as Electron.WebContents
      const service = streams.forWindow(sender)
      const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + path
      service.startSse({ streamId: 'same', request: { method: 'GET', url } } as ApiStreamRequest, streams.eventsFor(sender))
      return { service, events, messages: () => events.filter(e => e.type === 'message').map(e => e.data) }
    }
    try {
      const a = open('/one')
      const b = open('/two')
      await vi.waitFor(() => expect([a.messages(), b.messages()]).toEqual([['/one'], ['/two']]))
      a.service.cancelSse('same')
      await vi.waitFor(() => expect(a.events.at(-1)?.type).toBe('close'))
      responses.get('/two')!.end('data: next\n\n')
      await vi.waitFor(() => expect(b.messages()).toEqual(['/two', 'next']))
      expect(a.messages()).toEqual(['/one'])
    } finally {
      streams.closeAll()
      server.close()
      server.closeAllConnections()
    }
  })

  it('recomputes cookies for each redirect and clears them on expiry', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: '/app/result', 'Set-Cookie': [
          'n=visible; Path=/app', 'other=excluded; Path=/elsewhere',
          'secure=private; Path=/; Secure', 'expired=old; Max-Age=0'
        ] })
      }
      if (req.url === '/clear') res.setHeader('Set-Cookie', 'n=gone; Max-Age=0; Path=/app')
      res.end(req.headers.cookie ?? '')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
      const jar = new SessionCookies()
      const request = async (path: string) => (await jar.send(base + path, { redirect: 'follow' }, fetch)).text()
      expect(await request('/start')).toBe('n=visible')
      expect(await request('/other')).toBe('')
      await request('/clear')
      expect(await request('/app/result')).toBe('')
      expect(jar.list().map(c => c.name)).not.toContain('expired')
    } finally {
      server.close()
    }
  })
})

// Explicitly opt in with a disposable local PostgreSQL instance. No existing connection profiles are used.
if (process.env.WB_TEST_PG_HOST) {
  it('cancels only one of two concurrent queries on the same PostgreSQL pool', async () => {
    const db = new PostgresAdapter('fixture', {
      host: process.env.WB_TEST_PG_HOST, port: Number(process.env.WB_TEST_PG_PORT || 5432),
      database: 'postgres', username: 'postgres'
    }, { password: process.env.WB_TEST_PG_PASSWORD || '' })
    const registry = new QueryRegistry()
    const tag = randomUUID()
    try {
      await db.connect()
      const run = (id: string, seconds: number) => registry.run(1, id, control =>
        db.query('SELECT pg_sleep(' + seconds + '), 42 AS answer /* ' + tag + ' */', { control }))
      const first = run('first', 5)
      const second = run('second', 1)
      await vi.waitFor(async () => {
        const active = await db.queryStrict(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE state='active' AND query LIKE $1",
          ['SELECT pg_sleep(%' + tag + '%'])
        expect(active.rows[0].n).toBe(2)
      })
      expect(await registry.cancel(1, 'first')).toBe(true)
      expect((await first).error?.code).toBe('57014')
      expect((await second).rows[0].answer).toBe(42)
      expect((await db.queryStrict('SELECT 1 AS n')).rows[0].n).toBe(1)
    } finally {
      await db.close()
    }
  })
}
