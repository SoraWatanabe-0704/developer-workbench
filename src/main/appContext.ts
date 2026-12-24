import { join } from 'path'
import { Notification, type BrowserWindow } from 'electron'
import { LocalDatabase } from './infrastructure/database'
import { SecureStorage } from './infrastructure/secureStorage'
import { FileLogger } from './infrastructure/fileLogger'
import { ConnectionManager, EnvironmentManager, OperationLogger } from './services/coreStores'
import { SettingsService } from './services/settingsService'
import { AiProviderService, HistoryStore } from './services/aiProviderService'
import { TunnelManager } from './services/tunnelManager'
import { DatabaseService } from './services/databaseService'
import { SshService } from './services/sshService'
import { SftpService } from './services/sftpService'
import { RedisService } from './services/redisService'
import { EsService } from './services/esService'
import { ApiStore } from './services/api/apiStore'
import { HttpClientService } from './services/api/httpClient'
import { ApiRunnerService, WindowStreams } from './services/api/apiStreamService'
import { AiAssistant } from './services/ai/assistant'
import { LocalShellService } from './services/localShellService'
import { BackupService } from './services/backupService'
import { PermissionManager } from './services/permissionManager'
import { SemanticLayerService } from './services/semanticService'
import { FavoritesService } from './services/favoritesService'
import { DatabaseExtrasService } from './services/databaseExtras'
import { SshPortForwardManager } from './services/sshPortForward'
import { McpClientManager, McpHttpServer } from './services/mcp/mcpService'
import { AiUsageService, ConversationStore, PromptTemplateStore, CustomSkillStore, McpServerStore } from './services/ai/aiMetaService'

export const SSH_HOST_KEY_PREFIX = 'SHA256:'

export interface AppContext {
  db: LocalDatabase
  secure: SecureStorage
  fileLog: FileLogger
  opLog: OperationLogger
  envs: EnvironmentManager
  conns: ConnectionManager
  settings: SettingsService
  providers: AiProviderService
  history: HistoryStore
  apiStore: ApiStore
  tunnels: TunnelManager
  dbService: DatabaseService
  ssh: SshService
  portForward: SshPortForwardManager
  sftp: SftpService
  redis: RedisService
  es: EsService
  http: HttpClientService
  apiRunner: ApiRunnerService
  apiStream: WindowStreams
  ai: AiAssistant
  localShell: LocalShellService
  backups: BackupService
  permissions: PermissionManager
  favorites: FavoritesService
  dbExtras: DatabaseExtrasService
  aiUsage: AiUsageService
  conversations: ConversationStore
  promptTemplates: PromptTemplateStore
  customSkills: CustomSkillStore
  mcpServers: McpServerStore
  mcpClient: McpClientManager
  mcpServer: McpHttpServer
  terminalRouter: {
    write(termId: string, data: string): void
    resize(termId: string, cols: number, rows: number): void
    close(termId: string): void
  }
  requireSsh(connectionId: string): { connection: ReturnType<ConnectionManager['get']> & object; secrets: Record<string, string> }
  /** 当前聚焦窗口；没有聚焦窗口时返回第一个存活窗口 */
  getWindow(): BrowserWindow | null
  /** 注册一个窗口（加入广播列表）；传入 null 兼容旧调用 */
  setWindow(win: BrowserWindow | null): void
  /** 窗口关闭后移除 */
  removeWindow(win: BrowserWindow): void
  /** 存活窗口数量 */
  windowCount(): number
  /** 向所有窗口广播事件 */
  broadcast(channel: string, payload: unknown): void
  dispose(): Promise<void>
}

export function createAppContext(userDataDir: string): AppContext {
  const db = new LocalDatabase(join(userDataDir, 'workbench.db'))
  const secure = new SecureStorage(userDataDir)
  const fileLog = new FileLogger(join(userDataDir, 'logs'))
  const settings = new SettingsService(db)
  const opLog = new OperationLogger(db)
  const envs = new EnvironmentManager(db)
  const conns = new ConnectionManager(db, secure)
  const providers = new AiProviderService(db, secure)
  const history = new HistoryStore(db)
  const apiStore = new ApiStore(db)
  const tunnels = new TunnelManager(settings)
  const semantic = new SemanticLayerService(db)
  const dbService = new DatabaseService(conns, envs, tunnels, settings, history, opLog, semantic)
  const ssh = new SshService(settings)
  const sftp = new SftpService(ssh)
  const portForward = new SshPortForwardManager(ssh, conns, opLog, db)
  const redis = new RedisService(conns, tunnels, settings, history, opLog, fileLog)
  const es = new EsService(conns, tunnels, history, opLog, fileLog)
  const http = new HttpClientService(apiStore, settings, history, opLog)
  const apiRunner = new ApiRunnerService(apiStore, http)
  const apiStream = new WindowStreams(apiStore, http)
  const favorites = new FavoritesService(db)
  const dbExtras = new DatabaseExtrasService(dbService, conns, opLog)
  const aiUsage = new AiUsageService(db)
  const conversations = new ConversationStore(db)
  const promptTemplates = new PromptTemplateStore(db)
  const customSkills = new CustomSkillStore(db)
  const mcpServers = new McpServerStore(db)
  const ai = new AiAssistant({ dbService, conns, providers, settings, usage: aiUsage })
  const mcpClient = new McpClientManager(mcpServers, fileLog)
  const mcpServer = new McpHttpServer({ conns, envs, dbService, redis, es, opLog, settings, logger: fileLog })
  // AI 助手解析 ES Mapping 时使用（避免构造期循环依赖）
  ;(ai as unknown as { deps: Record<string, unknown> }).deps.esService = es
  const localShell = new LocalShellService()
  const backups = new BackupService(db, conns, envs, providers, apiStore, settings)
  const permissions = new PermissionManager()

  // 多窗口：所有窗口共享同一个 AppContext，事件广播到全部存活窗口
  const wins: BrowserWindow[] = []
  const aliveWins = (): BrowserWindow[] => wins.filter((w) => !w.isDestroyed())
  const send = (channel: string, payload: unknown): void => {
    for (const w of aliveWins()) {
      try {
        w.webContents.send(channel, payload)
      } catch {
        /* 窗口正在销毁时忽略 */
      }
    }
  }

  opLog.onEntry((entry) => send('oplog:entry', entry))
  ssh.on('status', (p) => send('ssh:status', p))
  ssh.on('terminal-data', (p) => send('terminal:data', p))
  ssh.on('terminal-exit', (p) => send('terminal:exit', p))
  localShell.on('data', (p) => send('terminal:data', p))
  localShell.on('exit', (p) => send('terminal:exit', p))
  sftp.on('progress', (p) => send('sftp:progress', p))
  portForward.on('status', (p) => send('ssh:forward', p))
  portForward.on('notice', (notice: { name: string; retrying: boolean }) => {
    send('ssh:forwardNotice', notice)
    if (!aliveWins().some(win => win.isFocused()) && Notification.isSupported()) {
      const en = settings.get().locale === 'en-US'
      try {
        new Notification({ title: en ? 'SSH forwarding issue' : 'SSH 端口转发异常',
          body: notice.name + (notice.retrying ? (en ? ' · Retrying' : ' · 正在重连') : '') }).show()
      } catch { /* In-app notifications still work without OS notification permissions. */ }
    }
  })
  redis.onPubSub((ev) => send('redis:pubsub', ev))

  const terminalRouter = {
    write(termId: string, data: string): void {
      if (ssh.getShellForTerm(termId)) ssh.writeTerminal(termId, data)
      else localShell.write(termId, data)
    },
    resize(termId: string, cols: number, rows: number): void {
      if (ssh.getShellForTerm(termId)) ssh.resizeTerminal(termId, cols, rows)
      else localShell.resize(termId, cols, rows)
    },
    close(termId: string): void {
      if (ssh.getShellForTerm(termId)) ssh.closeTerminal(termId)
      else localShell.close(termId)
    }
  }

  const ctx: AppContext = {
    db,
    secure,
    fileLog,
    opLog,
    envs,
    conns,
    settings,
    providers,
    history,
    apiStore,
    tunnels,
    dbService,
    ssh,
    portForward,
    sftp,
    redis,
    es,
    http,
    apiRunner,
    apiStream,
    ai,
    localShell,
    backups,
    permissions,
    favorites,
    dbExtras,
    aiUsage,
    conversations,
    promptTemplates,
    customSkills,
    mcpServers,
    mcpClient,
    mcpServer,
    terminalRouter,
    requireSsh(connectionId: string) {
      const cws = conns.getWithSecrets(connectionId)
      if (!cws) throw new Error('SSH 连接不存在')
      if (cws.connection.kind !== 'ssh') throw new Error('该连接不是 SSH 连接')
      return { connection: cws.connection, secrets: cws.secrets }
    },
    getWindow: () => {
      const list = aliveWins()
      return list.find((w) => w.isFocused()) ?? list[0] ?? null
    },
    setWindow: (w) => {
      if (w && !wins.includes(w)) wins.push(w)
    },
    removeWindow: (w) => {
      const i = wins.indexOf(w)
      if (i >= 0) wins.splice(i, 1)
    },
    windowCount: () => aliveWins().length,
    broadcast: send,
    async dispose(): Promise<void> {
      apiStream.closeAll()
      mcpClient.closeAll()
      await mcpServer.stop()
      portForward.stopAll()
      ssh.disconnectAll()
      localShell.closeAll()
      await dbService.closeAll()
      redis.disconnectAll()
      await es.closeAll()
      tunnels.closeAll()
      try {
        db.close()
      } catch {
        /* ignore */
      }
    }
  }
  void mcpServer.apply()
  return ctx
}