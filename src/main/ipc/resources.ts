import { randomUUID } from 'node:crypto'
import { dialog } from 'electron'
import type { AppContext } from '../appContext'
import type { StudioRuntime } from '../services/studio/runtime'
import type { Register } from './registration'
import { endpoint, nacos } from '../services/nacos'
import {
  configFor,
  groupResources,
  linkKey,
  validateResource,
  type Profile,
  type Query,
  type ImportBatch,
  type ResourceLink
} from '../../shared/resources'

interface Row {
  profile: string
  auth: string | null
}
export function registerResources(ctx: AppContext, h: Register, studio: StudioRuntime) {
  const db = ctx.db
  const changed = () => ctx.broadcast('resources:changed', null)
  const find = (id: string) => db.get<Row>('SELECT * FROM nacos_profiles WHERE id=?', id)
  h('resources:profiles', () => db.all<Row>('SELECT * FROM nacos_profiles').map((r) => ({ ...JSON.parse(r.profile), hasAuth: !!r.auth })))
  h('resources:save', (_, p: Profile, credential: string, clear: boolean) => {
    const previous = find(p.id)
    const old: Profile | undefined = previous && JSON.parse(previous.profile)
    const id = old?.id || randomUUID()
    const url = endpoint(p.url)
    if (!p.name.trim() || !['v1', 'v3'].includes(p.api)) throw Error('请填写名称与 API 版本')
    if (p.sshId) ctx.requireSsh(p.sshId)
    if (p.environmentId && !ctx.envs.get(p.environmentId)) throw Error('环境不存在')
    if (old && (old.url !== url || old.sshId !== p.sshId || old.environmentId !== p.environmentId || old.project !== p.project))
      throw Error('地址、路由、项目或环境发生变化，请另存为新连接')
    const data: Profile = {
      id,
      name: p.name.trim(),
      url,
      api: p.api,
      project: p.project,
      environmentId: p.environmentId,
      namespace: p.namespace,
      sshId: p.sshId
    }
    const auth = clear ? null : credential ? ctx.secure.encryptJSON({ credential }) : previous?.auth || null
    db.run('INSERT OR REPLACE INTO nacos_profiles VALUES(?,?,?)', id, JSON.stringify(data), auth)
    changed()
    return { ...data, hasAuth: !!auth }
  })
  h('resources:delete', (_, id: string) => {
    db.run('DELETE FROM nacos_profiles WHERE id=?', id)
    changed()
  })
  h('resources:request', async (e, q: Query) => {
    const row = find(q.profileId)
    if (!row) throw Error('请先保存 Nacos 连接')
    const p: Profile = JSON.parse(row.profile)
    const auth = ctx.secure.decryptJSON(row.auth).credential || ''
    if (row.auth && !auth) throw Error('无法解密 Nacos 凭据，请重新填写')
    if (q.action !== 'publish') return nacos(ctx, p, q, auth)
    const env = ctx.envs.get(p.environmentId)
    const target = [env?.name, p.url, q.namespace || 'public', q.group, q.dataId].filter(Boolean).join(' / ')
    const audit = (result: 'success' | 'failure' | 'cancelled') =>
      ctx.opLog.log({ module: 'nacos', action: '发布配置', target, result, userConfirmed: result !== 'cancelled' })
    const answer = await dialog.showMessageBox({
      type: 'warning',
      message: '确认发布 Nacos 配置？',
      detail: target,
      buttons: ['取消', '发布'],
      defaultId: 0,
      cancelId: 0
    })
    if (answer.response !== 1 || e.sender.isDestroyed() || find(p.id)?.profile !== row.profile || find(p.id)?.auth !== row.auth) {
      audit('cancelled')
      throw Error('发布取消或连接已改变')
    }
    try {
      const result = await nacos(ctx, p, q, auth)
      audit('success')
      return result
    } catch (err) {
      audit('failure')
      throw err
    }
  })
  h('resources:links', () =>
    db
      .all<{ resource: string; connection_id: string; id: string; updated_at: number }>(
        'SELECT * FROM resource_links ORDER BY updated_at DESC'
      )
      .map((r) => ({ ...JSON.parse(r.resource), connectionId: r.connection_id, id: r.id, updatedAt: r.updated_at }) as ResourceLink)
  )
  h('resources:unlink', (_, id: string) => {
    db.run('DELETE FROM resource_links WHERE id=?', id)
    changed()
  })
  h('resources:import', (_, batch: ImportBatch) => {
    const { environmentId, project, groups } = batch
    if (environmentId && !ctx.envs.get(environmentId)) throw Error('环境不存在')
    const result = db.db.transaction(() => {
      const connections = ctx.conns.list()
      const ids = new Set<string>()
      let created = 0,
        added = 0
      for (const { resources, existingId, existingVersion, password } of groups) {
        if (!resources.length || resources.some((r) => !validateResource(r))) throw Error('请补全资源信息')
        const matches = groupResources(resources, environmentId, connections)
        if (matches.length !== 1) throw Error('资源分组已改变')
        const group = matches[0]
        const first = resources[0]
        let conn = group.matches.find((c) => c.id === existingId)
        if (conn && existingVersion !== undefined && existingVersion !== conn.updatedAt) throw Error('连接已变更，请刷新预览')
        if (!conn) {
          if (existingId || group.defaultId !== 'new') throw Error('连接已变更，请刷新预览')
          conn = ctx.conns.create({
            name:
              first.kind +
              ' · ' +
              first.host +
              (first.kind === 'kafka' ? '' : ':' + first.port) +
              (first.username ? ' / ' + first.username : ''),
            kind: first.kind,
            environmentId,
            config: configFor(first),
            group: 'Services',
            secrets: password ? { password } : undefined
          })
          connections.push(conn)
          created++
        }
        ids.add(conn.id)
        for (const r of resources) {
          if (r.profileId) {
            const source = find(r.profileId)
            const p: Profile | undefined = source && JSON.parse(source.profile)
            if (!p || p.environmentId !== environmentId || p.project !== project) throw Error('来源已改变，请重新扫描')
          }
          const key = linkKey(r, project, conn.id)
          const { kind, host, port, username, database, tls, service, property, profileId, namespace, group, dataId } = r
          const payload = JSON.stringify({
            kind,
            host,
            port,
            username,
            database,
            tls,
            service,
            property,
            profileId,
            namespace,
            group,
            dataId,
            project
          })
          added += db.run('INSERT OR IGNORE INTO resource_links VALUES(?,?,?,?)', key, conn.id, payload, Date.now()).changes
        }
      }
      if (project) studio.addProjectConnections(project, ids)
      return { created, added, ids: [...ids] }
    })()
    ctx.opLog.log({
      module: 'connections',
      action: '导入服务关联',
      target: JSON.stringify({ created: result.created, added: result.added }),
      result: 'success',
      userConfirmed: true
    })
    ctx.broadcast('connections:changed', null)
    changed()
    return result
  })
}
