import { EventEmitter } from 'node:events'
import { describe, it, expect, vi } from 'vitest'
import { outboundMessages } from '../src/main/services/ai/outbound'
import { approvedSshExec } from '../src/main/services/ssh/approvedExec'
import { QueryControl, QueryRegistry } from '../src/main/services/database/queryControl'
import { WindowStreams } from '../src/main/services/api/apiStreamService'
import { SessionCookies } from '../src/main/services/api/cookies'
import { gridWindow } from '../src/renderer/src/lib/gridWindow'
import { DEFAULT_SETTINGS } from '../src/shared/types'
import en from '../src/renderer/src/lib/locales/en-US.json'
import zh from '../src/renderer/src/lib/locales/zh-CN.json'
import zhTw from '../src/renderer/src/lib/locales/zh-TW.json'
import ja from '../src/renderer/src/lib/locales/ja-JP.json'
import trTw from '../src/renderer/src/lib/locales/tr-tw.json'
import trJa from '../src/renderer/src/lib/locales/tr-ja.json'
import type { AppContext } from '../src/main/appContext'

describe('Model boundary', () => {
  it('redacts prompts, nested tool results and serialized arguments without changing actual local inputs', () => {
    const messages = [
      { role: 'system', content: 'account demo@example.org' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'ref', function: { name: 'run', arguments: '{"password":"sensitive","id":9}' } }] },
      { role: 'tool', tool_call_id: 'ref', content: '{"rows":[{"phone":13812345678,"access_token":"secret_value"}]}' },
      { role: 'user', content: 'Result\n{"password":"embedded secret"}' }
    ]
    const result = outboundMessages(messages)
    expect(JSON.stringify(result)).not.toMatch(/demo@|13812345678|secret_value|sensitive|embedded secret/)
    expect(result[2].tool_call_id).toBe('ref')
    expect(JSON.parse(result[1].tool_calls![0].function.arguments)).toEqual({ id: 9, password: '[密钥]' })
    expect(messages[1].tool_calls![0].function.arguments).toContain('sensitive')
    expect(outboundMessages(messages, { enabled: false, rules: [] })).toEqual(messages)
  })

  it('does not expose unmatched tails from overlapping or excessive matches', () => {
    const settings = { enabled: true, rules: ['abc', 'bcde'].map(pattern => ({
      id: pattern, name: pattern, pattern, enabled: true, replacement: 'X'
    })) }
    const redact = (content: string) => outboundMessages([{ role: 'user', content }], settings)[0].content
    expect(redact('abcde')).toBe('X')
    expect(redact('abc'.repeat(50001))).not.toContain('abc')
  })

  it('applies custom rules to tool data', () => {
    const rules = [{ id: 'tag', name: 'tag', pattern: 'PROJECT-\\d+', replacement: 'hidden', enabled: true }]
    expect(outboundMessages([{ role: 'tool', content: 'PROJECT-123' }], { enabled: true, rules })[0].content).toBe('hidden')
  })
})

describe('SSH command boundary', () => {
  function fixture(prod = false) {
    const exec = vi.fn(async () => ({ code: 0, durationMs: 1, stdout: 'private output' }))
    const log = vi.fn()
    const ctx = {
      requireSsh: () => ({ connection: { name: 'demo', config: {}, environmentId: 'env' }, secrets: {} }),
      envs: { get: () => ({ isProduction: prod }) },
      settings: { get: () => DEFAULT_SETTINGS }, opLog: { log }, ssh: { exec }
    } as unknown as AppContext
    return { ctx, exec, log }
  }

  it('denies high risk in production even when already confirmed', async () => {
    const { ctx, exec } = fixture(true)
    const approve = vi.fn(async () => true)
    await expect(approvedSshExec(ctx, 'id', 'reboot', true, true, approve)).rejects.toThrow(/生产/)
    expect(approve).not.toHaveBeenCalled()
    expect(exec).not.toHaveBeenCalled()
  })

  it('requires intent and native confirmation, never logs command or output', async () => {
    const { ctx, exec, log } = fixture()
    const run = (confirmed: boolean, approved: boolean) =>
      approvedSshExec(ctx, 'id', 'echo private-input', confirmed, true, async () => approved)
    await expect(run(false, true)).rejects.toThrow()
    await expect(run(true, false)).rejects.toThrow()
    await run(true, true)
    expect(exec).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(log.mock.calls)).not.toContain('private')
  })
})

describe('Query ownership', () => {
  it('isolates tabs and windows even with an identical request ID', async () => {
    const registry = new QueryRegistry()
    const interrupts = [vi.fn(), vi.fn(), vi.fn()]
    let finish!: () => void
    const wait = new Promise<void>(resolve => { finish = resolve })
    const tasks = interrupts.map((interrupt, index) =>
      registry.run(index === 2 ? 2 : 1, index === 1 ? 'b' : 'a', async control => {
        control.attach(async () => interrupt())
        await wait
        await control.detach()
        return control.cancelled
      }))
    await expect(registry.run(1, 'a', async () => 0)).rejects.toThrow()
    await registry.cancel(1, 'a')
    expect(interrupts.map(f => f.mock.calls.length)).toEqual([1, 0, 0])
    finish()
    expect(await Promise.all(tasks)).toEqual([true, false, false])
    expect(await registry.cancel(1, 'a')).toBe(false)
  })

  it('distinguishes a refused interrupt from a successful cancellation', async () => {
    const control = new QueryControl()
    control.attach(async () => { throw new Error('permission denied') })
    await expect(control.cancel()).rejects.toThrow('permission denied')
    await control.detach()
    expect(control.interruptFailed).toBe(true)
    expect(() => control.check()).toThrow()
  })

  it('stops queued queries and keeps a checked-out handle until interruption finishes', async () => {
    const queued = new QueryControl()
    await queued.cancel()
    expect(() => queued.attach(async () => {})).toThrow()
    const running = new QueryControl()
    let release!: () => void
    running.attach(() => new Promise<void>(resolve => { release = resolve }))
    const pending = running.cancel()
    const done = vi.fn()
    const detach = running.detach().then(done)
    await Promise.resolve()
    expect(done).not.toHaveBeenCalled()
    release()
    await Promise.all([pending, detach])
    expect(done).toHaveBeenCalledOnce()
  })
})

it('isolates stream events and controls and drops late events after a window closes', () => {
  const streams = new WindowStreams({} as never, {} as never)
  const window = () => Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false }) as unknown as Electron.WebContents
  const a = window(), b = window()
  const service = streams.forWindow(a)
  const close = vi.spyOn(service, 'closeAll')
  expect(service).not.toBe(streams.forWindow(b))
  const send = streams.eventsFor(a)
  send({ id: 'one', type: 'open' })
  a.emit('destroyed')
  send({ id: 'one', type: 'message', data: 'late' })
  expect(close).toHaveBeenCalledOnce()
  expect(a.send).toHaveBeenCalledOnce()
  expect(b.send).not.toHaveBeenCalled()
})

it('scopes WebSocket send, close and message events to the owning window', () => {
  const sockets: MockSocket[] = []
  class MockSocket extends EventTarget {
    constructor() { super(); sockets.push(this) }
    send = vi.fn()
    close = vi.fn(() => this.dispatchEvent(new Event('close')))
  }
  vi.stubGlobal('WebSocket', MockSocket)
  const streams = new WindowStreams({} as never, { buildVariableScope: () => ({}) } as never)
  try {
    const open = () => {
      const sender = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false }) as unknown as Electron.WebContents
      const service = streams.forWindow(sender)
      service.wsConnect({ wsId: 'same', url: 'ws://localhost', headers: [] }, streams.eventsFor(sender))
      return { sender, service }
    }
    const a = open()
    const b = open()
    a.service.wsSend('same', 'one')
    expect(sockets[0].send).toHaveBeenCalledWith('one')
    expect(sockets[1].send).not.toHaveBeenCalled()
    sockets[1].dispatchEvent(new MessageEvent('message', { data: 'two' }))
    expect(b.sender.send).toHaveBeenCalledWith('api:streamEvent', { id: 'same', type: 'message', data: 'two' })
    expect(a.sender.send).not.toHaveBeenCalled()
    a.sender.emit('destroyed')
    expect(sockets[0].close).toHaveBeenCalledOnce()
    expect(sockets[1].close).not.toHaveBeenCalled()
    expect(b.service.wsSend('same', 'more')).toBe(true)
  } finally {
    streams.closeAll()
    vi.unstubAllGlobals()
  }
})

it('does not extend cookie Max-Age when a cookie is read', async () => {
  vi.useFakeTimers()
  try {
    const cookies = new SessionCookies()
    const url = 'https://example.org/'
    await cookies.send(url, {}, async () => new Response('', { headers: { 'Set-Cookie': 'short=1; Max-Age=10' } }))
    const read = async () => (await cookies.send(url, {}, async (_, init) =>
      new Response(new Headers(init.headers).get('cookie') || ''))).text()
    vi.advanceTimersByTime(8000)
    expect(await read()).toBe('short=1')
    vi.advanceTimersByTime(3000)
    expect(await read()).toBe('')
    expect(cookies.list()).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

it('respects explicit cookies, domain scoping, expiry and Secure', async () => {
  const cookies = new SessionCookies()
  const seen: string[] = []
  const send = async (url: string, options: RequestInit) => {
    seen.push(new Headers(options.headers).get('cookie') || '')
    return new Response('', { headers: url.endsWith('set') ? [
      ['Set-Cookie', 'a=1; Domain=example.org; Secure; Path=/'],
      ['Set-Cookie', 'b=2; Path=/'],
      ['Set-Cookie', 'old=3; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      ['Set-Cookie', 'c=4; Domain=other.org']
    ] : [] })
  }
  await cookies.send('https://a.example.org/set', {}, send)
  await cookies.send('https://b.example.org/', {}, send)
  await cookies.send('http://a.example.org/', {}, send)
  await cookies.send('https://a.example.org/', { headers: { cookie: 'manual=1' } }, send)
  cookies.clear()
  await cookies.send('https://a.example.org/', {}, send)
  expect(seen).toEqual(['', 'a=1', 'b=2', 'manual=1', ''])
})

it('bounds virtual rows and keeps the last row reachable after resizing', () => {
  expect(gridWindow(20, 0, 300, 24)).toEqual({ start: 0, end: 20 })
  const last = gridWindow(5000, 120000, 300, 24)
  expect(last.end).toBe(5000)
  expect(last.end - last.start).toBeLessThan(60)
})

it('keeps every UI key and interpolation slot in sync across locales', () => {
  const keys = Object.keys(en).sort()
  expect(Object.keys(zh).sort()).toEqual(keys)
  expect(Object.keys(zhTw).sort()).toEqual(keys)
  expect(Object.keys(ja).sort()).toEqual(keys)
  const slots = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort()
  for (const key of keys) {
    for (const [name, catalog] of [
      ['zh-CN', zh],
      ['zh-TW', zhTw],
      ['ja-JP', ja]
    ] as const) {
      expect(catalog[key as keyof typeof catalog].trim(), `${name}:${key}`).toBeTruthy()
      expect(slots(catalog[key as keyof typeof catalog]), `${name}:${key}`).toEqual(slots(en[key as keyof typeof en]))
    }
  }
})

it('keeps the inline tr() dictionaries in sync', () => {
  expect(Object.keys(trJa).sort()).toEqual(Object.keys(trTw).sort())
  for (const key of Object.keys(trTw)) {
    expect(trTw[key as keyof typeof trTw].trim(), `zh-TW:${key}`).toBeTruthy()
    expect(trJa[key as keyof typeof trJa].trim(), `ja-JP:${key}`).toBeTruthy()
  }
})

