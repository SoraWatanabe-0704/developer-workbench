import { adjustFont, type FontScope } from '../shared/fonts'
import { globalShortcut, ipcMain, dialog, BrowserWindow, app, session } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { basename } from 'path'
import type { AppSettings, WindowInitPayload, WorkspaceTab } from '../shared/types'
import type { AppContext } from './appContext'
import { type ApproveCommand } from './services/ssh/approvedExec'
import { importPostmanCollection } from './services/api/postman'
import { importOpenApi } from './services/api/openapi'
import { SSH_HOST_KEY_PREFIX } from './appContext'
import { localeText } from '../shared/locale'
import { ensureDemoDatabase } from './services/demoService'
import { createAppWindow, getPrimaryWindow, markWindowRendererReady } from './windowManager'
import type { Handler } from './ipc/registration'
import { registerConnections } from './ipc/connections'
import { registerDatabase } from './ipc/database'
import { registerRemote } from './ipc/remote'
import { registerDataStores } from './ipc/dataStores'
import { registerApi } from './ipc/api'
import { registerAi } from './ipc/ai'
import { registerWorkspace } from './ipc/workspace'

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

  registerConnections(ctx, h)
  registerDatabase(ctx, h)
  registerRemote(ctx, h, approvalFor)
  registerDataStores(ctx, h, approvalFor)
  registerApi(ctx, h)
  registerAi(ctx, h, approvalFor)
  registerWorkspace(ctx, h, approvalFor)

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
