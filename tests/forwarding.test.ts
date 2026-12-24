import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { cleanRule, diagnosticSummary, exportRules, importRules, loopback } from '../src/shared/forwarding'
import { SshPortForwardManager } from '../src/main/services/sshPortForward'
import type { Connection, PortForwardRule, PortForwardStatus } from '../src/shared/types'
import type { ConnectionManager, OperationLogger } from '../src/main/services/coreStores'
import type { SshService } from '../src/main/services/sshService'
import type { LocalDatabase } from '../src/main/infrastructure/database'

const base: PortForwardRule = {
  name: 'Internal', id: 'local', connectionId: 'db', mode: 'local', jumpIds: ['gateway'], localHost: loopback,
  localPort: 0, remoteHost: 'internal.example', remotePort: 5432, notify: true, reconnect: true, autoStart: true
}
const profiles = ['gateway', 'db'].map(id => ({
  id, name: id.toUpperCase(), kind: 'ssh', config: { username: 'sensitive-user' }, secretKeys: ['password']
} as Connection))

describe('SSH forwarding rules', () => {
  it('forces loopback listeners, normalizes destinations and rejects cyclic or invalid routes', () => {
    expect(cleanRule({ ...base, mode: 'remote', localHost: '0.0.0.0' })).toMatchObject({ localHost: loopback, remoteHost: loopback })
    expect(cleanRule({ ...base, mode: 'dynamic' })).toMatchObject({ remoteHost: '', remotePort: 0 })
    expect(() => cleanRule({ ...base, jumpIds: ['gateway', 'gateway'] })).toThrow()
    expect(() => cleanRule({ ...base, jumpIds: ['db'] })).toThrow()
    expect(() => cleanRule({ ...base, jumpIds: ['1','2','3','4','5','6'] })).toThrow()
    expect(() => cleanRule({ ...base, localPort: -1 })).toThrow()
    expect(() => cleanRule({ ...base, remotePort: 65536 })).toThrow()
  })

  it('exports only configuration and remaps unique profile names with auto-start off', () => {
    const rule = { ...base, error: 'private message', uploaded: 44, boundPort: 6422, secret: 'sensitive' }
    const text = exportRules([rule], profiles)
    expect(text).not.toMatch(/private message|secret|password|sensitive|boundPort|uploaded|6422/)
    const other = profiles.map(p => ({ ...p, id: p.id + '-new' }))
    expect(importRules(text, other)).toEqual([{ ...base, id: '', connectionId: 'db-new', jumpIds: ['gateway-new'], autoStart: false }])
    expect(() => importRules(text, [])).toThrow()
    expect(() => importRules(text, [...other, ...other])).toThrow()
    expect(() => importRules(text.replace('"version": 1', '"version": 2'), profiles)).toThrow()
  })

  it('sends diagnostic categories without endpoint identities or raw error messages', () => {
    const summary = diagnosticSummary({ ...base, status: 'error', error: 'ECONNREFUSED private-host:5432' } as PortForwardStatus)
    expect(summary.issue).toBe('refused')
    expect(JSON.stringify(summary)).not.toMatch(/ECONNREFUSED|private-host|5432|internal|gateway/i)
  })

  it('restores legacy rules stopped, auto-starts opted-in rules and cancels retries when a jump is disconnected', async () => {
    const saved = [
      { ...base, options: JSON.stringify({ autoStart: true, reconnect: true, jumpIds: base.jumpIds }) },
      { id: 'legacy', name: 'old', connectionId: 'db', localPort: 0, remoteHost: loopback, remotePort: 8080, options: '{}' }
    ]
    const db = { all: () => saved.map(({id,name,connectionId,localPort,remoteHost,remotePort,options}) =>
      ({id,name,connectionId,localPort,remoteHost,remotePort,options})) } as unknown as LocalDatabase
    const client = Object.assign(new EventEmitter(), { end: vi.fn() })
    const forwardingClient = vi.fn().mockResolvedValue(client)
    const conns = { getWithSecrets: (id: string) => ({ connection: profiles.find(p => p.id === id), secrets: {} }), get: () => profiles[1] }
    const manager = new SshPortForwardManager({forwardingClient} as unknown as SshService, conns as unknown as ConnectionManager,
      {log: vi.fn()} as unknown as OperationLogger, db)
    const notify = vi.fn()
    manager.on('notice', notify)
    try {
      manager.startSaved()
      await vi.waitFor(() => expect(manager.list()[0].status).toBe('running'))
      expect(forwardingClient).toHaveBeenCalledTimes(1)
      expect(manager.list()[1]).toMatchObject({ mode: 'local', status: 'stopped', autoStart: false, jumpIds: [] })
      client.emit('close')
      expect(manager.list()[0].status).toBe('retrying')
      expect(notify).toHaveBeenCalledTimes(1)
      manager.stopByConnection('gateway')
      expect(manager.list()[0].status).toBe('stopped')
    } finally { manager.stopAll() }
  })
})
