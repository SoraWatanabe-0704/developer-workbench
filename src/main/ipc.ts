import { monitoring } from '../shared/dbStudio'
import { SqlJobs } from './services/sqlJobs'
import * as kafka from './services/kafka'
import type { KafkaQuery, KafkaSend } from '../shared/kafka'
import { adjustFont, type FontScope } from '../shared/fonts'
import { globalShortcut, ipcMain, dialog, BrowserWindow, app, session } from 'electron'
import { QueryRegistry } from './services/database/queryControl'
import { randomUUID } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
import { basename } from 'path'
import type {
  AiAgentExecRequest,
  AiAgentStepRequest,
  AiChatRequest,
  ApiSendOptions,
  AppSettings,
  Connection,
  ConnectionInput,
  ConnectionTestResult,
  EsDslRequest,
  RemoteFileWriteRequest,
  RowMutationRequest,
  SqlExecuteRequest,
  TableDataRequest,
  TerminalCreateRequest,
  WindowInitPayload,
  WorkspaceTab
} from '../shared/types'
import type { AppContext } from './appContext'
import { DiagramStore } from './services/diagrams'
import { StudioRuntime } from './services/studio/runtime'
import { registerTerminals } from './services/terminalIpc'
import { approvedSshExec, type ApproveCommand } from './services/ssh/approvedExec'
import { connectSshClient, SshHostKeyError } from './services/ssh/sshClient'
import { chatCompletionStream } from './services/ai/gateway'
import { runAgentStep, execAgentTool } from './services/ai/agent'
import { importPostmanCollection } from './services/api/postman'
import { importOpenApi, generateOpenApi } from './services/api/openapi'
import { exportPostmanCollection } from './services/api/postman'
import { SSH_HOST_KEY_PREFIX } from './appContext'
import { parseEnvConnections } from './services/connectionImporter'
import { localeText } from '../shared/locale'
import { ensureDemoDatabase } from './services/demoService'
import { createAppWindow, getPrimaryWindow, markWindowRendererReady } from './windowManager'

type Handler = (event: Electron.IpcMainInvokeEvent, ...args: never[]) => unknown

export function registerIpc(ctx: AppContext): void {
  const applyProxy = (proxyUrl?: string): void => {
    try {
      void session.defaultSession.setProxy({ proxyRules: proxyUrl?.trim() ? proxyUrl.trim() : 'system' })
    } catch {
      /* ignore */
    }
  }
  applyProxy(ctx.settings.get().apiProxyUrl)
  const h = (channel: string, fn: Handler): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        const data = await fn(event, ...(args as never[]))
        return { ok: true, data }
      } catch (e) {
        const err = e as Error & { code?: string }
        return { ok: false, error: err?.message || String(e), code: err?.code }
      }
    })
  }

  // ---------------------------------- App ----------------------------------

  const isPrimary = (event: Electron.IpcMainInvokeEvent): boolean => getPrimaryWindow()?.webContents === event.sender
  h('app:info', (event) => ({
    isPrimary: isPrimary(event),
    version: app.getVersion(),
    platform: process.platform,
    userData: app.getPath('userData'),
    logFile: ctx.fileLog.getLogFilePath(),
    usingSystemKeychain: ctx.secure.isUsingSystemKeychain()
  }))
  h('app:openPath', (_e, p: string) => {
    void p
    return true
  })
  h('app:createDemoDb', () => {
    const filePath = ensureDemoDatabase(app.getPath('userData'))
    const existing = ctx.conns.list().find((c) => c.kind === 'sqlite' && c.config.filePath === filePath)
    if (existing) {
      ctx.broadcast('connections:changed', null)
      return existing
    }
    const devEnv = ctx.envs.list().find((e) => e.type === 'development') ?? null
    const conn = ctx.conns.create({
      kind: 'sqlite',
      name: '示例数据库（Demo）',
      group: '示例',
      environmentId: devEnv?.id ?? null,
      favorite: true,
      remark: '内置示例 SQLite 数据库（users / products / orders）',
      config: { filePath }
    })
    ctx.opLog.log({ module: 'connections', connectionId: conn.id, connectionName: conn.name, action: '创建示例数据库', target: filePath, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return conn
  })

  // ------------------------------- Settings --------------------------------

  // Only the explicitly enabled toolbox shortcut is registered with the OS.
  let globalTool = ''
  const configureTool = (enabled:boolean, combo:string) => {
    const next = enabled ? combo.replace(/^Mod\+/, 'CommandOrControl+') : ''
    if (next === globalTool) return
    if (next) {
      if (!/^(CommandOrControl|Alt)\+/.test(next)) throw Error('系统快捷键需要 Ctrl / ⌘ 或 Alt 修饰键')
      if (!globalShortcut.register(next, () => {
        const win=ctx.getWindow()
        if (!win) {
          createAppWindow(ctx,{primary:true,init:{tabs:[{type:'studio',title:'Toolbox',params:{path:'tools'}}]}})
          return
        }
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        win.webContents.send('studio:open',null)
      })) throw Error('系统快捷键冲突，请更换按键')
    }
    if (globalTool) globalShortcut.unregister(globalTool)
    globalTool=next
  }
  const prefs=ctx.settings.get()
  if(prefs.studioGlobal){
    try{configureTool(true,prefs.shortcuts.studio)}catch{ctx.settings.update({studioGlobal:false})}
  }
  app.once('will-quit',()=>{if(globalTool)globalShortcut.unregister(globalTool)})
  h('settings:get', () => ctx.settings.get())
  h('settings:adjustFont', (_e, scope: FontScope, delta: -1 | 0 | 1) => {
    const saved = ctx.settings.update({ fontProfiles: adjustFont(ctx.settings.get(), scope, delta) })
    ctx.broadcast('settings:changed', saved)
    return saved.fontProfiles[scope]?.size ?? saved.editorFontSize
  })
  h('settings:update', (_e, patch: Partial<AppSettings>) => {
    if(patch.shortcuts||patch.studioGlobal!==undefined){
      const before=ctx.settings.get()
      configureTool(patch.studioGlobal??!!before.studioGlobal,patch.shortcuts?.studio??before.shortcuts.studio)
    }
    const saved = ctx.settings.update(patch)
    if ('apiProxyUrl' in patch) applyProxy(saved.apiProxyUrl)
    if ('mcpServerEnabled' in patch || 'mcpServerPort' in patch || 'mcpServerToken' in patch) {
      void ctx.mcpServer.apply().then(() => ctx.broadcast('mcp:status', ctx.mcpServer.status()))
    }
    // 多窗口：同步设置到其它窗口（主题、缩放、快捷键、SQL 模式等）
    ctx.broadcast('settings:changed', saved)
    return saved
  })

  // ----------------------------- Environments ------------------------------

  h('environments:list', () => ctx.envs.list())
  h('environments:create', (_e, input: { name: string; type: 'development' | 'testing' | 'staging' | 'production' | 'custom'; color?: string; isProduction?: boolean }) => {
    const env = ctx.envs.create(input)
    ctx.broadcast('environments:changed', null)
    return env
  })
  h('environments:update', (_e, id: string, patch: Record<string, unknown>) => {
    const env = ctx.envs.update(id, patch as never)
    ctx.broadcast('environments:changed', null)
    return env
  })
  h('environments:remove', (_e, id: string) => {
    const r = ctx.envs.remove(id)
    ctx.broadcast('environments:changed', null)
    return r
  })

  // ------------------------------ Connections ------------------------------

  h('connections:list', () => ctx.conns.list())
  h('connections:get', (_e, id: string) => ctx.conns.get(id) ?? null)

  const kafkaReads = new Map<string, { connectionId: string; abort: AbortController }>()
  const cleanupConnection = async (id: string): Promise<void> => {
    for (const read of kafkaReads.values()) if (read.connectionId === id) read.abort.abort()
    ctx.portForward.stopByConnection(id)
    await ctx.dbService.invalidate(id)
    ctx.ssh.disconnect(id)
    await ctx.redis.invalidate(id)
    await ctx.es.invalidate(id)
  }

  h('connections:create', async (_e, input: ConnectionInput) => {
    const conn = ctx.conns.create(input)
    ctx.opLog.log({ module: 'connections', connectionId: conn.id, connectionName: conn.name, action: '新建连接', target: `${conn.kind} · ${conn.name}`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return conn
  })
  h('connections:update', async (_e, input: ConnectionInput & { id: string }) => {
    await cleanupConnection(input.id)
    const conn = ctx.conns.update(input)
    ctx.opLog.log({ module: 'connections', connectionId: conn.id, connectionName: conn.name, action: '编辑连接', target: `${conn.kind} · ${conn.name}`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return conn
  })
  h('connections:remove', async (_e, id: string) => {
    const conn = ctx.conns.get(id)
    await cleanupConnection(id)
    ctx.conns.remove(id)
    ctx.portForward.forgetConnection(id)
    if (conn) ctx.opLog.log({ module: 'connections', connectionId: id, connectionName: conn.name, action: '删除连接', target: conn.name, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    return true
  })
  h('connections:duplicate', (_e, id: string) => {
    const dup = ctx.conns.duplicate(id)
    ctx.broadcast('connections:changed', null)
    return dup
  })
  h('connections:setFavorite', (_e, id: string, fav: boolean) => {
    ctx.conns.setFavorite(id, fav)
    ctx.broadcast('connections:changed', null)
    return true
  })
  h('connections:disconnect', async (_e, id: string) => {
    await cleanupConnection(id)
    return true
  })

  h('connections:test', async (_e, input: ConnectionInput & { id?: string }): Promise<ConnectionTestResult> => {
    let secrets: Record<string, string> = {}
    for (const [k, v] of Object.entries(input.secrets ?? {})) {
      if (v !== undefined && v !== null && String(v) !== '') secrets[k] = String(v)
    }
    if (input.id) {
      const existing = ctx.conns.getWithSecrets(input.id)
      if (existing) secrets = { ...existing.secrets, ...secrets }
    }
    const conn: Connection = {
      id: input.id || 'test',
      kind: input.kind,
      name: input.name || 'test',
      group: input.group ?? '',
      environmentId: input.environmentId ?? null,
      favorite: false,
      remark: input.remark ?? '',
      config: input.config,
      secretKeys: Object.keys(secrets),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    if (input.kind === 'ssh') {
      const start = performance.now()
      try {
        const endpoint = ctx.ssh.buildEndpoint(conn, secrets)
        let jump
        if (conn.config.jumpHost?.host) {
          jump = {
            host: conn.config.jumpHost.host,
            port: conn.config.jumpHost.port || 22,
            username: conn.config.jumpHost.username || 'root',
            authType: conn.config.jumpHost.authType || 'password',
            password: secrets['jumpHost.password'],
            passphrase: secrets['jumpHost.passphrase'],
            privateKeyPem: secrets['jumpHost.privateKeyPem'],
            privateKeyPath: conn.config.jumpHost.privateKeyPath,
            timeoutMs: conn.config.timeoutMs ?? 15000
          }
        }
        const { client, jumpClient } = await connectSshClient(endpoint, ctx.settings.getKnownHosts(), jump)
        client.end()
        jumpClient?.end()
        return { ok: true, message: 'SSH 连接成功', latencyMs: Math.round(performance.now() - start) }
      } catch (e) {
        const err = e as Error & { reason?: string; host?: string; port?: number; fingerprint?: string; previous?: string }
        if (err.name === 'SshHostKeyError') {
          return { ok: false, message: err.message, hostKey: { host: err.host ?? '', port: err.port ?? 22, fingerprint: err.fingerprint ?? '', reason: (err.reason as 'unknown' | 'mismatch') ?? 'unknown', previous: err.previous } }
        }
        return { ok: false, message: err.message || String(e) }
      }
    }
    if (input.kind === 'kafka') {
      const start = Date.now()
      for (const key of input.removeSecrets ?? []) delete secrets[key]
      const info = await kafka.cluster({ connection: conn, secrets })
      return { ok: true, message: 'Kafka · ' + info.brokers.length + ' brokers · ' + info.topics.length + ' topics', latencyMs: Date.now() - start }
    }
    if (input.kind === 'redis') return ctx.redis.testConnection(conn, secrets)
    if (input.kind === 'elasticsearch') return ctx.es.testConnection(conn, secrets)
    return ctx.dbService.testConnection(input.kind, input.config, secrets)
  })

  h('connections:trustHost', (_e, hostKey: string, fingerprint: string) => {
    ctx.settings.trustHost(hostKey, fingerprint)
    ctx.opLog.log({ module: 'ssh', action: '信任主机指纹', target: hostKey, result: 'success', detail: fingerprint, userConfirmed: true })
    return true
  })
  h('connections:removeKnownHost', (_e, hostKey: string) => {
    ctx.settings.removeKnownHost(hostKey)
    return true
  })
  h('connections:knownHosts', () => ctx.settings.getKnownHosts())
  h('connections:export', (_e, includeSecrets: boolean) => ctx.backups.exportConnectionsJSON(includeSecrets))
  h('connections:import', (_e, jsonText: string) => {
    let parsed: { connections?: unknown[] }
    try {
      parsed = JSON.parse(jsonText)
    } catch (e) {
      throw new Error('导入内容不是合法的 JSON：' + (e as Error).message)
    }
    const list = Array.isArray(parsed.connections) ? parsed.connections : Array.isArray(parsed) ? parsed : []
    const count = ctx.conns.importAll(list as never)
    ctx.opLog.log({ module: 'connections', action: '导入连接', target: `${count} 个连接`, result: 'success', userConfirmed: true })
    ctx.broadcast('connections:changed', null)
    ctx.broadcast('environments:changed', null)
    return count
  })

  // ------------------------------- Database --------------------------------

  h('db:listDatabases', async (_e, connectionId: string) => (await ctx.dbService.getAdapter(connectionId)).listDatabases())
  h('db:listObjects', async (_e, connectionId: string, database?: string, schema?: string) =>
    (await ctx.dbService.getAdapter(connectionId)).listObjects(database, schema)
  )
  h('db:tableStructure', async (_e, connectionId: string, database: string | undefined, table: string, schema?: string) =>
    ctx.dbService.getTableStructure(connectionId, database, table, schema)
  )
  h('db:tableDdl', async (_e, connectionId: string, database: string | undefined, table: string) =>
    (await ctx.dbService.getAdapter(connectionId)).getTableDdl(database, table)
  )
  h(
    'db:objectDefinition',
    async (_e, connectionId: string, type: import('../shared/types').DbObjectType, name: string, database?: string, schema?: string) =>
      ctx.dbService.getObjectDefinition(connectionId, type, name, database, schema)
  )
  h('db:tableData', async (_e, req: TableDataRequest) => {
    const adapter = await ctx.dbService.getAdapter(req.connectionId)
    return adapter.getTableData({ ...req, connectionId: undefined } as Omit<TableDataRequest, 'connectionId'>)
  })
  h('db:insertRow', async (_e, req: RowMutationRequest) => {
    ctx.dbService.writable(req.connectionId)
    return (await ctx.dbService.getAdapter(req.connectionId)).insertRow(req)
  })
  h('db:updateRow', async (_e, req: RowMutationRequest) => {
    ctx.dbService.writable(req.connectionId)
    return (await ctx.dbService.getAdapter(req.connectionId)).updateRow(req)
  })
  h('db:deleteRow', async (_e, req: RowMutationRequest) => {
    ctx.dbService.writable(req.connectionId)
    return (await ctx.dbService.getAdapter(req.connectionId)).deleteRow(req)
  })
  h('db:monitor', async (_e, id: string, database: string | undefined, key: string) => {
    const adapter = await ctx.dbService.getAdapter(id)
    const options = monitoring[adapter.dialect]
    if (!Object.hasOwn(options, key)) throw Error('Unsupported monitor')
    const result = await adapter.queryStrict(options[key], [], { database, maxRows: 500, timeoutMs: 10000 })
    return result.rows
  })
  const jobs = new SqlJobs(ctx.settings, ctx.dbService)
  app.once('before-quit', () => jobs.close())
  h('db:jobs', (_e, id: string, cmd?: Parameters<SqlJobs['update']>[1]) => jobs.update(id, cmd))
  h('db:schemas', async (_e, id: string, database?: string) => {
    const adapter = await ctx.dbService.getAdapter(id)
    if (!['postgres', 'sqlserver'].includes(adapter.dialect)) return []
    const result = await adapter.queryStrict('SELECT schema_name FROM information_schema.schemata ORDER BY schema_name', [], { database })
    return result.rows.map((r) => String(Object.values(r)[0]))
  })
  const observed = new Set<number>()
  h('db:begin', async (event, id: string, database?: string) => {
    const owner = event.sender.id
    if (!observed.has(owner)) {
      observed.add(owner)
      const release = () => void ctx.dbService.releaseOwner(owner)
      event.sender.on('render-process-gone', release)
      event.sender.on('did-start-loading', release)
      event.sender.once('destroyed', () => {
        observed.delete(owner)
        release()
      })
    }
    const key = await ctx.dbService.begin(id, database, owner)
    if (event.sender.isDestroyed()) await ctx.dbService.finish(key, false, owner)
    return key
  })
  h('db:finish', (event, key: string, commit: boolean) => ctx.dbService.finish(key, commit, event.sender.id))
  h('db:protect', (_e, id: string, input?: import('../shared/types').DbPolicy | 'grant' | 'revoke') => ctx.dbService.protect(id, input))
  const queries = new QueryRegistry()
  h('db:execute', (event, req: SqlExecuteRequest) =>
    queries.run(event.sender.id, req.queryId || randomUUID(), (control) => ctx.dbService.execute(req, { control, owner: event.sender.id }))
  )
  h('db:cancelQuery', (event, queryId: string) => queries.cancel(event.sender.id, queryId))
  h('db:importRows', async (_e, req: import('../shared/types').ImportRowsRequest) => {
    ctx.dbService.writable(req.connectionId)
    return ctx.dbExtras.importRows(req)
  })
  h('db:compareSchema', async (_e, req: import('../shared/types').SchemaCompareRequest) => ctx.dbExtras.compareSchema(req))
  h('db:transferData', async (_e, req: import('../shared/types').DataTransferRequest) => {
    ctx.dbService.writable(req.target.connectionId)
    return ctx.dbExtras.transferData(req)
  })
  h('db:dumpToFile', async (_e, req: import('../shared/types').DumpRequest) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const conn = ctx.conns.get(req.connectionId)
    const safeName = (req.database || conn?.name || 'database').replace(/[^\w.-]+/g, '_')
    const res = await dialog.showSaveDialog(win!, { defaultPath: `${safeName}-dump.sql`, filters: [{ name: 'SQL', extensions: ['sql'] }] })
    if (res.canceled || !res.filePath) return null
    return ctx.dbExtras.dumpToFile(req, res.filePath)
  })
  h('db:restoreFromFile', async (_e, req: import('../shared/types').RestoreFileRequest) => {
    ctx.dbService.writable(req.connectionId)
    let filePath = req.filePath
    if (!filePath) {
      const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
      const res = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'SQL', extensions: ['sql', 'txt'] }] })
      if (res.canceled || !res.filePaths[0]) return null
      filePath = res.filePaths[0]
    }
    return ctx.dbExtras.restoreFromFile({ ...req, filePath })
  })
  h('db:explain', async (_e, connectionId: string, sql: string,database?:string) => ctx.dbService.explain(connectionId, sql,database))
  h('db:disconnect', async (_e, connectionId: string) => {
    await ctx.dbService.invalidate(connectionId)
    return true
  })
  h('db:schemaContext', async (_e, connectionId: string, database?: string, question?: string) => ctx.dbService.buildSchemaContext(connectionId, database, 40, question))
  h('db:semanticGet', (_e, connectionId: string, database?: string) => ctx.dbService.getSemanticModel(connectionId, database))
  h('db:semanticLoad', (_e, connectionId: string, database?: string) => ctx.dbService.loadSemanticEditorModel(connectionId, database))
  h('db:semanticSave', (_e, model: import('../shared/types').SemanticModel) => ctx.dbService.saveSemanticModel(model))
  h('db:sqlHistory', (_e, connectionId?: string, limit?: number) => ctx.history.listSqlHistory(connectionId, limit ?? 200))
  h('db:clearSqlHistory', (_e, connectionId?: string) => {
    ctx.history.clearSqlHistory(connectionId)
    return true
  })
  h('db:commandHistory', (_e, scope: 'redis' | 'terminal' | 'es', connectionId?: string | null, limit?: number) => ctx.history.listCommandHistory(scope, connectionId, limit ?? 200))
  h('db:clearCommandHistory', (_e, scope: string, connectionId?: string | null) => {
    ctx.history.clearCommandHistory(scope, connectionId)
    return true
  })
  h('db:esHistory', (_e, connectionId?: string | null) => ctx.history.listEsHistory(connectionId))
  h('db:apiHistory', (_e, limit?: number) => ctx.history.listApiHistory(limit ?? 100))
  h('db:clearApiHistory', () => {
    ctx.history.clearApiHistory()
    return true
  })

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
  h('ssh:forwardSave', (_e, rule: import('../shared/types').PortForwardRule) => ctx.portForward.save(rule))
  h('ssh:forwardRemove', (_e, id: string) => ctx.portForward.remove(id))
  h('ssh:forwardStart', (_e, id: string) => ctx.portForward.start(id))
  h('ssh:forwardRestart', (_e, id: string) => ctx.portForward.restart(id))
  h('ssh:forwardCheck', (_e, port: number) => ctx.portForward.checkPort(port))
  h('ssh:forwardTest', async (_e, rule: import('../shared/types').PortForwardRule) => {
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
  const approvalFor = (event: Electron.IpcMainInvokeEvent): ApproveCommand => async (target, command, reasons) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) return false
    const loc = ctx.settings.get().locale
    const result = await dialog.showMessageBox(win, {
      type: 'warning',
      title: localeText(loc, '确认远程命令', '確認遠端命令', 'Confirm remote command', 'リモートコマンドの確認'),
      message: localeText(loc, '在 ' + target + ' 执行 SSH 命令？', '在 ' + target + ' 執行 SSH 命令？', 'Run SSH command on ' + target + '?', target + ' で SSH コマンドを実行しますか？'),
      detail: [...reasons, command].join('\n'),
      buttons: localeText(loc, ['取消', '执行'], ['取消', '執行'], ['Cancel', 'Run'], ['キャンセル', '実行']),
      defaultId: 0, cancelId: 0, noLink: true
    })
    return result.response === 1 && !win.isDestroyed() && !event.sender.isDestroyed()
  }
  const diagrams = new DiagramStore(ctx.db)
  h('diagram:list', () => diagrams.list())
  h('diagram:read', (_e, id: string, revision?: number) => diagrams.get(id, revision))
  h('diagram:history', (_e, id: string) => diagrams.history(id))
  h('diagram:save', (_e, page: import('../shared/diagram').Page, checkpoint?: boolean) => {
    const result = diagrams.save(page, checkpoint)
    ctx.broadcast('diagram:changed', page.id)
    return result
  })
  h('diagram:remove', (_e, id: string, revision: number) => {
    diagrams.remove(id, revision)
    ctx.broadcast('diagram:changed', id)
    return true
  })
  const studio = new StudioRuntime(ctx)
  h('studio:run', (event, action: import('../shared/studio').Action) => studio.run(action, approvalFor(event)))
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

  // --------------------------------- Dialog --------------------------------

  h('dialog:pickFile', async (_e, opts?: { filters?: { name: string; extensions: string[] }[]; title?: string }) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: opts?.filters, title: opts?.title })
    return res.canceled ? null : res.filePaths[0] ?? null
  })
  h('dialog:pickFiles', async (_e, opts?: { filters?: { name: string; extensions: string[] }[]; title?: string }) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], filters: opts?.filters, title: opts?.title })
    return res.canceled ? [] : res.filePaths
  })
  h('dialog:pickDirectory', async (_e, title?: string) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], title })
    return res.canceled ? null : res.filePaths[0] ?? null
  })
  h('dialog:pickSavePath', async (_e, defaultName: string, filters?: { name: string; extensions: string[] }[]) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showSaveDialog(win!, { defaultPath: defaultName, filters })
    return res.canceled ? null : res.filePath ?? null
  })
  h('file:readText', (_e, path: string) => readFileSync(path, 'utf8'))
  h('file:writeText', (_e, path: string, content: string) => {
    writeFileSync(path, content, 'utf8')
    return true
  })

  // ---------------------------------- Kafka --------------------------------

  const kafkaTarget = (id: string) => {
    const target = ctx.conns.getWithSecrets(id)
    if (target?.connection.kind !== 'kafka') throw new Error('Kafka connection not found')
    return target
  }
  h('kafka:cluster', (_e, id: string) => kafka.cluster(kafkaTarget(id)))
  h('kafka:partitions', (_e, id: string, topic: string) => kafka.partitions(kafkaTarget(id), topic))
  h('kafka:groups', (_e, id: string) => kafka.groups(kafkaTarget(id)))
  h('kafka:group', (_e, id: string, group: string) => kafka.groupDetail(kafkaTarget(id), group))
  h('kafka:stop', (event, id: string) => {
    const read = kafkaReads.get(event.sender.id + ':' + id)
    read?.abort.abort()
    return !!read
  })
  h('kafka:browse', async (event, connectionId: string, id: string, query: KafkaQuery, live: boolean) => {
    const target = kafkaTarget(connectionId)
    const sender = event.sender
    const key = sender.id + ':' + id
    if (kafkaReads.has(key)) throw new Error('Duplicate Kafka request')
    const abort = new AbortController()
    const stop = () => abort.abort()
    const navigation = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
      if (details.isMainFrame && !details.isSameDocument) stop()
    }
    sender.once('destroyed', stop)
    sender.on('did-start-navigation', navigation)
    kafkaReads.set(key, { connectionId, abort })
    let result: 'failure' | 'success' | 'cancelled' = 'failure'
    let scanned = 0
    try {
      const reason = await kafka.browse(target, id, query, live, abort.signal, progress => {
        scanned = progress.scanned
        if (!abort.signal.aborted && !sender.isDestroyed()) sender.send('kafka:progress', progress)
      })
      result = reason === 'cancelled' || reason === 'timeout' ? 'cancelled' : 'success'
      return reason
    } finally {
      sender.removeListener('destroyed', stop)
      sender.removeListener('did-start-navigation', navigation)
      kafkaReads.delete(key)
      ctx.opLog.log({ module: 'kafka', connectionId, connectionName: target.connection.name, action: live ? 'Kafka Live' : 'Kafka Fetch',
        result, target: typeof query?.topic === 'string' ? query.topic.slice(0, 249) : '', detail: 'Scanned: ' + scanned })
    }
  })
  h('kafka:send', async (event, connectionId: string, request: KafkaSend) => {
    const target = kafkaTarget(connectionId)
    const conn = target.connection
    const env = ctx.envs.get(conn.environmentId)
    let result: 'failure' | 'success' | 'cancelled' = 'cancelled'
    let detail = ''
    let approved = false
    try {
      kafka.checkSend(request, env)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed()) return null
      const loc = ctx.settings.get().locale
      const decision = await dialog.showMessageBox(win, {
        type: 'warning', title: 'Kafka', defaultId: 0, cancelId: 0, noLink: true,
        message: localeText(loc, '确认发送一条 Kafka 消息？', '確認傳送一則 Kafka 訊息？', 'Publish one Kafka message?', 'Kafka メッセージを 1 件送信しますか？'),
        detail: [
          env?.name ?? localeText(loc, '未指定环境', '未指定環境', 'No environment', '環境未指定'),
          conn.name, conn.config.kafkaBrokers,
          'Topic: ' + request.topic,
          'Partition: ' + (request.partition ?? localeText(loc, '自动', '自動', 'Auto', '自動')),
          Buffer.byteLength(request.value) + ' bytes',
          localeText(loc, '消息可能触发下游业务操作。', '訊息可能觸發下游業務操作。', 'This can trigger downstream business actions.', 'メッセージによって下流の業務処理が実行される可能性があります。')
        ].join('\n'),
        buttons: localeText(loc, ['取消', '发送'], ['取消', '傳送'], ['Cancel', 'Publish'], ['キャンセル', '送信'])
      })
      if (decision.response !== 1 || win.isDestroyed() || event.sender.isDestroyed()) return null
      const current = kafkaTarget(connectionId)
      if (current.connection.updatedAt !== conn.updatedAt || current.connection.environmentId !== conn.environmentId) throw new Error('Connection changed')
      kafka.checkSend(request, ctx.envs.get(conn.environmentId))
      approved = true
      result = 'failure'
      const receipt = await kafka.produce(current, request)
      detail = 'Partition ' + receipt.partition + ' · Offset ' + receipt.offset
      result = 'success'
      return receipt
    } finally {
      ctx.opLog.log({ module: 'kafka', connectionId, connectionName: conn.name, environment: env?.name ?? null,
        action: 'Kafka Produce', target: typeof request?.topic === 'string' ? request.topic.slice(0, 249) : '',
        result, detail, userConfirmed: approved })
    }
  })

  // ---------------------------------- Redis --------------------------------

  h('redis:scan', async (_e, connectionId: string, opts: { pattern?: string; cursor?: string; count?: number; type?: string }) => ctx.redis.scan(connectionId, opts))
  h('redis:keyspace', async (_e, connectionId: string) => ctx.redis.keyspace(connectionId))
  h('redis:dbsize', async (_e, connectionId: string) => ctx.redis.dbsize(connectionId))
  h('redis:getKey', async (_e, connectionId: string, key: string) => ctx.redis.getKey(connectionId, key))
  h('redis:copyString', async (event, source:string, target:string, key:string) => {
    const src=ctx.conns.get(source),dest=ctx.conns.get(target)
    const env=ctx.envs.get(dest?.environmentId)
    if(!src||!dest||source===target||src.kind!=='redis'||dest.kind!=='redis'||env?.type==='production'||env?.isProduction)throw Error('请选择不同的非生产目标')
    if(!await approvalFor(event)(dest.name, 'Redis · '+src.name+' → '+dest.name+' · SET NX '+JSON.stringify(key),['复制 String，保留剩余 TTL']))throw Error('取消复制')
    const current=ctx.conns.get(target)
    if(current?.updatedAt!==dest.updatedAt||ctx.conns.get(source)?.updatedAt!==src.updatedAt||ctx.envs.get(current.environmentId)?.isProduction||ctx.envs.get(current.environmentId)?.type==='production')throw Error('环境或连接已变化')
    await ctx.redis.copyString(source,target,key)
    ctx.opLog.log({module:'redis',connectionId:target,connectionName:dest.name,action:'复制 String',target:key,result:'success',userConfirmed:true})
    return true
  })
  h('redis:setString', async (_e, connectionId: string, key: string, value: string, ttl?: number,expected?:string) => {
    await ctx.redis.setString(connectionId, key, value, ttl,expected)
    return true
  })
  h('redis:setTtl', async (_e, connectionId: string, key: string, ttl: number) => {
    await ctx.redis.setTtl(connectionId, key, ttl)
    return true
  })
  h('redis:deleteKey', async (_e, connectionId: string, key: string) => {
    const n = await ctx.redis.deleteKey(connectionId, key)
    const conn = ctx.conns.get(connectionId)
    ctx.opLog.log({ module: 'redis', connectionId, connectionName: conn?.name ?? null, action: '删除 Key', target: key, result: 'success', userConfirmed: true })
    return n
  })
  h('redis:renameKey', async (_e, connectionId: string, key: string, newKey: string) => {
    await ctx.redis.renameKey(connectionId, key, newKey)
    return true
  })
  h('redis:hashSet', async (_e, connectionId: string, key: string, field: string, value: string) => {
    await ctx.redis.hashSet(connectionId, key, field, value)
    return true
  })
  h('redis:hashDel', async (_e, connectionId: string, key: string, field: string) => {
    await ctx.redis.hashDel(connectionId, key, field)
    return true
  })
  h('redis:listPush', async (_e, connectionId: string, key: string, value: string, side: 'left' | 'right') => {
    await ctx.redis.listPush(connectionId, key, value, side)
    return true
  })
  h('redis:listSet', async (_e, connectionId: string, key: string, index: number, value: string) => {
    await ctx.redis.listSet(connectionId, key, index, value)
    return true
  })
  h('redis:listRemove', async (_e, connectionId: string, key: string, index: number) => {
    await ctx.redis.listRemove(connectionId, key, index)
    return true
  })
  h('redis:setAdd', async (_e, connectionId: string, key: string, member: string) => {
    await ctx.redis.setAdd(connectionId, key, member)
    return true
  })
  h('redis:setRemove', async (_e, connectionId: string, key: string, member: string) => {
    await ctx.redis.setRemove(connectionId, key, member)
    return true
  })
  h('redis:zsetAdd', async (_e, connectionId: string, key: string, member: string, score: number) => {
    await ctx.redis.zsetAdd(connectionId, key, member, score)
    return true
  })
  h('redis:zsetRemove', async (_e, connectionId: string, key: string, member: string) => {
    await ctx.redis.zsetRemove(connectionId, key, member)
    return true
  })
  h('redis:streamAdd', async (_e, connectionId: string, key: string, fields: Record<string, string>) => ctx.redis.streamAdd(connectionId, key, fields))
  h('redis:streamDel', async (_e, connectionId: string, key: string, id: string) => {
    await ctx.redis.streamDel(connectionId, key, id)
    return true
  })
  h('redis:createKey', async (_e, connectionId: string, key: string, type: string, value: unknown) => {
    await ctx.redis.createKey(connectionId, key, type, value)
    return true
  })
  h('redis:executeCommand', async (_e, connectionId: string, command: string, confirmed: boolean, aiGenerated = false) => ctx.redis.executeCommand(connectionId, command, confirmed, aiGenerated))
  h('redis:executeScript', async (_e, connectionId: string, script: string, keys: string[], args: string[], confirmed: boolean, aiGenerated = false) => ctx.redis.executeScript(connectionId, script, keys, args, confirmed, aiGenerated))
  h('redis:disconnect', async (_e, connectionId: string) => {
    await ctx.redis.invalidate(connectionId)
    return true
  })
  h('redis:info', async (_e, connectionId: string, section?: string) => ctx.redis.info(connectionId, section))
  h('redis:slowlog', async (_e, connectionId: string, count?: number) => ctx.redis.slowlog(connectionId, count ?? 50))
  h('redis:analyzeBigKeys', async (_e, connectionId: string, opts?: { pattern?: string; sampleSize?: number; typeFilter?: string }) => ctx.redis.analyzeBigKeys(connectionId, opts))
  h('redis:clusterNodes', async (_e, connectionId: string) => ctx.redis.clusterNodes(connectionId))
  h('redis:publish', async (_e, connectionId: string, channel: string, message: string) => ctx.redis.publish(connectionId, channel, message))
  h('redis:subscribe', async (_e, connectionId: string, channels: string[]) => ctx.redis.subscribe(connectionId, channels))
  h('redis:unsubscribe', async (_e, connectionId: string) => ctx.redis.unsubscribe(connectionId))

  // ----------------------------- Elasticsearch -----------------------------

  h('es:clusterInfo', async (_e, connectionId: string) => ctx.es.clusterInfo(connectionId))
  h('es:listIndices', async (_e, connectionId: string, pattern?: string) => ctx.es.listIndices(connectionId, pattern))
  h('es:createIndex', async (_e, connectionId: string, name: string, body?: Record<string, unknown>) => {
    await ctx.es.createIndex(connectionId, name, body)
    return true
  })
  h('es:deleteIndex', async (_e, connectionId: string, name: string) => {
    await ctx.es.deleteIndex(connectionId, name)
    return true
  })
  h('es:indexDetail', async (_e, connectionId: string, name: string) => ctx.es.getIndexDetail(connectionId, name))
  h('es:searchDocs', async (_e, connectionId: string, index: string, dsl: Record<string, unknown>, page: number, pageSize: number) => ctx.es.searchDocs(connectionId, index, dsl, page, pageSize))
  h('es:executeDsl', async (_e, req: EsDslRequest) => ctx.es.executeDsl(req))
  h('es:getDoc', async (_e, connectionId: string, index: string, id: string) => ctx.es.getDoc(connectionId, index, id))
  h('es:indexDoc', async (_e, connectionId: string, index: string, doc: Record<string, unknown>, id?: string) => ctx.es.indexDoc(connectionId, index, doc, id))
  h('es:deleteDoc', async (_e, connectionId: string, index: string, id: string) => {
    await ctx.es.deleteDoc(connectionId, index, id)
    return true
  })
  h('es:disconnect', async (_e, connectionId: string) => {
    await ctx.es.invalidate(connectionId)
    return true
  })
  h('es:listTemplates', async (_e, connectionId: string) => ctx.es.listTemplates(connectionId))
  h('es:putTemplate', async (_e, connectionId: string, name: string, bodyText: string) => ctx.es.putTemplate(connectionId, name, bodyText))
  h('es:deleteTemplate', async (_e, connectionId: string, name: string) => ctx.es.deleteTemplate(connectionId, name))
  h('es:listAliases', async (_e, connectionId: string, index?: string) => ctx.es.listAliases(connectionId, index))
  h('es:updateAlias', async (_e, connectionId: string, action: 'add' | 'remove', index: string, alias: string) => ctx.es.updateAlias(connectionId, action, index, alias))
  h('es:listSnapshotRepos', async (_e, connectionId: string) => ctx.es.listSnapshotRepos(connectionId))
  h('es:createSnapshotRepo', async (_e, connectionId: string, name: string, bodyText: string) => ctx.es.createSnapshotRepo(connectionId, name, bodyText))
  h('es:deleteSnapshotRepo', async (_e, connectionId: string, name: string) => ctx.es.deleteSnapshotRepo(connectionId, name))
  h('es:listSnapshots', async (_e, connectionId: string, repo: string) => ctx.es.listSnapshots(connectionId, repo))
  h('es:createSnapshot', async (_e, connectionId: string, repo: string, snapshot: string, opts?: { indices?: string; includeGlobalState?: boolean }) => ctx.es.createSnapshot(connectionId, repo, snapshot, opts))
  h('es:restoreSnapshot', async (_e, connectionId: string, repo: string, snapshot: string, opts?: { indices?: string; renamePattern?: string; renameReplacement?: string }) => ctx.es.restoreSnapshot(connectionId, repo, snapshot, opts))
  h('es:reindex', async (_e, connectionId: string, source: string, dest: string, queryText?: string) => ctx.es.reindex(connectionId, source, dest, queryText))
  h('es:getFields', async (_e, connectionId: string, index: string) => ctx.es.getFields(connectionId, index))

  // ------------------------------- API Client ------------------------------

  h('api:listCollections', () => ctx.apiStore.listCollections())
  h('api:createCollection', (_e, input: { name: string; description?: string }) => ctx.apiStore.createCollection(input))
  h('api:updateCollection', (_e, id: string, patch: Record<string, unknown>) => ctx.apiStore.updateCollection(id, patch as never))
  h('api:deleteCollection', (_e, id: string) => {
    ctx.apiStore.deleteCollection(id)
    return true
  })
  h('api:listItems', (_e, collectionId?: string) => ctx.apiStore.listItems(collectionId))
  h('api:getItem', (_e, id: string) => ctx.apiStore.getItem(id) ?? null)
  h('api:createItem', (_e, input: Parameters<AppContext['apiStore']['createItem']>[0]) => ctx.apiStore.createItem(input))
  h('api:updateItem', (_e, id: string, patch: Record<string, unknown>) => ctx.apiStore.updateItem(id, patch as never))
  h('api:deleteItem', (_e, id: string) => {
    ctx.apiStore.deleteItem(id)
    return true
  })
  h('api:duplicateItem', (_e, id: string, parentId?: string | null) => ctx.apiStore.duplicateItem(id, parentId))
  h('api:moveItem', (_e, id: string, parentId: string | null, collectionId?: string) => ctx.apiStore.moveItem(id, parentId, collectionId))
  h('api:listEnvironments', () => ctx.apiStore.listApiEnvironments())
  h('api:createEnvironment', (_e, input: { name: string; vars?: unknown[]; isProduction?: boolean }) => ctx.apiStore.createApiEnvironment(input as never))
  h('api:updateEnvironment', (_e, id: string, patch: Record<string, unknown>) => ctx.apiStore.updateApiEnvironment(id, patch as never))
  h('api:deleteEnvironment', (_e, id: string) => {
    ctx.apiStore.deleteApiEnvironment(id)
    return true
  })
  h('api:getActiveEnv', () => ctx.settings.getSettingRaw<string | null>('api.activeEnvId', null))
  h('api:setActiveEnv', (_e, id: string | null) => {
    ctx.settings.setSettingRaw('api.activeEnvId', id)
    return id
  })
  h('api:send', async (_e, opts: ApiSendOptions) => ctx.http.send(opts))
  h('api:listCookies', () => ctx.http.listCookies())
  h('api:clearCookies', () => {
    ctx.http.clearCookies()
    return true
  })
  h('api:runCollection', async (_e, opts: import('../shared/types').CollectionRunOptions) => ctx.apiRunner.run(opts))
  h('api:streamStart', (event, req: import('../shared/types').ApiStreamRequest) => {
    ctx.apiStream.forWindow(event.sender).startSse(req, ctx.apiStream.eventsFor(event.sender))
    return true
  })
  h('api:streamCancel', (event, streamId: string) => {
    ctx.apiStream.forWindow(event.sender).cancelSse(streamId)
    return true
  })
  h('api:wsConnect', (event, req: import('../shared/types').ApiWsRequest) => {
    ctx.apiStream.forWindow(event.sender).wsConnect(req, ctx.apiStream.eventsFor(event.sender))
    return true
  })
  h('api:wsSend', (event, wsId: string, data: string) => ctx.apiStream.forWindow(event.sender).wsSend(wsId, data))
  h('api:wsClose', (event, wsId: string) => {
    ctx.apiStream.forWindow(event.sender).wsClose(wsId)
    return true
  })
  h('api:curlImport', async (_e, text: string) => {
    const { parseCurlCommand } = await import('../shared/curl')
    return parseCurlCommand(text)
  })
  h('connections:importEnv', (_e, text: string) => {
    const parsed = parseEnvConnections(text)
    const existing = ctx.conns.list()
    let created = 0
    let skipped = 0
    const names: string[] = []
    for (const input of parsed.connections) {
      const dup = existing.find((c) => c.kind === input.kind && c.config.host === input.config.host && (c.config.port ?? '') === (input.config.port ?? '') && (c.config.database ?? '') === (input.config.database ?? ''))
      if (dup) {
        skipped++
        continue
      }
      const conn = ctx.conns.create(input)
      existing.push(conn)
      created++
      names.push(conn.name)
    }
    if (created > 0) {
      ctx.broadcast('connections:changed', null)
      ctx.opLog.log({ module: 'connections', action: '从 .env 导入连接', target: `${created} 个连接`, result: 'success', userConfirmed: true })
    }
    return { created, skipped, connections: names, warnings: parsed.warnings }
  })
  h('api:importPostman', (_e, text: string, targetCollectionId?: string) => {
    const imported = importPostmanCollection(text)
    const collection = targetCollectionId ? ctx.apiStore.getCollection(targetCollectionId) : ctx.apiStore.createCollection({ name: imported.name, description: imported.description, variables: imported.variables, auth: imported.auth })
    if (!collection) throw new Error('目标集合不存在')
    const insertNodes = (nodes: typeof imported.nodes, parentId: string | null): void => {
      for (const n of nodes) {
        const item = ctx.apiStore.createItem({ collectionId: collection.id, parentId, type: n.type, name: n.name, data: n.data as never })
        if (n.children) insertNodes(n.children, item.id)
      }
    }
    insertNodes(imported.nodes, null)
    const warnings: string[] = []
    const walk = (nodes: typeof imported.nodes): void => {
      for (const n of nodes) {
        if (n.type === 'request') {
          const d = n.data as { scripts?: { test?: string; preRequest?: string } }
          if (d.scripts?.test || d.scripts?.preRequest) warnings.push(`「${n.name}」包含脚本，已保留（沙箱内执行，不支持 Postman 的 require 模块）`)
        }
        if (n.children) walk(n.children)
      }
    }
    walk(imported.nodes)
    ctx.opLog.log({ module: 'api', action: '导入 Postman Collection', target: imported.name, result: 'success', userConfirmed: true })
    return { collectionId: collection.id, name: imported.name, warnings }
  })
  h('api:exportPostman', (_e, collectionId: string) => {
    const c = ctx.apiStore.getCollection(collectionId)
    if (!c) throw new Error('集合不存在')
    return JSON.stringify(exportPostmanCollection(c, ctx.apiStore.listItems(collectionId)), null, 2)
  })
  h('api:importOpenApi', (_e, text: string) => {
    const imported = importOpenApi(text)
    const collection = ctx.apiStore.createCollection({ name: imported.name, description: imported.description, variables: imported.variables, auth: imported.auth })
    const insertNodes = (nodes: typeof imported.nodes, parentId: string | null): number => {
      let count = 0
      for (const n of nodes) {
        const item = ctx.apiStore.createItem({ collectionId: collection.id, parentId, type: n.type, name: n.name, data: n.data as never })
        if (n.type === 'request') count++
        if (n.children) count += insertNodes(n.children, item.id)
      }
      return count
    }
    const requestCount = insertNodes(imported.nodes, null)
    ctx.opLog.log({ module: 'api', action: '导入 OpenAPI 文档', target: imported.name, result: 'success', userConfirmed: true })
    return { collectionId: collection.id, name: imported.name, requestCount }
  })
  h('api:generateOpenApi', (_e, collectionId: string) => {
    const c = ctx.apiStore.getCollection(collectionId)
    if (!c) throw new Error('集合不存在')
    const vars = c.variables ?? []
    const baseUrl = vars.find((v) => v.key === 'base_url')?.value || 'http://localhost:8080'
    return JSON.stringify(generateOpenApi(c, ctx.apiStore.listItems(collectionId), baseUrl), null, 2)
  })
  h('api:history', (_e, limit?: number) => ctx.history.listApiHistory(limit ?? 100))
  h('api:clearHistory', () => {
    ctx.history.clearApiHistory()
    return true
  })

  // ----------------------------------- AI ----------------------------------

  h('ai:listProviders', () => ctx.providers.list())
  h('ai:createProvider', (_e, input: Parameters<AppContext['providers']['create']>[0]) => ctx.providers.create(input))
  h('ai:updateProvider', (_e, input: Parameters<AppContext['providers']['update']>[0]) => ctx.providers.update(input))
  h('ai:removeProvider', (_e, id: string) => {
    ctx.providers.remove(id)
    return true
  })
  h('ai:testProvider', async (_e, input: Parameters<AppContext['providers']['create']>[0] & { id?: string }) => {
    const { testProvider } = await import('./services/ai/gateway')
    let apiKey = input.apiKey ?? ''
    if (!apiKey && input.id) apiKey = ctx.providers.getWithKey(input.id)?.apiKey ?? ''
    return testProvider({ id: input.id || 'test', name: input.name, type: input.type, baseUrl: input.baseUrl, model: input.model, temperature: input.temperature ?? 0.2, maxTokens: input.maxTokens ?? 4096, timeoutMs: input.timeoutMs ?? 30000, inputPricePer1M: 0, outputPricePer1M: 0, secretKeys: [], createdAt: 0, updatedAt: 0 }, apiKey)
  })
  h('ai:chat', async (event, req: AiChatRequest) => {
    const requestId = req.requestId || randomUUID()
    const sender = event.sender
    void (async () => {
      try {
        const { provider: resolved, messages } = ctx.ai.buildMessages(req)
        const provider = resolved.provider
        const apiKey = resolved.apiKey
        ctx.ai.assertBudget()
        const start = performance.now()
        const streamRes = await chatCompletionStream(
          provider,
          apiKey,
          messages,
          { redaction: ctx.settings.get().aiRedaction, temperature: provider.temperature, maxTokens: provider.maxTokens, timeoutMs: Math.max(provider.timeoutMs, 120000) },
          (delta) => {
            if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'delta', delta })
          }
        )
        ctx.ai.recordUsage(provider, 'chat', streamRes.usage)
        if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'done', durationMs: Math.round(performance.now() - start) })
      } catch (e) {
        if (!sender.isDestroyed()) sender.send('ai:stream', { requestId, type: 'error', error: (e as Error).message || String(e) })
      }
    })()
    return { requestId }
  })
  h('ai:skill', async (_e, req: AiChatRequest) => {
    if (req.skill === 'forward-diagnose') {
      const rule = ctx.portForward.list().find(item => item.id === req.skillParams?.ruleId)
      if (!rule) throw new Error('Unknown forwarding rule')
      return ctx.ai.runSkill({ skill: req.skill, providerId: req.providerId, messages: [], skillParams: { rule } })
    }
    return ctx.ai.runSkill(req)
  })
  h('ai:agentStep', async (_e, req: AiAgentStepRequest) => runAgentStep(ctx, req))
  h('ai:agentExec', async (event, req: AiAgentExecRequest) => execAgentTool(ctx, req, approvalFor(event)))
  h('ai:invokeTool', async (event, payload: { tool: string; args: Record<string, unknown>; confirmed?: boolean; environmentId?: string | null }) => {
    const env = ctx.envs.get(payload.environmentId ?? null)
    const isProduction = !!env?.isProduction
    const decision = ctx.permissions.checkAiTool(payload.tool, payload.args, { isProduction, confirmed: !!payload.confirmed })
    if (!decision.allowed) return { allowed: false, requiresConfirm: decision.requiresConfirm, reason: decision.reason }
    const a = payload.args
    let result: unknown = null
    switch (payload.tool) {
      case 'db.query':
        result = await ctx.dbService.queryReadOnly(String(a.connectionId), String(a.sql))
        break
      case 'db.executeSql':
        result = await ctx.dbService.execute({ connectionId: String(a.connectionId), sql: String(a.sql), confirmed: true, aiGenerated: true })
        break
      case 'shell.execute':
        result = await approvedSshExec(ctx, String(a.connectionId), String(a.command), payload.confirmed === true, true, approvalFor(event))
        break
      case 'redis.command':
        result = await ctx.redis.executeCommand(String(a.connectionId), String(a.command), true, true)
        break
      case 'es.request':
        result = await ctx.es.rawRequest(String(a.connectionId), String(a.method), String(a.path), a.body)
        break
      case 'http.send': {
        const res = await fetch(String(a.url), { method: String(a.method || 'GET'), headers: (a.headers as Record<string, string>) || undefined, body: a.body ? String(a.body) : undefined })
        result = { status: res.status, body: (await res.text()).slice(0, 20000) }
        break
      }
      case 'file.read': {
        if (a.connectionId) {
          const cws = ctx.requireSsh(String(a.connectionId))
          result = await ctx.sftp.readFileChunk(cws.connection, cws.secrets, String(a.path), Number(a.offset ?? 0), Number(a.length ?? 65536))
        } else {
          result = await ctx.sftp.readLocalText(String(a.path), 0, Number(a.length ?? 65536))
        }
        break
      }
      default:
        throw new Error(`未实现的工具：${payload.tool}`)
    }
    return { allowed: true, result }
  })

  // ---------------------- Session / Favorites / AI metadata ----------------------

  h('session:save', (event, state: import('../shared/types').SessionState) => {
    if (!isPrimary(event)) return false
    ctx.settings.setSettingRaw('window.session', ctx.secure.encrypt(JSON.stringify(state)))
    return true
  })
  h('session:load', (event) => isPrimary(event) ? (() => {
    const data = ctx.settings.getSettingRaw<string | import('../shared/types').SessionState | null>('window.session', null)
    return typeof data === 'string' ? JSON.parse(ctx.secure.decrypt(data)) : data
  })() : null)

  h('favorites:list', (_e, module: import('../shared/types').FavoriteModule, connectionId?: string | null) => ctx.favorites.list(module, connectionId))
  h('favorites:save', (_e, input: import('../shared/types').QueryFavoriteInput) => ctx.favorites.save(input))
  h('favorites:remove', (_e, id: string) => ctx.favorites.remove(id))

  h('ai:usage', () => ctx.aiUsage.stats(ctx.settings.get().aiMonthlyTokenBudget))
  h('ai:usageClear', () => {
    ctx.aiUsage.clear()
    return true
  })
  h('ai:listConversations', () => ctx.conversations.list())
  h('ai:getConversation', (_e, id: string) => ctx.conversations.get(id))
  h('ai:saveConversation', (_e, input: import('../shared/types').AiConversationInput) => ctx.conversations.save(input))
  h('ai:deleteConversation', (_e, id: string) => {
    ctx.conversations.remove(id)
    return true
  })
  h('ai:listTemplates', () => ctx.promptTemplates.list())
  h('ai:saveTemplate', (_e, input: import('../shared/types').PromptTemplateInput) => ctx.promptTemplates.save(input))
  h('ai:deleteTemplate', (_e, id: string) => {
    ctx.promptTemplates.remove(id)
    return true
  })
  h('ai:listCustomSkills', () => ctx.customSkills.list())
  h('ai:saveCustomSkill', (_e, input: import('../shared/types').CustomSkillInput) => ctx.customSkills.save(input))
  h('ai:deleteCustomSkill', (_e, id: string) => {
    ctx.customSkills.remove(id)
    return true
  })
  h('ai:listMcpServers', () => ctx.mcpServers.list())
  h('ai:saveMcpServer', (_e, input: import('../shared/types').McpServerInput) => {
    const saved = ctx.mcpServers.save(input)
    ctx.mcpClient.reset(saved.id)
    return saved
  })
  h('ai:deleteMcpServer', (_e, id: string) => {
    ctx.mcpServers.remove(id)
    ctx.mcpClient.reset(id)
    return true
  })
  h('ai:mcpServerStatus', () => ctx.mcpServer.status())
  h('ai:applyMcpServer', async () => {
    await ctx.mcpServer.apply()
    return ctx.mcpServer.status()
  })
  h('ai:mcpTools', async () => ctx.mcpClient.getAgentTools())
  h('ai:mcpCall', async (_e, serverId: string, name: string, args: Record<string, unknown>) => ctx.mcpClient.callTool(serverId, name, args))
  h('ai:testMcpServer', async (_e, id: string) => {
    const start = performance.now()
    try {
      const tools = await ctx.mcpClient.listTools(id)
      return { ok: true, message: `连接成功，发现 ${tools.length} 个工具：${tools.slice(0, 5).map((t) => t.name).join(', ')}${tools.length > 5 ? ' …' : ''}`, tools: tools.map((t) => ({ name: t.name, description: t.description })), durationMs: Math.round(performance.now() - start) }
    } catch (e) {
      return { ok: false, message: (e as Error).message || String(e), durationMs: Math.round(performance.now() - start) }
    }
  })

  // --------------------------------- Logs ----------------------------------

  h('logs:list', (_e, query: Parameters<AppContext['opLog']['list']>[0]) => ctx.opLog.list(query))
  h('logs:count', () => ctx.opLog.count())
  h('logs:export', (_e, format: 'json' | 'csv', query: Parameters<AppContext['opLog']['list']>[0]) => (format === 'csv' ? ctx.opLog.exportCSV(query) : ctx.opLog.exportJSON(query)))

  // --------------------------------- Backup --------------------------------

  h('backup:exportAll', (_e, includeSecrets: boolean) => JSON.stringify(ctx.backups.exportAll(includeSecrets), null, 2))
  h('backup:restoreText', (_e, text: string, opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }) => {
    let payload
    try {
      payload = JSON.parse(text)
    } catch (e) {
      throw new Error('备份内容不是合法的 JSON：' + (e as Error).message)
    }
    const res = ctx.backups.restorePayload(payload, opts)
    ctx.broadcast('settings:changed', ctx.settings.get())
    ctx.broadcast('connections:changed', null)
    ctx.broadcast('environments:changed', null)
    ctx.opLog.log({ module: 'settings', action: '恢复配置备份', target: 'backup', result: 'success', detail: JSON.stringify(res), userConfirmed: true })
    return res
  })
  h('backup:exportToFile', async (_e, kind: 'all' | 'connections' | 'collections' | 'envvars' | 'layout', includeSecrets: boolean) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const date = new Date().toISOString().slice(0, 10)
    const names: Record<string, string> = {
      all: `workbench-backup-${date}.json`,
      connections: `workbench-connections-${date}.json`,
      collections: `workbench-api-collections-${date}.json`,
      envvars: `workbench-env-vars-${date}.json`,
      layout: `workbench-layout-${date}.json`
    }
    const res = await dialog.showSaveDialog(win!, { defaultPath: names[kind], filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (res.canceled || !res.filePath) return null
    let size = 0
    if (kind === 'all') size = ctx.backups.exportToFile(res.filePath, includeSecrets)
    else if (kind === 'connections') size = ctx.backups.exportConnectionsToFile(res.filePath, includeSecrets)
    else if (kind === 'collections') size = ctx.backups.exportCollectionsToFile(res.filePath)
    else if (kind === 'envvars') size = ctx.backups.exportEnvVarsToFile(res.filePath)
    else if (kind === 'layout') size = ctx.backups.exportLayoutToFile(res.filePath)
    ctx.opLog.log({ module: 'settings', action: '导出备份', target: basename(res.filePath), result: 'success', userConfirmed: true })
    return { path: res.filePath, size }
  })
  h('backup:restoreFromFile', async (_e, opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (res.canceled || !res.filePaths[0]) return null
    const result = ctx.backups.restoreFromFile(res.filePaths[0], opts)
    ctx.broadcast('settings:changed', ctx.settings.get())
    ctx.broadcast('connections:changed', null)
    ctx.broadcast('environments:changed', null)
    ctx.opLog.log({ module: 'settings', action: '恢复配置备份', target: basename(res.filePaths[0]), result: 'success', detail: JSON.stringify(result), userConfirmed: true })
    return result
  })

  // -------------------------------- Window ---------------------------------

  h('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
    return true
  })
  h('window:toggleMaximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  h('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
    return true
  })
  h('window:isMaximized', (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false)
  // 渲染进程首屏（数据初始化 + 当前标签页）已完成：通知窗口管理器安全显示窗口
  h('window:rendererReady', (event) => {
    markWindowRendererReady(event.sender)
    return true
  })
  // 新建窗口：可携带要恢复的标签页（“移到新窗口 / 在新窗口打开”）；返回新窗口的 webContents id
  h('window:new', (_e, init?: WindowInitPayload) => {
    const w = createAppWindow(ctx, { init })
    return w.webContents.id
  })
  h('window:count', () => ctx.windowCount())

  // ---------------------------- Import / Export net -------------------------

  h('net:importFromFile', async (_e, kind: 'postman' | 'openapi') => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const res = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'JSON / YAML', extensions: ['json', 'yaml', 'yml'] }] })
    if (res.canceled || !res.filePaths[0]) return null
    const text = readFileSync(res.filePaths[0], 'utf8')
    if (kind === 'postman') {
      const imported = importPostmanCollection(text)
      const collection = ctx.apiStore.createCollection({ name: imported.name, description: imported.description, variables: imported.variables, auth: imported.auth })
      const warnings: string[] = []
      const insertNodes = (nodes: typeof imported.nodes, parentId: string | null): void => {
        for (const n of nodes) {
          const item = ctx.apiStore.createItem({ collectionId: collection.id, parentId, type: n.type, name: n.name, data: n.data as never })
          const d = n.data as { scripts?: { test?: string; preRequest?: string } }
          if (n.type === 'request' && (d.scripts?.test || d.scripts?.preRequest)) warnings.push(`「${n.name}」包含脚本，已保留（沙箱内执行）`)
          if (n.children) insertNodes(n.children, item.id)
        }
      }
      insertNodes(imported.nodes, null)
      return { kind, collectionId: collection.id, name: imported.name, warnings, fileName: basename(res.filePaths[0]) }
    }
    const imported = importOpenApi(text)
    const collection = ctx.apiStore.createCollection({ name: imported.name, description: imported.description, variables: imported.variables, auth: imported.auth })
    let requestCount = 0
    const insertNodes = (nodes: typeof imported.nodes, parentId: string | null): void => {
      for (const n of nodes) {
        const item = ctx.apiStore.createItem({ collectionId: collection.id, parentId, type: n.type, name: n.name, data: n.data as never })
        if (n.type === 'request') requestCount++
        if (n.children) insertNodes(n.children, item.id)
      }
    }
    insertNodes(imported.nodes, null)
    return { kind, collectionId: collection.id, name: imported.name, requestCount, fileName: basename(res.filePaths[0]) }
  })

  void SSH_HOST_KEY_PREFIX
  void (undefined as unknown as WorkspaceTab)
}