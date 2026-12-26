import { monitoring } from '../../shared/dbStudio'
import { SqlJobs } from '../services/sqlJobs'
import { dialog, BrowserWindow, app } from 'electron'
import { QueryRegistry } from '../services/database/queryControl'
import { randomUUID } from 'crypto'
import type { RowMutationRequest, SqlExecuteRequest, TableDataRequest } from '../../shared/types'
import type { AppContext } from '../appContext'
import type { Register } from './registration'

export function registerDatabase(ctx: AppContext, h: Register): void {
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
    async (_e, connectionId: string, type: import('../../shared/types').DbObjectType, name: string, database?: string, schema?: string) =>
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
  h('db:protect', (_e, id: string, input?: import('../../shared/types').DbPolicy | 'grant' | 'revoke') => ctx.dbService.protect(id, input))
  const queries = new QueryRegistry()
  h('db:execute', (event, req: SqlExecuteRequest) =>
    queries.run(event.sender.id, req.queryId || randomUUID(), (control) => ctx.dbService.execute(req, { control, owner: event.sender.id }))
  )
  h('db:cancelQuery', (event, queryId: string) => queries.cancel(event.sender.id, queryId))
  h('db:importRows', async (_e, req: import('../../shared/types').ImportRowsRequest) => {
    ctx.dbService.writable(req.connectionId)
    return ctx.dbExtras.importRows(req)
  })
  h('db:compareSchema', async (_e, req: import('../../shared/types').SchemaCompareRequest) => ctx.dbExtras.compareSchema(req))
  h('db:transferData', async (_e, req: import('../../shared/types').DataTransferRequest) => {
    ctx.dbService.writable(req.target.connectionId)
    return ctx.dbExtras.transferData(req)
  })
  h('db:dumpToFile', async (_e, req: import('../../shared/types').DumpRequest) => {
    const win = BrowserWindow.getFocusedWindow() ?? ctx.getWindow()
    const conn = ctx.conns.get(req.connectionId)
    const safeName = (req.database || conn?.name || 'database').replace(/[^\w.-]+/g, '_')
    const res = await dialog.showSaveDialog(win!, { defaultPath: `${safeName}-dump.sql`, filters: [{ name: 'SQL', extensions: ['sql'] }] })
    if (res.canceled || !res.filePath) return null
    return ctx.dbExtras.dumpToFile(req, res.filePath)
  })
  h('db:restoreFromFile', async (_e, req: import('../../shared/types').RestoreFileRequest) => {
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
  h('db:semanticHistory', (_e, id:string, database?:string) => ctx.dbService.semanticHistory(id,database))
  h('db:semanticRevision', (_e, id:string, database:string | undefined, version:number) => ctx.dbService.getSemanticModel(id,database,version))
  h('db:semanticLoad', (_e, connectionId: string, database?: string) => ctx.dbService.loadSemanticEditorModel(connectionId, database))
  h('db:semanticSave', (_e, model: import('../../shared/types').SemanticModel) => {
    const saved=ctx.dbService.saveSemanticModel(model)
    ctx.broadcast('db:semanticChanged',{connectionId:model.connectionId,database:model.database})
    return saved
  })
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
}
