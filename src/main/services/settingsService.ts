import { DEFAULT_SETTINGS, DEFAULT_SHORTCUTS, type AppSettings } from '../../shared/types'
import type { LocalDatabase } from '../infrastructure/database'

const SETTINGS_KEY = 'app.settings'

export class SettingsService {
  constructor(private db: LocalDatabase) {}

  get(): AppSettings {
    const row = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', SETTINGS_KEY)
    let stored: Partial<AppSettings> = {}
    if (row?.value) {
      try {
        stored = JSON.parse(row.value)
      } catch {
        stored = {}
      }
    }
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(stored.shortcuts ?? {}) },
      layout: { ...DEFAULT_SETTINGS.layout, ...(stored.layout ?? {}) },
      knownHosts: { ...(stored.knownHosts ?? {}) },
      apiGlobalVariables: stored.apiGlobalVariables ?? []
    }
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const cur = this.get()
    const next: AppSettings = {
      ...cur,
      ...patch,
      shortcuts: patch.shortcuts ? { ...cur.shortcuts, ...patch.shortcuts } : cur.shortcuts,
      layout: patch.layout ? { ...cur.layout, ...patch.layout } : cur.layout,
      knownHosts: patch.knownHosts ? { ...patch.knownHosts } : cur.knownHosts
    }
    this.db.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      SETTINGS_KEY,
      JSON.stringify(next),
      Date.now()
    )
    return next
  }

  getKnownHosts(): Record<string, string> {
    return this.get().knownHosts
  }

  trustHost(hostKey: string, fingerprint: string): void {
    const hosts = { ...this.get().knownHosts, [hostKey]: fingerprint }
    this.update({ knownHosts: hosts })
  }

  removeKnownHost(hostKey: string): void {
    const hosts = { ...this.get().knownHosts }
    delete hosts[hostKey]
    this.update({ knownHosts: hosts })
  }

  getSettingRaw<T>(key: string, fallback: T): T {
    const row = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)
    if (!row) return fallback
    try {
      return JSON.parse(row.value) as T
    } catch {
      return fallback
    }
  }

  setSettingRaw(key: string, value: unknown): void {
    this.db.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      key,
      JSON.stringify(value),
      Date.now()
    )
  }
}