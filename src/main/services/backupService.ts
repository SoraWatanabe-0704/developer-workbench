import { readFileSync, writeFileSync } from 'fs'
import type { AppSettings, BackupPayload, Environment } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'
import type { ConnectionManager, EnvironmentManager } from './coreStores'
import type { AiProviderService } from './aiProviderService'
import type { ApiStore } from './api/apiStore'
import type { SettingsService } from './settingsService'
import { exportPostmanCollection } from './api/postman'

export class BackupService {
  constructor(
    private db: LocalDatabase,
    private conns: ConnectionManager,
    private envs: EnvironmentManager,
    private providers: AiProviderService,
    private apiStore: ApiStore,
    private settings: SettingsService
  ) {}

  exportAll(includeSecrets: boolean): BackupPayload {
    return {
      app: 'developer-workbench',
      version: 1,
      exportedAt: Date.now(),
      includeSecrets,
      environments: this.envs.list(),
      connections: this.conns.exportAll(includeSecrets),
      aiProviders: this.providers.exportAll(includeSecrets),
      apiCollections: this.apiStore.listCollections(),
      apiItems: this.apiStore.listItems(),
      apiEnvironments: this.apiStore.listApiEnvironments(),
      settings: this.settings.get()
    }
  }

  exportToFile(filePath: string, includeSecrets: boolean): number {
    const payload = this.exportAll(includeSecrets)
    const text = JSON.stringify(payload, null, 2)
    writeFileSync(filePath, text, 'utf8')
    return Buffer.byteLength(text)
  }

  exportConnectionsToFile(filePath: string, includeSecrets: boolean): number {
    const data = { app: 'developer-workbench', kind: 'connections', version: 1, exportedAt: Date.now(), includeSecrets, connections: this.conns.exportAll(includeSecrets) }
    const text = JSON.stringify(data, null, 2)
    writeFileSync(filePath, text, 'utf8')
    return Buffer.byteLength(text)
  }

  exportCollectionsToFile(filePath: string, collectionId?: string): number {
    const collections = this.apiStore.listCollections().filter((c) => !collectionId || c.id === collectionId)
    const postmanCollections = collections.map((c) => exportPostmanCollection(c, this.apiStore.listItems(c.id)))
    const text = JSON.stringify(collectionId ? postmanCollections[0] : postmanCollections, null, 2)
    writeFileSync(filePath, text, 'utf8')
    return Buffer.byteLength(text)
  }

  exportEnvVarsToFile(filePath: string): number {
    const data = { app: 'developer-workbench', kind: 'api-environments', version: 1, exportedAt: Date.now(), apiEnvironments: this.apiStore.listApiEnvironments(), globalVariables: this.settings.get().apiGlobalVariables }
    const text = JSON.stringify(data, null, 2)
    writeFileSync(filePath, text, 'utf8')
    return Buffer.byteLength(text)
  }

  exportLayoutToFile(filePath: string): number {
    const text = JSON.stringify({ app: 'developer-workbench', kind: 'workspace-layout', version: 1, exportedAt: Date.now(), layout: this.settings.get().layout, shortcuts: this.settings.get().shortcuts }, null, 2)
    writeFileSync(filePath, text, 'utf8')
    return Buffer.byteLength(text)
  }

  exportConnectionsJSON(includeSecrets: boolean): string {
    return JSON.stringify({ app: 'developer-workbench', kind: 'connections', version: 1, exportedAt: Date.now(), includeSecrets, connections: this.conns.exportAll(includeSecrets) }, null, 2)
  }

  /** 从备份文件恢复（按需选择恢复内容） */
  restoreFromFile(filePath: string, opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean } = {}): { connections: number; environments: number; aiProviders: number; collections: number; items: number; apiEnvironments: number; settings: boolean } {
    const text = readFileSync(filePath, 'utf8')
    let payload: BackupPayload
    try {
      payload = JSON.parse(text)
    } catch (e) {
      throw new Error('备份文件不是合法的 JSON：' + (e as Error).message)
    }
    return this.restorePayload(payload, opts)
  }

  restorePayload(
    payload: BackupPayload,
    opts: { connections?: boolean; environments?: boolean; aiProviders?: boolean; api?: boolean; settings?: boolean } = {}
  ): { connections: number; environments: number; aiProviders: number; collections: number; items: number; apiEnvironments: number; settings: boolean } {
    if (payload.app !== 'developer-workbench') throw new Error('不是 Developer Workbench 的备份文件')
    const result = { connections: 0, environments: 0, aiProviders: 0, collections: 0, items: 0, apiEnvironments: 0, settings: false }
    const doEnv = opts.environments !== false
    const doConn = opts.connections !== false
    const doAi = opts.aiProviders !== false
    const doApi = opts.api !== false
    const doSettings = opts.settings !== false

    if (doSettings && payload.settings) {
      const { knownHosts: _kh, ...rest } = payload.settings as Partial<AppSettings>
      this.settings.update(rest)
      result.settings = true
    }
    if (doEnv && Array.isArray(payload.environments)) {
      const existing = this.envs.list()
      for (const env of payload.environments) {
        if (existing.some((e) => e.id === env.id)) continue
        try {
          this.db.run(
            'INSERT INTO environments (id, name, type, color, is_production, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            env.id,
            env.name,
            env.type,
            env.color,
            env.isProduction ? 1 : 0,
            env.createdAt || Date.now()
          )
          result.environments++
        } catch {
          /* 名称冲突时跳过 */
        }
      }
    }
    if (doConn && Array.isArray(payload.connections)) {
      try {
        result.connections = this.conns.importAll(payload.connections as never)
      } catch {
        /* ignore */
      }
    }
    if (doAi && Array.isArray(payload.aiProviders)) {
      for (const p of payload.aiProviders) {
        try {
          const created = this.providers.create({ name: p.name, type: p.type, baseUrl: p.baseUrl, model: p.model, temperature: p.temperature, maxTokens: p.maxTokens, timeoutMs: p.timeoutMs, apiKey: p.secretsEncrypted ? undefined : p.apiKey })
          if (p.secretsEncrypted) this.db.run('UPDATE ai_providers SET secrets = ? WHERE id = ?', p.secretsEncrypted, created.id)
          result.aiProviders++
        } catch {
          /* ignore */
        }
      }
    }
    if (doApi) {
      for (const c of payload.apiCollections ?? []) {
        try {
          this.db.run(
            'INSERT OR IGNORE INTO api_collections (id, name, description, variables, auth, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            c.id,
            c.name,
            c.description ?? '',
            JSON.stringify(c.variables ?? []),
            JSON.stringify(c.auth ?? { type: 'none' }),
            c.createdAt || Date.now(),
            c.updatedAt || Date.now()
          )
          result.collections++
        } catch {
          /* ignore */
        }
      }
      for (const it of payload.apiItems ?? []) {
        try {
          this.db.run(
            'INSERT OR IGNORE INTO api_items (id, collection_id, parent_id, type, name, sort_order, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            it.id,
            it.collectionId,
            it.parentId ?? null,
            it.type,
            it.name,
            it.sortOrder ?? 0,
            JSON.stringify(it.data ?? {}),
            it.createdAt || Date.now(),
            it.updatedAt || Date.now()
          )
          result.items++
        } catch {
          /* ignore */
        }
      }
      for (const e of payload.apiEnvironments ?? []) {
        try {
          this.db.run(
            'INSERT OR IGNORE INTO api_environments (id, name, vars, is_production, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            e.id,
            e.name,
            JSON.stringify(e.vars ?? []),
            e.isProduction ? 1 : 0,
            e.createdAt || Date.now(),
            e.updatedAt || Date.now()
          )
          result.apiEnvironments++
        } catch {
          /* ignore */
        }
      }
    }
    void (undefined as unknown as Environment)
    return result
  }
}