import type { ApiRequestConfig, HttpMethod, KeyValueItem } from '@shared/types'
import { uid } from '../../lib/utils'

export const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

export function methodColor(method: string): string {
  switch (method) {
    case 'GET': return '#16a34a'
    case 'POST': return '#d97706'
    case 'PUT': return '#2563eb'
    case 'PATCH': return '#7c3aed'
    case 'DELETE': return '#dc2626'
    case 'HEAD': return '#0891b2'
    default: return '#64748b'
  }
}
export function newKV(key = '', value = ''): KeyValueItem {
  return { id: uid('kv_'), key, value, enabled: true }
}
export function emptyConfig(): ApiRequestConfig {
  return {
    method: 'GET',
    url: '',
    params: [newKV()],
    headers: [newKV()],
    auth: { type: 'inherit' },
    body: { type: 'none', raw: '', formData: [], urlencoded: [] },
    scripts: { preRequest: '', test: '' }
  }
}
export function normalizeConfig(raw: unknown): ApiRequestConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<ApiRequestConfig>
  const base = emptyConfig()
  const fixKv = (arr: unknown): KeyValueItem[] => (Array.isArray(arr) ? (arr as KeyValueItem[]).map((x) => ({ ...x, id: x.id || uid('kv_'), key: x.key ?? '', value: x.value ?? '', enabled: x.enabled !== false })) : [newKV()])
  return {
    method: (r.method && METHODS.includes(r.method) ? r.method : 'GET') as HttpMethod,
    url: r.url ?? '',
    params: fixKv(r.params),
    headers: fixKv(r.headers),
    auth: { ...base.auth, ...(r.auth ?? {}) },
    body: { ...base.body, ...(r.body ?? {}) },
    scripts: { ...base.scripts, ...(r.scripts ?? {}) },
    timeoutMs: r.timeoutMs,
    followRedirects: r.followRedirects
  }
}
export const isSecretName = (k: string): boolean => /token|secret|password|key|authorization|cookie/i.test(k)
