import type { Profile, ResourceLink, ImportBatch, Query, NacosResult } from '@shared/resources'
import { webUtils, contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { KafkaCluster, KafkaGroup, KafkaGroupDetail, KafkaPartition, KafkaProgress, KafkaQuery, KafkaReceipt, KafkaSend, KafkaStop } from '../shared/kafka'
import type {
  AiChatRequest,
  AiProvider,
  AiProviderInput,
  AiSkillResult,
  AiStreamEvent,
  ApiCollection,
  ApiItem,
  ApiRequestConfig,
  ApiSendOptions,
  ApiSendResult,
  ApiVarEnvironment,
  AppSettings,
  BackupPayload,
  Connection,
  ConnectionInput,
  ConnectionTestResult,
  Environment,
  EsClusterInfo,
  EsDslRequest,
  EsIndexDetail,
  EsIndexInfo,
  EsSearchResult,
  ExplainResponse,
  KeyValueItem,
  OperationLogEntry,
  OperationLogQuery,
  RemoteFileReadResult,
  RemoteFileWriteRequest,
  RowMutationRequest,
  RowMutationResponse,
  SftpEntry,
  SftpListResult,
  SqlExecuteRequest,
  SqlExecuteResponse,
  TableDataRequest,
  TableDataResult,
  TableStructure,
  TerminalCreateRequest,
  TransferProgress,
  WindowInitPayload
} from '@shared/types'

async function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const res = await ipcRenderer.invoke(channel, ...args)
  // 主进程 IPC 统一信封：成功 { ok: true, data }，失败 { ok: false, error, code }（失败时没有 data 字段）
  if (res && typeof res === 'object' && 'ok' in res && typeof res.ok === 'boolean') {
    if (res.ok) return res.data as T
    const err = new Error(res.error || '未知错误') as Error & { code?: string }
    err.code = res.code
    throw err
  }
  return res as T
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  resources: {
    profiles: () => invoke<Profile[]>('resources:profiles'),
    save: (p: Profile, credential: string, clear: boolean) => invoke<Profile>('resources:save', p, credential, clear),
    remove: (id: string) => invoke<void>('resources:delete', id),
    request: (query: Query) => invoke<NacosResult>('resources:request', query),
    links: () => invoke<ResourceLink[]>('resources:links'),
    unlink: (id: string) => invoke<void>('resources:unlink', id),
    import: (batch: ImportBatch) => invoke<{created:number; added:number; ids:string[]}>('resources:import', batch),
    onChange: (cb: () => void) => subscribe('resources:changed', cb)
  },
  diagram: {
    list: () => invoke<import('../shared/diagram').Entry[]>('diagram:list'),
    read: (id: string, revision?: number) => invoke<import('../shared/diagram').Page | null>('diagram:read', id, revision),
    history: (id: string) => invoke<import('../shared/diagram').Version[]>('diagram:history', id),
    save: (page: import('../shared/diagram').Page, checkpoint = false) => invoke<import('../shared/diagram').Version>('diagram:save', page, checkpoint),
    remove: (id: string, revision: number) => invoke<boolean>('diagram:remove', id, revision),
    changed: (cb: (id:string)=>void) => subscribe('diagram:changed', cb)
  },
  studio: {
    run: <T = string>(action: import('../shared/studio').Action) => invoke<T>('studio:run', action),
    onOpen: (cb:()=>void)=>subscribe('studio:open',cb),
    changed: (cb: (revision: number) => void) => subscribe('studio:changed', cb)
  },
  app: {
    info: () =>
      invoke<{ isPrimary: boolean; version: string; platform: string; userData: string; logFile: string; usingSystemKeychain: boolean }>(
        'app:info'
      ),
    home: () => invoke<string>('app:home'),
    createDemoDb: () => invoke<Connection>('app:createDemoDb')
  },
  win: {
    minimize: () => invoke<boolean>('window:minimize'),
    toggleMaximize: () => invoke<boolean>('window:toggleMaximize'),
    close: () => invoke<boolean>('window:close'),
    isMaximized: () => invoke<boolean>('window:isMaximized'),
    /** 渲染进程首屏就绪后通知主进程显示窗口，避免关闭后重新打开时闪烁 */
    signalReady: () => invoke<boolean>('window:rendererReady'),
    /** 打开新窗口；可携带要恢复的标签页（移到新窗口 / 在新窗口打开） */
    newWindow: (init?: WindowInitPayload) => invoke<number>('window:new', init),
    count: () => invoke<number>('window:count')
  },
  settings: {
    get: () => invoke<AppSettings>('settings:get'),
    adjustFont: (scope: import('../shared/fonts').FontScope, delta: -1 | 0 | 1) => invoke<number>('settings:adjustFont', scope, delta),
    update: (patch: Partial<AppSettings>) => invoke<AppSettings>('settings:update', patch)
  },
  session: {
    save: (state: import('@shared/types').SessionState) => invoke<boolean>('session:save', state),
    load: () => invoke<import('@shared/types').SessionState | null>('session:load')
  },
  favorites: {
    list: (module: import('@shared/types').FavoriteModule, connectionId?: string | null) =>
      invoke<import('@shared/types').QueryFavorite[]>('favorites:list', module, connectionId),
    save: (input: import('@shared/types').QueryFavoriteInput) => invoke<import('@shared/types').QueryFavorite>('favorites:save', input),
    remove: (id: string) => invoke<boolean>('favorites:remove', id)
  },
  environments: {
    list: () => invoke<Environment[]>('environments:list'),
    create: (input: { name: string; type: Environment['type']; color?: string; isProduction?: boolean }) =>
      invoke<Environment>('environments:create', input),
    update: (id: string, patch: Partial<Environment>) => invoke<Environment>('environments:update', id, patch),
    remove: (id: string) => invoke<boolean>('environments:remove', id)
  },
  connections: {
    list: () => invoke<Connection[]>('connections:list'),
    get: (id: string) => invoke<Connection | null>('connections:get', id),
    create: (input: ConnectionInput) => invoke<Connection>('connections:create', input),
    update: (input: ConnectionInput & { id: string }) => invoke<Connection>('connections:update', input),
    remove: (id: string) => invoke<boolean>('connections:remove', id),
    duplicate: (id: string) => invoke<Connection>('connections:duplicate', id),
    setFavorite: (id: string, fav: boolean) => invoke<boolean>('connections:setFavorite', id, fav),
    test: (input: ConnectionInput & { id?: string }) => invoke<ConnectionTestResult>('connections:test', input),
    disconnect: (id: string) => invoke<boolean>('connections:disconnect', id),
    trustHost: (hostKey: string, fingerprint: string) => invoke<boolean>('connections:trustHost', hostKey, fingerprint),
    removeKnownHost: (hostKey: string) => invoke<boolean>('connections:removeKnownHost', hostKey),
    knownHosts: () => invoke<Record<string, string>>('connections:knownHosts'),
    exportJSON: (includeSecrets: boolean) => invoke<string>('connections:export', includeSecrets),
    importJSON: (text: string) => invoke<number>('connections:import', text),
    importEnv: (text: string) => invoke<import('@shared/types').EnvImportResult>('connections:importEnv', text)
  },
  dialog: {
    pickFile: (opts?: { filters?: { name: string; extensions: string[] }[]; title?: string }) => invoke<string | null>('dialog:pickFile', opts),
    pickFiles: (opts?: { filters?: { name: string; extensions: string[] }[]; title?: string }) => invoke<string[]>('dialog:pickFiles', opts),
    pickDirectory: (title?: string) => invoke<string | null>('dialog:pickDirectory', title),
    pickSavePath: (defaultName: string, filters?: { name: string; extensions: string[] }[]) =>
      invoke<string | null>('dialog:pickSavePath', defaultName, filters)
  },
  file: {
    readText: (path: string) => invoke<string>('file:readText', path),
    writeText: (path: string, content: string) => invoke<boolean>('file:writeText', path, content)
  },
  db: {
    listDatabases: (connectionId: string) => invoke<string[]>('db:listDatabases', connectionId),
    listObjects: (connectionId: string, database?: string, schema?: string) =>
      invoke<{ tables: string[]; views: string[]; procedures: string[]; functions: string[]; triggers: string[] }>(
        'db:listObjects',
        connectionId,
        database,
        schema
      ),
    tableStructure: (connectionId: string, database: string | undefined, table: string, schema?: string) =>
      invoke<TableStructure>('db:tableStructure', connectionId, database, table, schema),
    tableDdl: (connectionId: string, database: string | undefined, table: string) =>
      invoke<string | null>('db:tableDdl', connectionId, database, table),
    objectDefinition: (connectionId: string, type: import('@shared/types').DbObjectType, name: string, database?: string, schema?: string) =>
      invoke<string | null>('db:objectDefinition', connectionId, type, name, database, schema),
    tableData: (req: TableDataRequest) => invoke<TableDataResult>('db:tableData', req),
    insertRow: (req: RowMutationRequest) => invoke<RowMutationResponse>('db:insertRow', req),
    updateRow: (req: RowMutationRequest) => invoke<RowMutationResponse>('db:updateRow', req),
    deleteRow: (req: RowMutationRequest) => invoke<RowMutationResponse>('db:deleteRow', req),
    monitor: (id: string, database: string | undefined, key: string) => invoke<Record<string, unknown>[]>('db:monitor', id, database, key),
    jobs: (id: string, cmd?: { add?: string; database?: string; minutes?: number; toggle?: string; remove?: string }) =>
      invoke<import('../shared/types').SqlJob[]>('db:jobs', id, cmd),
    schemas: (id: string, database?: string) => invoke<string[]>('db:schemas', id, database),
    begin: (id: string, database?: string) => invoke<string>('db:begin', id, database),
    finish: (key: string, commit: boolean) => invoke<void>('db:finish', key, commit),
    protect: (id: string, input?: import('../shared/types').DbPolicy | 'grant' | 'revoke') =>
      invoke<import('../shared/types').DbPolicy & { locked: boolean; until: number; prod: boolean }>('db:protect', id, input),
    execute: (req: SqlExecuteRequest) => invoke<SqlExecuteResponse>('db:execute', req),
    cancelQuery: (queryId: string) => invoke<boolean>('db:cancelQuery', queryId),
    importRows: (req: import('@shared/types').ImportRowsRequest) => invoke<import('@shared/types').ImportRowsResult>('db:importRows', req),
    compareSchema: (req: import('@shared/types').SchemaCompareRequest) =>
      invoke<import('@shared/types').SchemaDiffResult>('db:compareSchema', req),
    transferData: (req: import('@shared/types').DataTransferRequest) =>
      invoke<import('@shared/types').DataTransferResult>('db:transferData', req),
    dumpToFile: (req: import('@shared/types').DumpRequest) => invoke<import('@shared/types').DumpResult | null>('db:dumpToFile', req),
    restoreFromFile: (req: import('@shared/types').RestoreFileRequest) =>
      invoke<import('@shared/types').RestoreFileResult | null>('db:restoreFromFile', req),
    explain: (connectionId: string, sql: string, database?: string) => invoke<ExplainResponse>('db:explain', connectionId, sql, database),
    disconnect: (connectionId: string) => invoke<boolean>('db:disconnect', connectionId),
    schemaContext: (connectionId: string, database?: string, question?: string) =>
      invoke<import('@shared/types').SchemaContext>(
        'db:schemaContext',
        connectionId,
        database,
        question
      ),
    onSemanticChange: (cb:(target:{connectionId:string;database?:string})=>void) => subscribe('db:semanticChanged',cb),
    semanticGet: (connectionId: string, database?: string) =>
      invoke<import('@shared/types').SemanticModel>('db:semanticGet', connectionId, database),
    semanticHistory: (id:string, database?:string) => invoke<import('@shared/types').SemanticRevision[]>('db:semanticHistory',id,database),
    semanticRevision: (id:string, database:string|undefined, version:number) => invoke<import('@shared/types').SemanticModel>('db:semanticRevision',id,database,version),
    semanticLoad: (connectionId: string, database?: string) =>
      invoke<import('@shared/types').SemanticModel>('db:semanticLoad', connectionId, database),
    semanticSave: (model: import('@shared/types').SemanticModel) => invoke<import('@shared/types').SemanticModel>('db:semanticSave', model),
    sqlHistory: (connectionId?: string, limit?: number) =>
      invoke<
        {
          id: string
          connectionId: string | null
          connectionName: string | null
          sql: string
          status: string
          durationMs: number | null
          rowsAffected: number | null
          error: string | null
          aiGenerated: boolean
          createdAt: number
        }[]
      >('db:sqlHistory', connectionId, limit),
    clearSqlHistory: (connectionId?: string) => invoke<boolean>('db:clearSqlHistory', connectionId),
    commandHistory: (scope: 'redis' | 'terminal' | 'es', connectionId?: string | null, limit?: number) =>
      invoke<{ id: string; scope: string; connectionId: string | null; command: string; createdAt: number }[]>(
        'db:commandHistory',
        scope,
        connectionId,
        limit
      ),
    clearCommandHistory: (scope: string, connectionId?: string | null) => invoke<boolean>('db:clearCommandHistory', scope, connectionId),
    esHistory: (connectionId?: string | null) =>
      invoke<{ id: string; connectionId: string | null; indexName: string | null; dsl: string; createdAt: number }[]>(
        'db:esHistory',
        connectionId
      ),
    apiHistory: (limit?: number) => invoke<import('@shared/types').ApiHistoryEntry[]>('db:apiHistory', limit),
    clearApiHistory: () => invoke<boolean>('db:clearApiHistory')
  },
  kafka: {
    cluster: (id: string) => invoke<KafkaCluster>('kafka:cluster', id),
    partitions: (id: string, topic: string) => invoke<KafkaPartition[]>('kafka:partitions', id, topic),
    groups: (id: string) => invoke<KafkaGroup[]>('kafka:groups', id),
    group: (id: string, group: string) => invoke<KafkaGroupDetail>('kafka:group', id, group),
    browse: (id: string, request: string, query: KafkaQuery, live: boolean) => invoke<KafkaStop>('kafka:browse', id, request, query, live),
    onProgress: (callback: (progress: KafkaProgress) => void) => subscribe('kafka:progress', callback),
    stop: (request: string) => invoke<boolean>('kafka:stop', request),
    send: (id: string, message: KafkaSend) => invoke<KafkaReceipt | null>('kafka:send', id, message)
  },
  ssh: {
    connect: (connectionId: string) =>
      invoke<{ connectionId: string; host: string; port: number; username: string; connectedAt: number }>('ssh:connect', connectionId),
    disconnect: (connectionId: string) => invoke<boolean>('ssh:disconnect', connectionId),
    status: (connectionId: string) => invoke<{ connected: boolean }>('ssh:status', connectionId),
    exec: (connectionId: string, command: string, confirmed: boolean, aiGenerated: boolean) =>
      invoke<{ stdout: string; stderr: string; code: number | null; durationMs: number }>(
        'ssh:exec',
        connectionId,
        command,
        confirmed,
        aiGenerated
      ),
    forwardImport: (text: string) => invoke<number>('ssh:forwardImport', text),
    onForwardNotice: (cb: (p: { name: string; retrying: boolean }) => void) => subscribe('ssh:forwardNotice', cb),
    forwardSave: (rule: import('@shared/types').PortForwardRule) => invoke<import('@shared/types').PortForwardStatus>('ssh:forwardSave', rule),
    forwardRemove: (id: string) => invoke<boolean>('ssh:forwardRemove', id),
    forwardStart: (id: string) => invoke<import('@shared/types').PortForwardStatus>('ssh:forwardStart', id),
    forwardRestart: (id: string) => invoke<import('@shared/types').PortForwardStatus>('ssh:forwardRestart', id),
    forwardCheck: (port: number) => invoke<boolean>('ssh:forwardCheck', port),
    forwardTest: (rule: import('@shared/types').PortForwardRule) =>
      invoke<number | import('@shared/types').SshHostKeyPrompt>('ssh:forwardTest', rule),
    forwardStop: (id: string) => invoke<boolean>('ssh:forwardStop', id),
    forwardList: () => invoke<import('@shared/types').PortForwardStatus[]>('ssh:forwardList'),
    onForward: (cb: (p: import('@shared/types').PortForwardStatus[]) => void) =>
      subscribe<import('@shared/types').PortForwardStatus[]>('ssh:forward', cb)
  },
  terminal: {
    droppedPath:(file:File)=>webUtils.getPathForFile(file),
    reveal:(path:string)=>invoke<string>('terminal:reveal',path),
    notify:(termId:string,ms:number,code:number)=>invoke<boolean>('terminal:notify',termId,ms,code),
    cwd:(termId:string)=>invoke<string|null>('terminal:cwd',termId),
    probe:(termId:string)=>invoke<{ms:number;home:string}>('terminal:probe',termId),
    monitor:(termId:string,enabled:boolean)=>invoke<boolean>('terminal:monitor',termId,enabled),
    onMonitor:(cb:(p:{termId:string;output?:string;stopped?:boolean;error?:string})=>void)=>subscribe('terminal:monitor',cb),
    create: (req: TerminalCreateRequest) => invoke<boolean>('terminal:create', req),
    write: (termId: string, data: string) => invoke<boolean>('terminal:write', termId, data),
    resize: (termId: string, cols: number, rows: number) => invoke<boolean>('terminal:resize', termId, cols, rows),
    close: (termId: string) => invoke<boolean>('terminal:close', termId)
  },
  sftp: {
    list: (connectionId: string, path: string) => invoke<SftpListResult>('sftp:list', connectionId, path),
    stat: (connectionId: string, path: string) => invoke<SftpEntry>('sftp:stat', connectionId, path),
    mkdir: (connectionId: string, path: string) => invoke<boolean>('sftp:mkdir', connectionId, path),
    rename: (connectionId: string, oldPath: string, newPath: string) => invoke<boolean>('sftp:rename', connectionId, oldPath, newPath),
    delete: (connectionId: string, path: string, recursive = true) => invoke<boolean>('sftp:delete', connectionId, path, recursive),
    readFile: (connectionId: string, path: string, offset?: number, length?: number) =>
      invoke<RemoteFileReadResult>('sftp:readFile', connectionId, path, offset, length),
    writeFile: (req: RemoteFileWriteRequest) => invoke<{ mtime: number | null }>('sftp:writeFile', req),
    readLocal: (path: string, offset?: number, length?: number) => invoke<RemoteFileReadResult>('sftp:readLocal', path, offset, length),
    writeLocal: (path: string, content: string) => invoke<boolean>('sftp:writeLocal', path, content),
    localStat: (path: string) => invoke<SftpEntry | null>('sftp:localStat', path),
    localList: (path: string) => invoke<SftpListResult>('sftp:localList', path),
    search: (connectionId: string, rootPath: string, keyword: string) => invoke<SftpEntry[]>('sftp:search', connectionId, rootPath, keyword),
    upload: (connectionId: string, localPath: string, remotePath: string, transferId: string) =>
      invoke<boolean>('sftp:upload', connectionId, localPath, remotePath, transferId),
    download: (connectionId: string, remotePath: string, localPath: string, transferId: string) =>
      invoke<boolean>('sftp:download', connectionId, remotePath, localPath, transferId),
    cancelTransfer: (transferId: string) => invoke<boolean>('sftp:cancelTransfer', transferId)
  },
  redis: {
    scan: (connectionId: string, opts: { pattern?: string; cursor?: string; count?: number; type?: string }) =>
      invoke<import('@shared/types').RedisScanResult>('redis:scan', connectionId, opts),
    keyspace: (connectionId: string) => invoke<{ db: string; keys: number; expires: number }[]>('redis:keyspace', connectionId),
    dbsize: (connectionId: string) => invoke<number>('redis:dbsize', connectionId),
    getKey: (connectionId: string, key: string) => invoke<import('@shared/types').RedisKeyDetail>('redis:getKey', connectionId, key),
    copyString: (source:string,target:string,key:string)=>invoke<boolean>('redis:copyString',source,target,key),
    setString: (connectionId: string, key: string, value: string, ttl?: number, expected?: string) =>
      invoke<boolean>('redis:setString', connectionId, key, value, ttl,expected),
    setTtl: (connectionId: string, key: string, ttl: number) => invoke<boolean>('redis:setTtl', connectionId, key, ttl),
    deleteKey: (connectionId: string, key: string) => invoke<number>('redis:deleteKey', connectionId, key),
    renameKey: (connectionId: string, key: string, newKey: string) => invoke<boolean>('redis:renameKey', connectionId, key, newKey),
    hashSet: (connectionId: string, key: string, field: string, value: string) =>
      invoke<boolean>('redis:hashSet', connectionId, key, field, value),
    hashDel: (connectionId: string, key: string, field: string) => invoke<boolean>('redis:hashDel', connectionId, key, field),
    listPush: (connectionId: string, key: string, value: string, side: 'left' | 'right') =>
      invoke<boolean>('redis:listPush', connectionId, key, value, side),
    listSet: (connectionId: string, key: string, index: number, value: string) =>
      invoke<boolean>('redis:listSet', connectionId, key, index, value),
    listRemove: (connectionId: string, key: string, index: number) => invoke<boolean>('redis:listRemove', connectionId, key, index),
    setAdd: (connectionId: string, key: string, member: string) => invoke<boolean>('redis:setAdd', connectionId, key, member),
    setRemove: (connectionId: string, key: string, member: string) => invoke<boolean>('redis:setRemove', connectionId, key, member),
    zsetAdd: (connectionId: string, key: string, member: string, score: number) =>
      invoke<boolean>('redis:zsetAdd', connectionId, key, member, score),
    zsetRemove: (connectionId: string, key: string, member: string) => invoke<boolean>('redis:zsetRemove', connectionId, key, member),
    streamAdd: (connectionId: string, key: string, fields: Record<string, string>) =>
      invoke<string>('redis:streamAdd', connectionId, key, fields),
    streamDel: (connectionId: string, key: string, id: string) => invoke<boolean>('redis:streamDel', connectionId, key, id),
    createKey: (connectionId: string, key: string, type: string, value: unknown) =>
      invoke<boolean>('redis:createKey', connectionId, key, type, value),
    executeCommand: (connectionId: string, command: string, confirmed: boolean, aiGenerated?: boolean) =>
      invoke<import('@shared/types').RedisCommandResult>('redis:executeCommand', connectionId, command, confirmed, aiGenerated),
    executeScript: (connectionId: string, script: string, keys: string[], args: string[], confirmed: boolean, aiGenerated?: boolean) =>
      invoke<import('@shared/types').RedisCommandResult>('redis:executeScript', connectionId, script, keys, args, confirmed, aiGenerated),
    disconnect: (connectionId: string) => invoke<boolean>('redis:disconnect', connectionId),
    info: (connectionId: string, section?: string) => invoke<import('@shared/types').RedisInfoResult>('redis:info', connectionId, section),
    slowlog: (connectionId: string, count?: number) => invoke<import('@shared/types').RedisSlowlogEntry[]>('redis:slowlog', connectionId, count),
    analyzeBigKeys: (connectionId: string, opts?: { pattern?: string; sampleSize?: number; typeFilter?: string }) =>
      invoke<import('@shared/types').RedisBigKeyResult>('redis:analyzeBigKeys', connectionId, opts),
    clusterNodes: (connectionId: string) => invoke<import('@shared/types').RedisClusterNodeInfo[]>('redis:clusterNodes', connectionId),
    publish: (connectionId: string, channel: string, message: string) => invoke<number>('redis:publish', connectionId, channel, message),
    subscribe: (connectionId: string, channels: string[]) => invoke<string[]>('redis:subscribe', connectionId, channels),
    unsubscribe: (connectionId: string) => invoke<boolean>('redis:unsubscribe', connectionId),
    onPubSub: (cb: (ev: import('@shared/types').RedisPubSubEvent) => void) =>
      subscribe<import('@shared/types').RedisPubSubEvent>('redis:pubsub', cb)
  },
  es: {
    clusterInfo: (connectionId: string) => invoke<EsClusterInfo>('es:clusterInfo', connectionId),
    listIndices: (connectionId: string, pattern?: string) => invoke<EsIndexInfo[]>('es:listIndices', connectionId, pattern),
    createIndex: (connectionId: string, name: string, body?: Record<string, unknown>) =>
      invoke<boolean>('es:createIndex', connectionId, name, body),
    deleteIndex: (connectionId: string, name: string) => invoke<boolean>('es:deleteIndex', connectionId, name),
    indexDetail: (connectionId: string, name: string) => invoke<EsIndexDetail>('es:indexDetail', connectionId, name),
    searchDocs: (connectionId: string, index: string, dsl: Record<string, unknown>, page: number, pageSize: number) =>
      invoke<EsSearchResult>('es:searchDocs', connectionId, index, dsl, page, pageSize),
    executeDsl: (req: EsDslRequest) => invoke<EsSearchResult>('es:executeDsl', req),
    getDoc: (connectionId: string, index: string, id: string) => invoke<Record<string, unknown>>('es:getDoc', connectionId, index, id),
    indexDoc: (connectionId: string, index: string, doc: Record<string, unknown>, id?: string) =>
      invoke<{ _id: string; result: string }>('es:indexDoc', connectionId, index, doc, id),
    deleteDoc: (connectionId: string, index: string, id: string) => invoke<boolean>('es:deleteDoc', connectionId, index, id),
    disconnect: (connectionId: string) => invoke<boolean>('es:disconnect', connectionId),
    listTemplates: (connectionId: string) => invoke<import('@shared/types').EsIndexTemplateInfo[]>('es:listTemplates', connectionId),
    putTemplate: (connectionId: string, name: string, bodyText: string) => invoke<boolean>('es:putTemplate', connectionId, name, bodyText),
    deleteTemplate: (connectionId: string, name: string) => invoke<boolean>('es:deleteTemplate', connectionId, name),
    listAliases: (connectionId: string, index?: string) => invoke<import('@shared/types').EsAliasInfo[]>('es:listAliases', connectionId, index),
    updateAlias: (connectionId: string, action: 'add' | 'remove', index: string, alias: string) =>
      invoke<boolean>('es:updateAlias', connectionId, action, index, alias),
    listSnapshotRepos: (connectionId: string) => invoke<import('@shared/types').EsSnapshotRepoInfo[]>('es:listSnapshotRepos', connectionId),
    createSnapshotRepo: (connectionId: string, name: string, bodyText: string) =>
      invoke<boolean>('es:createSnapshotRepo', connectionId, name, bodyText),
    deleteSnapshotRepo: (connectionId: string, name: string) => invoke<boolean>('es:deleteSnapshotRepo', connectionId, name),
    listSnapshots: (connectionId: string, repo: string) =>
      invoke<import('@shared/types').EsSnapshotInfo[]>('es:listSnapshots', connectionId, repo),
    createSnapshot: (connectionId: string, repo: string, snapshot: string, opts?: { indices?: string; includeGlobalState?: boolean }) =>
      invoke<unknown>('es:createSnapshot', connectionId, repo, snapshot, opts),
    restoreSnapshot: (
      connectionId: string,
      repo: string,
      snapshot: string,
      opts?: { indices?: string; renamePattern?: string; renameReplacement?: string }
    ) => invoke<unknown>('es:restoreSnapshot', connectionId, repo, snapshot, opts),
    reindex: (connectionId: string, source: string, dest: string, queryText?: string) =>
      invoke<Record<string, unknown>>('es:reindex', connectionId, source, dest, queryText),
    getFields: (connectionId: string, index: string) => invoke<{ name: string; type: string }[]>('es:getFields', connectionId, index)
  },
  api: {
    listCollections: () => invoke<ApiCollection[]>('api:listCollections'),
    createCollection: (input: { name: string; description?: string }) => invoke<ApiCollection>('api:createCollection', input),
    updateCollection: (id: string, patch: Partial<ApiCollection>) => invoke<ApiCollection>('api:updateCollection', id, patch),
    deleteCollection: (id: string) => invoke<boolean>('api:deleteCollection', id),
    listItems: (collectionId?: string) => invoke<ApiItem[]>('api:listItems', collectionId),
    getItem: (id: string) => invoke<ApiItem | null>('api:getItem', id),
    createItem: (input: {
      collectionId: string
      parentId?: string | null
      type: 'folder' | 'request'
      name: string
      data?: ApiRequestConfig | Record<string, unknown>
    }) => invoke<ApiItem>('api:createItem', input),
    updateItem: (
      id: string,
      patch: { name?: string; data?: ApiRequestConfig | Record<string, unknown>; parentId?: string | null; sortOrder?: number }
    ) => invoke<ApiItem>('api:updateItem', id, patch),
    deleteItem: (id: string) => invoke<boolean>('api:deleteItem', id),
    duplicateItem: (id: string, parentId?: string | null) => invoke<ApiItem | null>('api:duplicateItem', id, parentId),
    moveItem: (id: string, parentId: string | null, collectionId?: string) => invoke<ApiItem>('api:moveItem', id, parentId, collectionId),
    listEnvironments: () => invoke<ApiVarEnvironment[]>('api:listEnvironments'),
    createEnvironment: (input: { name: string; vars?: KeyValueItem[]; isProduction?: boolean }) =>
      invoke<ApiVarEnvironment>('api:createEnvironment', input),
    updateEnvironment: (id: string, patch: Partial<ApiVarEnvironment>) => invoke<ApiVarEnvironment>('api:updateEnvironment', id, patch),
    deleteEnvironment: (id: string) => invoke<boolean>('api:deleteEnvironment', id),
    getActiveEnv: () => invoke<string | null>('api:getActiveEnv'),
    setActiveEnv: (id: string | null) => invoke<string | null>('api:setActiveEnv', id),
    send: (opts: ApiSendOptions) => invoke<ApiSendResult>('api:send', opts),
    importPostman: (text: string, targetCollectionId?: string) =>
      invoke<{ collectionId: string; name: string; warnings: string[] }>('api:importPostman', text, targetCollectionId),
    exportPostman: (collectionId: string) => invoke<string>('api:exportPostman', collectionId),
    importOpenApi: (text: string) => invoke<{ collectionId: string; name: string; requestCount: number }>('api:importOpenApi', text),
    generateOpenApi: (collectionId: string) => invoke<string>('api:generateOpenApi', collectionId),
    history: (limit?: number) => invoke<import('@shared/types').ApiHistoryEntry[]>('api:history', limit),
    clearHistory: () => invoke<boolean>('api:clearHistory'),
    listCookies: () =>
      invoke<
        { domain: string; name: string; value: string; path: string; secure: boolean; httpOnly: boolean; expires: number | null | undefined }[]
      >('api:listCookies'),
    clearCookies: () => invoke<boolean>('api:clearCookies'),
    curlImport: (text: string) => invoke<import('@shared/curl').CurlParseResult>('api:curlImport', text),
    runCollection: (opts: import('@shared/types').CollectionRunOptions) =>
      invoke<import('@shared/types').CollectionRunResult>('api:runCollection', opts),
    streamStart: (req: import('@shared/types').ApiStreamRequest) => invoke<boolean>('api:streamStart', req),
    streamCancel: (streamId: string) => invoke<boolean>('api:streamCancel', streamId),
    wsConnect: (req: import('@shared/types').ApiWsRequest) => invoke<boolean>('api:wsConnect', req),
    wsSend: (wsId: string, data: string) => invoke<boolean>('api:wsSend', wsId, data),
    wsClose: (wsId: string) => invoke<boolean>('api:wsClose', wsId),
    onStreamEvent: (cb: (ev: import('@shared/types').ApiStreamEvent) => void) =>
      subscribe<import('@shared/types').ApiStreamEvent>('api:streamEvent', cb)
  },
  ai: {
    listProviders: () => invoke<AiProvider[]>('ai:listProviders'),
    createProvider: (input: AiProviderInput) => invoke<AiProvider>('ai:createProvider', input),
    updateProvider: (input: AiProviderInput & { id: string }) => invoke<AiProvider>('ai:updateProvider', input),
    removeProvider: (id: string) => invoke<boolean>('ai:removeProvider', id),
    testProvider: (input: AiProviderInput & { id?: string }) =>
      invoke<{ ok: boolean; message: string; models?: string[] }>('ai:testProvider', input),
    chat: (req: AiChatRequest) => invoke<{ requestId: string }>('ai:chat', req),
    skill: (req: AiChatRequest) => invoke<AiSkillResult>('ai:skill', req),
    invokeTool: (payload: { tool: string; args: Record<string, unknown>; confirmed?: boolean; environmentId?: string | null }) =>
      invoke<{ allowed: boolean; requiresConfirm?: boolean; reason?: string; result?: unknown }>('ai:invokeTool', payload),
    agentStep: (req: import('@shared/types').AiAgentStepRequest) => invoke<import('@shared/types').AiAgentStepResult>('ai:agentStep', req),
    agentExec: (req: import('@shared/types').AiAgentExecRequest) => invoke<import('@shared/types').AiAgentExecResult>('ai:agentExec', req),
    usage: () => invoke<import('@shared/types').AiUsageStats>('ai:usage'),
    clearUsage: () => invoke<boolean>('ai:usageClear'),
    listConversations: () => invoke<import('@shared/types').AiConversation[]>('ai:listConversations'),
    getConversation: (id: string) => invoke<import('@shared/types').AiConversation | null>('ai:getConversation', id),
    saveConversation: (input: import('@shared/types').AiConversationInput) =>
      invoke<import('@shared/types').AiConversation>('ai:saveConversation', input),
    deleteConversation: (id: string) => invoke<boolean>('ai:deleteConversation', id),
    listTemplates: () => invoke<import('@shared/types').PromptTemplate[]>('ai:listTemplates'),
    saveTemplate: (input: import('@shared/types').PromptTemplateInput) =>
      invoke<import('@shared/types').PromptTemplate>('ai:saveTemplate', input),
    deleteTemplate: (id: string) => invoke<boolean>('ai:deleteTemplate', id),
    listCustomSkills: () => invoke<import('@shared/types').CustomSkill[]>('ai:listCustomSkills'),
    saveCustomSkill: (input: import('@shared/types').CustomSkillInput) =>
      invoke<import('@shared/types').CustomSkill>('ai:saveCustomSkill', input),
    deleteCustomSkill: (id: string) => invoke<boolean>('ai:deleteCustomSkill', id),
    listMcpServers: () => invoke<import('@shared/types').McpServerConfig[]>('ai:listMcpServers'),
    saveMcpServer: (input: import('@shared/types').McpServerInput) => invoke<import('@shared/types').McpServerConfig>('ai:saveMcpServer', input),
    deleteMcpServer: (id: string) => invoke<boolean>('ai:deleteMcpServer', id),
    mcpServerStatus: () => invoke<{ running: boolean; port: number; url: string; token: string; error?: string }>('ai:mcpServerStatus'),
    applyMcpServer: () => invoke<{ running: boolean; port: number; url: string; token: string; error?: string }>('ai:applyMcpServer'),
    mcpTools: () =>
      invoke<{ tools: { name: string; description: string; inputSchema: Record<string, unknown> }[]; errors: string[] }>('ai:mcpTools'),
    mcpCall: (serverId: string, name: string, args: Record<string, unknown>) =>
      invoke<import('@shared/types').McpCallResult>('ai:mcpCall', serverId, name, args),
    testMcpServer: (id: string) =>
      invoke<{ ok: boolean; message: string; tools?: { name: string; description?: string }[]; durationMs: number }>('ai:testMcpServer', id),
    onStream: (cb: (ev: AiStreamEvent) => void) => subscribe<AiStreamEvent>('ai:stream', cb)
  },
  logs: {
    list: (query?: OperationLogQuery) => invoke<OperationLogEntry[]>('logs:list', query),
    count: () => invoke<number>('logs:count'),
    exportText: (format: 'json' | 'csv', query?: OperationLogQuery) => invoke<string>('logs:export', format, query)
  },
  backup: {
    exportAll: (includeSecrets: boolean) => invoke<string>('backup:exportAll', includeSecrets),
    restoreText: (
      text: string,
      opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }
    ) =>
      invoke<{
        connections: number
        environments: number
        aiProviders: number
        collections: number
        items: number
        apiEnvironments: number
        settings: boolean
      }>('backup:restoreText', text, opts),
    exportToFile: (kind: 'all' | 'connections' | 'collections' | 'envvars' | 'layout', includeSecrets: boolean) =>
      invoke<{ path: string; size: number } | null>('backup:exportToFile', kind, includeSecrets),
    restoreFromFile: (opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean }) =>
      invoke<{
        connections: number
        environments: number
        aiProviders: number
        collections: number
        items: number
        apiEnvironments: number
        settings: boolean
      } | null>('backup:restoreFromFile', opts)
  },
  net: {
    importFromFile: (kind: 'postman' | 'openapi') => invoke<Record<string, unknown> | null>('net:importFromFile', kind)
  },
  events: {
    onOperationLog: (cb: (e: OperationLogEntry) => void) => subscribe<OperationLogEntry>('oplog:entry', cb),
    onSshStatus: (cb: (p: { connectionId: string; status: string; message?: string }) => void) => subscribe('ssh:status', cb),
    onTerminalData: (cb: (p: { termId: string; data: string }) => void) => subscribe('terminal:data', cb),
    onTerminalExit: (cb: (p: { termId: string; exitCode: number | null; lost?:boolean }) => void) => subscribe('terminal:exit', cb),
    onSftpProgress: (cb: (p: TransferProgress) => void) => subscribe<TransferProgress>('sftp:progress', cb),
    onAiStream: (cb: (ev: import('@shared/types').AiStreamEvent) => void) => subscribe<import('@shared/types').AiStreamEvent>('ai:stream', cb),
    /** 其它窗口修改了设置（主题 / 快捷键 / SQL 模式等） */
    onSettingsChanged: (cb: (s: AppSettings) => void) => subscribe<AppSettings>('settings:changed', cb),
    /** 其它窗口增删改了连接 */
    onConnectionsChanged: (cb: () => void) => subscribe('connections:changed', cb),
    /** 其它窗口增删改了环境 */
    onEnvironmentsChanged: (cb: () => void) => subscribe('environments:changed', cb)
  }
}

export type WorkbenchApi = typeof api

contextBridge.exposeInMainWorld('api', api)