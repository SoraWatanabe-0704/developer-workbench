import { writeFileSync } from 'fs'
import type { RemoteFileWriteRequest } from '../../shared/types'
import type { AppContext } from '../appContext'
import { registerTerminals } from '../services/terminalIpc'
import { approvedSshExec } from '../services/ssh/approvedExec'
import { SshHostKeyError } from '../services/ssh/sshClient'
import type { Register, ApprovalFor } from './registration'

export function registerRemote(ctx: AppContext, h: Register, approvalFor: ApprovalFor): void {
  // ---------------------------------- SSH ----------------------------------

  h('ssh:connect', async (_e, connectionId: string) => {
    const cws = ctx.conns.getWithSecrets(connectionId)
    if (!cws) throw new Error('连接不存在')
    const session = await ctx.ssh.connect(cws.connection, cws.secrets)
    ctx.opLog.log({ module: 'ssh', connectionId, connectionName: cws.connection.name, environment: ctx.envs.get(cws.connection.environmentId)?.name ?? null, action: 'SSH 连接', target: `${session.host}:${session.port}`, result: 'success', userConfirmed: true })
    return { connectionId, host: session.host, port: session.port, username: session.username, connectedAt: session.connectedAt }
  })
  h('ssh:disconnect', (_e, connectionId: string) => {
    ctx.portForward.stopByConnection(connectionId)
    ctx.ssh.disconnect(connectionId)
    return true
  })
  h('ssh:forwardImport', (_e, text: string) => ctx.portForward.importFile(text))
  h('ssh:forwardSave', (_e, rule: import('../../shared/types').PortForwardRule) => ctx.portForward.save(rule))
  h('ssh:forwardRemove', (_e, id: string) => ctx.portForward.remove(id))
  h('ssh:forwardStart', (_e, id: string) => ctx.portForward.start(id))
  h('ssh:forwardRestart', (_e, id: string) => ctx.portForward.restart(id))
  h('ssh:forwardCheck', (_e, port: number) => ctx.portForward.checkPort(port))
  h('ssh:forwardTest', async (_e, rule: import('../../shared/types').PortForwardRule) => {
    try { return await ctx.portForward.test(rule) } catch (e) {
      if (e instanceof SshHostKeyError && e.reason === 'unknown') {
        return { host: e.host, port: e.port, fingerprint: e.fingerprint, reason: e.reason }
      }
      throw e
    }
  })
  h('ssh:forwardStop', (_e, id: string) => ctx.portForward.stop(id))
  h('ssh:forwardList', () => ctx.portForward.list())
  h('ssh:status', (_e, connectionId: string) => ({ connected: ctx.ssh.isConnected(connectionId) }))
  h('ssh:exec', (event, connectionId: string, command: string, confirmed: boolean, aiGenerated: boolean) =>
    approvedSshExec(ctx, connectionId, command, confirmed, !!aiGenerated, approvalFor(event)))

  // -------------------------------- Terminal -------------------------------

  registerTerminals(ctx,h,approvalFor)

  // ---------------------------------- SFTP ---------------------------------

  h('sftp:list', async (_e, connectionId: string, path: string) => {
    const cws = ctx.requireSsh(connectionId)
    return ctx.sftp.list(cws.connection, cws.secrets, path)
  })
  h('sftp:stat', async (_e, connectionId: string, path: string) => {
    const cws = ctx.requireSsh(connectionId)
    return ctx.sftp.stat(cws.connection, cws.secrets, path)
  })
  h('sftp:mkdir', async (_e, connectionId: string, path: string) => {
    const cws = ctx.requireSsh(connectionId)
    await ctx.sftp.mkdir(cws.connection, cws.secrets, path)
    return true
  })
  h('sftp:rename', async (_e, connectionId: string, oldPath: string, newPath: string) => {
    const cws = ctx.requireSsh(connectionId)
    await ctx.sftp.rename(cws.connection, cws.secrets, oldPath, newPath)
    return true
  })
  h('sftp:delete', async (_e, connectionId: string, path: string, recursive = true) => {
    const cws = ctx.requireSsh(connectionId)
    await ctx.sftp.delete(cws.connection, cws.secrets, path, recursive)
    ctx.opLog.log({ module: 'sftp', connectionId, connectionName: cws.connection.name, action: '删除远程文件', target: path, result: 'success', userConfirmed: true })
    return true
  })
  h('sftp:readFile', async (_e, connectionId: string, path: string, offset?: number, length?: number) => {
    const cws = ctx.requireSsh(connectionId)
    return ctx.sftp.readFileChunk(cws.connection, cws.secrets, path, offset ?? 0, length ?? 256 * 1024)
  })
  h('sftp:writeFile', async (_e, req: RemoteFileWriteRequest) => {
    const cws = ctx.requireSsh(req.connectionId)
    const res = await ctx.sftp.writeFile(cws.connection, cws.secrets, req)
    ctx.opLog.log({ module: 'sftp', connectionId: req.connectionId, connectionName: cws.connection.name, action: '保存远程文件', target: req.path, result: 'success', userConfirmed: true })
    return res
  })
  h('sftp:readLocal', async (_e, path: string, offset?: number, length?: number) => ctx.sftp.readLocalText(path, offset ?? 0, length ?? 256 * 1024))
  h('sftp:writeLocal', async (_e, path: string, content: string) => {
    writeFileSync(path, content, 'utf8')
    return true
  })
  h('sftp:localStat', async (_e, path: string) => ctx.sftp.localStat(path))
  h('sftp:localList', async (_e, path: string) => ctx.sftp.listLocal(path))
  h('app:home', () => require('os').homedir())
  h('sftp:search', async (_e, connectionId: string, rootPath: string, keyword: string) => {
    const cws = ctx.requireSsh(connectionId)
    return ctx.sftp.search(cws.connection, cws.secrets, rootPath, keyword)
  })
  h('sftp:upload', async (_e, connectionId: string, localPath: string, remotePath: string, transferId: string) => {
    const cws = ctx.requireSsh(connectionId)
    await ctx.sftp.upload(cws.connection, cws.secrets, localPath, remotePath, transferId)
    return true
  })
  h('sftp:download', async (_e, connectionId: string, remotePath: string, localPath: string, transferId: string) => {
    const cws = ctx.requireSsh(connectionId)
    await ctx.sftp.download(cws.connection, cws.secrets, remotePath, localPath, transferId)
    return true
  })
  h('sftp:cancelTransfer', (_e, transferId: string) => {
    ctx.sftp.cancelTransfer(transferId)
    return true
  })
}
