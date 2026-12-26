import type { EsDslRequest } from '../../shared/types'
import type { AppContext } from '../appContext'
import type { Register, ApprovalFor } from './registration'

export function registerDataStores(ctx: AppContext, h: Register, approvalFor: ApprovalFor): void {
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
}
