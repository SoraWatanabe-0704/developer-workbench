import type { Connection, PortForwardRule, PortForwardStatus } from './types'

export const modes = ['local', 'remote', 'dynamic'] as const
export const maxJumps = 5
export const retryDelays = [1000, 2000, 4000, 8000, 16000, 30000]
export const loopback = '127.0.0.1'

export function cleanRule(input: PortForwardRule): PortForwardRule {
  const { connectionId, localPort, mode = 'local', jumpIds = [] } = input
  const name = input.name.trim()
  if (!name || name.length > 100 || !modes.includes(mode)) throw new Error('Invalid forwarding rule')
  if (!Array.isArray(jumpIds) || jumpIds.length > maxJumps || ![...jumpIds, connectionId].every(id => typeof id === 'string' && id) ||
    new Set([...jumpIds, connectionId]).size !== jumpIds.length + 1) throw new Error('Invalid SSH route')
  const remoteHost = mode === 'dynamic' ? '' : mode === 'remote' ? loopback : input.remoteHost.trim()
  const remotePort = mode === 'dynamic' ? 0 : input.remotePort
  if (!Number.isInteger(localPort) || localPort < 0 || localPort > 65535) throw new Error('Invalid listener port')
  if (mode !== 'dynamic' && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535 ||
    !remoteHost || /[\s/\\\0]/.test(remoteHost) || remoteHost.length > 255)) throw new Error('Invalid forwarding target')
  return { id: input.id, name, connectionId, jumpIds: [...jumpIds], mode, localHost: loopback, localPort, remoteHost, remotePort,
    autoStart: input.autoStart === true, reconnect: input.reconnect === true, notify: input.notify !== false }
}

// Export references to SSH profiles, never their configuration, credentials, or runtime data.
export function exportRules(rules: PortForwardRule[], servers: Connection[]) {
  const names = new Map(servers.filter(s => s.kind === 'ssh').map(s => [s.id, s.name]))
  const ref = (id: string) => ({ id, name: names.get(id) })
  return JSON.stringify({ format: 'workbench.ssh-forwards', version: 1, rules: rules.map(input => {
    const { id, connectionId, jumpIds, ...fields } = cleanRule(input)
    return { ...fields, server: ref(connectionId), via: jumpIds.map(ref) }
  }) }, null, 2)
}

export function importRules(text: string, connections: Connection[]): PortForwardRule[] {
  const payload = JSON.parse(text)
  if (payload?.format !== 'workbench.ssh-forwards' || payload.version !== 1 ||
    !Array.isArray(payload.rules) || !payload.rules.length || payload.rules.length > 500) throw new Error('Invalid forwarding file (1–500 rules)')
  const servers = connections.filter(c => c.kind === 'ssh')
  const resolve = (ref: { id: string; name: string }) => {
    const exact = servers.find(s => s.id === ref.id)
    if (exact) return exact.id
    const named = servers.filter(s => s.name === ref.name)
    if (named.length !== 1) throw new Error('SSH profile missing or ambiguous: ' + String(ref.name).slice(0, 100))
    return named[0].id
  }
  type Reference = { id: string; name: string }
  type Imported = PortForwardRule & { server: Reference; via: Reference[] }
  return payload.rules.map((item: Imported) => cleanRule({
    id: '', connectionId: resolve(item.server), jumpIds: item.via.map(resolve),
    localHost: loopback, name: item.name, mode: item.mode, localPort: item.localPort, remoteHost: item.remoteHost,
    remotePort: item.remotePort, autoStart: false, reconnect: item.reconnect, notify: item.notify
  }))
}

export function issueCode(error?: string) {
  if (!error) return 'none'
  if (/EADDRINUSE|Unable to bind/i.test(error)) return 'bind'
  if (/SSH_DISCONNECTED|connection closed/i.test(error)) return 'disconnect'
  if (/指纹|host key/i.test(error)) return 'fingerprint'
  if (/authentication|permission denied/i.test(error)) return 'authentication'
  if (/timeout|timed out/i.test(error)) return 'timeout'
  if (/refused|ECONNREFUSED/i.test(error)) return 'refused'
  if (/administratively|prohibited|denied/i.test(error)) return 'policy'
  if (/ENOTFOUND|EAI_AGAIN/i.test(error)) return 'dns'
  return 'other'
}

export function diagnosticSummary(rule: PortForwardStatus) {
  return { mode: rule.mode, status: rule.status, issue: issueCode(rule.error), hops: rule.jumpIds.length,
    automaticPort: !rule.localPort, activeConnections: rule.connections, retries: rule.retries,
    reconnect: rule.reconnect, sentData: rule.uploaded > 0, receivedData: rule.downloaded > 0 }
}
