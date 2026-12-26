import type { ApiSendOptions } from '../../shared/types'
import type { AppContext } from '../appContext'
import { importPostmanCollection } from '../services/api/postman'
import { importOpenApi, generateOpenApi } from '../services/api/openapi'
import { exportPostmanCollection } from '../services/api/postman'
import { parseEnvConnections } from '../services/connectionImporter'
import type { Register } from './registration'

export function registerApi(ctx: AppContext, h: Register): void {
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
  h('api:runCollection', async (_e, opts: import('../../shared/types').CollectionRunOptions) => ctx.apiRunner.run(opts))
  h('api:streamStart', (event, req: import('../../shared/types').ApiStreamRequest) => {
    ctx.apiStream.forWindow(event.sender).startSse(req, ctx.apiStream.eventsFor(event.sender))
    return true
  })
  h('api:streamCancel', (event, streamId: string) => {
    ctx.apiStream.forWindow(event.sender).cancelSse(streamId)
    return true
  })
  h('api:wsConnect', (event, req: import('../../shared/types').ApiWsRequest) => {
    ctx.apiStream.forWindow(event.sender).wsConnect(req, ctx.apiStream.eventsFor(event.sender))
    return true
  })
  h('api:wsSend', (event, wsId: string, data: string) => ctx.apiStream.forWindow(event.sender).wsSend(wsId, data))
  h('api:wsClose', (event, wsId: string) => {
    ctx.apiStream.forWindow(event.sender).wsClose(wsId)
    return true
  })
  h('api:curlImport', async (_e, text: string) => {
    const { parseCurlCommand } = await import('../../shared/curl')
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
}
