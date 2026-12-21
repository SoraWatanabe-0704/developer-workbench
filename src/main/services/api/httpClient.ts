import { readFileSync } from 'fs'
import { basename } from 'path'
import type { ApiAuth, ApiRequestConfig, ApiSendOptions, ApiSendResult, ApiTestResult, KeyValueItem } from '../../../shared/types'
import type { SettingsService } from '../settingsService'
import type { OperationLogger } from '../coreStores'
import type { HistoryStore } from '../aiProviderService'
import type { ApiStore } from './apiStore'
import { runScript, type SandboxVariableChange } from './scriptSandbox'

const MAX_PREVIEW = 2 * 1024 * 1024

export function interpolate(text: string, scope: Record<string, string>): string {
  if (!text) return text
  return text.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (m, key: string) => (key in scope ? scope[key] : m))
}

function varsToScope(items: KeyValueItem[] | undefined, scope: Record<string, string>): void {
  for (const it of items ?? []) {
    if (it.enabled && it.key?.trim()) scope[it.key.trim()] = it.value ?? ''
  }
}

export class HttpClientService {
  /** 简易 Cookie Jar：按 host 保存 name=value（会话级，可清空） */
  private cookies = new Map<string, Map<string, string>>()

  constructor(
    private apiStore: ApiStore,
    private settings: SettingsService,
    private history: HistoryStore,
    private opLog: OperationLogger
  ) {}

  private hostOf(url: string): string {
    try {
      return new URL(url).hostname.toLowerCase()
    } catch {
      return ''
    }
  }

  private cookieHeaderFor(url: string): string {
    const host = this.hostOf(url)
    const jar = this.cookies.get(host)
    if (!jar || jar.size === 0) return ''
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  private storeSetCookies(url: string, setCookies: string[]): void {
    const host = this.hostOf(url)
    if (!host || setCookies.length === 0) return
    const jar = this.cookies.get(host) ?? new Map<string, string>()
    for (const raw of setCookies) {
      const pair = raw.split(';')[0] ?? ''
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (!name) continue
      // 过期/删除 Cookie
      if (/max-age=0/i.test(raw)) jar.delete(name)
      else jar.set(name, value)
    }
    this.cookies.set(host, jar)
  }

  listCookies(): { domain: string; name: string; value: string }[] {
    const out: { domain: string; name: string; value: string }[] = []
    for (const [domain, jar] of this.cookies) {
      for (const [name, value] of jar) out.push({ domain, name, value })
    }
    return out.sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name))
  }

  clearCookies(): void {
    this.cookies.clear()
  }

  /** 配置了代理时通过 Electron net.fetch 发送（走 session 代理设置） */
  private async doFetch(url: string, init?: RequestInit): Promise<Response> {
    const proxy = this.settings.get().apiProxyUrl?.trim()
    if (!proxy) return fetch(url, init)
    const { net } = await import('electron')
    return (await net.fetch(url, init as never)) as unknown as Response
  }

  buildVariableScope(opts: ApiSendOptions): Record<string, string> {
    const scope: Record<string, string> = {}
    // 优先级：全局 < Collection < 环境；局部变量在脚本内覆盖
    varsToScope(this.settings.get().apiGlobalVariables, scope)
    varsToScope(opts.collectionVariables, scope)
    if (opts.environmentId) {
      const env = this.apiStore.getApiEnvironment(opts.environmentId)
      if (env) varsToScope(env.vars, scope)
    }
    return scope
  }

  async send(opts: ApiSendOptions): Promise<ApiSendResult> {
    const start = performance.now()
    const req: ApiRequestConfig = JSON.parse(JSON.stringify(opts.request))
    const scope = this.buildVariableScope(opts)
    const env = opts.environmentId ? this.apiStore.getApiEnvironment(opts.environmentId) : undefined
    const isProduction = !!env?.isProduction
    const interp = (s: string): string => interpolate(s, scope)

    const emptyResult = (error: string, extra?: Partial<ApiSendResult>): ApiSendResult => ({
      ok: false,
      status: 0,
      statusText: '',
      headers: [],
      contentType: '',
      bodyText: '',
      size: 0,
      durationMs: Math.round(performance.now() - start),
      truncated: false,
      finalUrl: req.url,
      method: req.method,
      resolvedHeaders: [],
      tests: [],
      consoleLogs: [],
      error,
      ...extra
    })

    let url = interp(req.url.trim())
    if (!url) return emptyResult('请求 URL 为空')
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url

    // 有效认证：请求级覆盖继承（Collection → Folder → Request）
    let auth: ApiAuth = req.auth && req.auth.type !== 'inherit' ? req.auth : opts.inheritedAuth ?? { type: 'none' }
    const headers: { key: string; value: string }[] = []
    for (const h of req.headers ?? []) {
      if (h.enabled && h.key?.trim()) headers.push({ key: interp(h.key.trim()), value: interp(h.value ?? '') })
    }
    const setHeader = (key: string, value: string): void => {
      const i = headers.findIndex((h) => h.key.toLowerCase() === key.toLowerCase())
      if (i >= 0) headers[i].value = value
      else headers.push({ key, value })
    }

    try {
      // 认证处理
      if (auth.type === 'basic') {
        const user = interp(auth.username ?? '')
        const pass = interp(auth.password ?? '')
        if (user || pass) setHeader('Authorization', 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64'))
      } else if (auth.type === 'bearer') {
        const token = interp(auth.token ?? '')
        if (token) setHeader('Authorization', `Bearer ${token}`)
      } else if (auth.type === 'apikey') {
        const name = interp(auth.apiKeyName || 'X-API-Key')
        const value = interp(auth.apiKeyValue ?? '')
        if (auth.apiKeyIn === 'query') {
          // 稍后拼接到 URL
        } else if (value) {
          setHeader(name, value)
        }
      } else if (auth.type === 'oauth2' && auth.oauth2) {
        let token = interp(auth.oauth2.accessToken ?? '')
        if (!token && auth.oauth2.tokenUrl && auth.oauth2.clientId) {
          const form = new URLSearchParams()
          form.set('grant_type', auth.oauth2.grantType || 'client_credentials')
          form.set('client_id', interp(auth.oauth2.clientId))
          if (auth.oauth2.clientSecret) form.set('client_secret', interp(auth.oauth2.clientSecret))
          if (auth.oauth2.scope) form.set('scope', interp(auth.oauth2.scope))
          const tokenRes = await this.doFetch(interp(auth.oauth2.tokenUrl), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() })
          const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string; error?: string }
          if (!tokenRes.ok || !tokenJson.access_token) {
            return emptyResult(`OAuth2 获取 Token 失败：${tokenJson.error_description || tokenJson.error || tokenRes.status}`)
          }
          token = tokenJson.access_token
        }
        if (token) setHeader('Authorization', `Bearer ${token}`)
      }

      // 拼接 Query Params
      let finalUrl = url
      const parseUrl = (): URL => new URL(finalUrl)
      let u: URL
      try {
        u = parseUrl()
      } catch {
        return emptyResult(`URL 格式不正确：${finalUrl}`)
      }
      for (const p of req.params ?? []) {
        if (p.enabled && p.key?.trim()) u.searchParams.append(interp(p.key.trim()), interp(p.value ?? ''))
      }
      if (auth.type === 'apikey' && auth.apiKeyIn === 'query') {
        const name = interp(auth.apiKeyName || 'api_key')
        const value = interp(auth.apiKeyValue ?? '')
        if (value) u.searchParams.append(name, value)
      }
      finalUrl = u.toString()

      // 构造请求体
      let bodyInit: RequestInit['body'] | undefined
      let bodyText: string | null = null
      const bodyType = req.body?.type ?? 'none'
      if (bodyType !== 'none' && req.method !== 'GET' && req.method !== 'HEAD') {
        if (bodyType === 'json') {
          bodyText = interp(req.body.raw ?? '')
          bodyInit = bodyText
          if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) setHeader('Content-Type', 'application/json')
        } else if (bodyType === 'raw') {
          bodyText = interp(req.body.raw ?? '')
          bodyInit = bodyText
          if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) setHeader('Content-Type', req.body.rawContentType || 'text/plain')
        } else if (bodyType === 'urlencoded') {
          const sp = new URLSearchParams()
          for (const kv of req.body.urlencoded ?? []) {
            if (kv.enabled && kv.key?.trim()) sp.append(interp(kv.key.trim()), interp(kv.value ?? ''))
          }
          bodyText = sp.toString()
          bodyInit = bodyText
          setHeader('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8')
        } else if (bodyType === 'form-data') {
          const fd = new FormData()
          for (const f of req.body.formData ?? []) {
            if (!f.enabled || !f.key?.trim()) continue
            if (f.kind === 'file' && f.filePath) {
              const filePath = interp(f.filePath)
              const buf = readFileSync(filePath)
              fd.append(f.key.trim(), new Blob([buf]), basename(filePath))
            } else {
              fd.append(f.key.trim(), interp(f.value ?? ''))
            }
          }
          bodyInit = fd
          // 让 fetch 自动设置 multipart boundary
          const idx = headers.findIndex((h) => h.key.toLowerCase() === 'content-type')
          if (idx >= 0 && /multipart\/form-data/i.test(headers[idx].value)) headers.splice(idx, 1)
        } else if (bodyType === 'binary') {
          if (req.body.binaryFilePath) {
            const filePath = interp(req.body.binaryFilePath)
            const buf = readFileSync(filePath)
            bodyInit = new Blob([buf])
            if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) setHeader('Content-Type', 'application/octet-stream')
          }
        }
      }

      // 变量（脚本可读写）
      const envVars: Record<string, string> = {}
      if (env) varsToScope(env.vars, envVars)
      const globalsVars: Record<string, string> = {}
      varsToScope(this.settings.get().apiGlobalVariables, globalsVars)
      const localVars: Record<string, string> = {}

      const hostSendGet = async (method: string, targetUrl: string, hdrs: Record<string, string>, timeoutMs = 15000): Promise<{ code: number; status: string; headers: Record<string, string>; bodyText: string }> => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), timeoutMs)
        try {
          const r = await this.doFetch(targetUrl, { method, headers: hdrs, redirect: 'follow', signal: ctrl.signal })
          const text = (await r.text()).slice(0, MAX_PREVIEW)
          const h: Record<string, string> = {}
          r.headers.forEach((v, k) => (h[k] = v))
          return { code: r.status, status: r.statusText, headers: h, bodyText: text }
        } finally {
          clearTimeout(t)
        }
      }

      // 前置脚本
      const allChanges: SandboxVariableChange[] = []
      if (req.scripts?.preRequest?.trim()) {
        const pre = await runScript({
          code: req.scripts.preRequest,
          eventName: 'prerequest',
          requestName: opts.recipeName,
          request: { method: req.method, url: finalUrl, headers, body: bodyText },
          environmentVars: envVars,
          globalsVars,
          localVars,
          hooks: { sendRequest: (a) => hostSendGet(a.method, interpolate(a.url, { ...scope, ...envVars }), a.headers ?? {}, 10000) }
        })
        allChanges.push(...pre.variableChanges)
        for (const c of pre.variableChanges) {
          if (c.scope === 'environment') {
            if (c.value === null) delete envVars[c.key]
            else envVars[c.key] = c.value
          } else if (c.scope === 'globals') {
            if (c.value === null) delete globalsVars[c.key]
            else globalsVars[c.key] = c.value
          } else {
            if (c.value === null) delete localVars[c.key]
            else localVars[c.key] = c.value
          }
        }
        // 应用脚本对请求的修改
        req.method = pre.request.method.toUpperCase() as ApiRequestConfig['method']
        finalUrl = pre.request.url
        headers.length = 0
        headers.push(...pre.request.headers)
        if (pre.request.body !== null && pre.request.body !== bodyText && bodyInit !== undefined && !(bodyInit instanceof FormData) && !(bodyInit instanceof Blob)) {
          bodyInit = pre.request.body
          bodyText = pre.request.body
        }
      }

      // Cookie Jar：未显式设置 Cookie 时自动附带该 host 已保存的 Cookie
      if (this.settings.get().apiUseCookies !== false && !headers.some((h) => h.key.toLowerCase() === 'cookie')) {
        const cookie = this.cookieHeaderFor(finalUrl)
        if (cookie) headers.push({ key: 'Cookie', value: cookie })
      }

      // 发送请求
      const timeoutMs = req.timeoutMs && req.timeoutMs > 0 ? req.timeoutMs : 30000
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      const reqHeaders: Record<string, string> = {}
      for (const h of headers) reqHeaders[h.key] = h.value
      let res: Response
      try {
        res = await this.doFetch(finalUrl, {
          method: req.method,
          headers: reqHeaders,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyInit,
          redirect: req.followRedirects === false ? 'manual' : 'follow',
          signal: ctrl.signal
        })
      } catch (e) {
        clearTimeout(timer)
        const err = e as Error
        const msg = err.name === 'AbortError' ? `请求超时（${timeoutMs}ms）` : `请求失败：${err.message}${(err as { cause?: { message?: string } }).cause?.message ? '（' + (err as { cause?: { message?: string } }).cause?.message + '）' : ''}`
        return emptyResult(msg)
      }
      clearTimeout(timer)

      // 保存响应的 Set-Cookie
      if (this.settings.get().apiUseCookies !== false) {
        const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie
        const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie') as string] : [])
        this.storeSetCookies(finalUrl, setCookies)
      }

      const ab = await res.arrayBuffer()
      const buf = Buffer.from(ab)
      const durationMs = Math.round(performance.now() - start)
      const respHeaders: { key: string; value: string }[] = []
      res.headers.forEach((value, key) => respHeaders.push({ key, value }))
      const contentType = res.headers.get('content-type') || ''
      const isBinary = /^(image\/|audio\/|video\/|application\/pdf|application\/octet-stream|application\/zip|application\/x-)/i.test(contentType)
      const truncated = buf.length > MAX_PREVIEW
      const slice = truncated ? buf.subarray(0, MAX_PREVIEW) : buf
      const responseText = isBinary ? '' : slice.toString('utf8')

      // 后置测试脚本
      let tests: ApiTestResult[] = []
      let consoleLogs: string[] = []
      let scriptError: string | undefined
      if (req.scripts?.test?.trim()) {
        const post = await runScript({
          code: req.scripts.test,
          eventName: 'test',
          requestName: opts.recipeName,
          request: { method: req.method, url: finalUrl, headers, body: bodyText },
          response: {
            code: res.status,
            status: res.statusText,
            headers: respHeaders,
            bodyText: responseText,
            responseTime: durationMs,
            responseSize: buf.length
          },
          environmentVars: envVars,
          globalsVars,
          localVars,
          hooks: { sendRequest: (a) => hostSendGet(a.method, interpolate(a.url, { ...scope, ...envVars }), a.headers ?? {}, 10000) }
        })
        tests = post.tests
        consoleLogs = post.consoleLogs
        allChanges.push(...post.variableChanges)
        if (!post.ok) scriptError = post.error
      }

      // 记录历史
      try {
        this.history.addApiHistory({
          collectionId: opts.collectionId ?? null,
          requestId: opts.requestId ?? null,
          name: opts.recipeName || `${req.method} ${res.url || finalUrl}`,
          method: req.method,
          url: finalUrl,
          status: res.status,
          durationMs,
          ok: res.ok,
          request: req
        })
      } catch {
        /* ignore */
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        this.opLog.log({
          module: 'api',
          action: `API 请求 ${req.method}`,
          target: finalUrl.slice(0, 300),
          environment: env?.name ?? null,
          result: res.ok ? 'success' : 'failure',
          detail: `HTTP ${res.status} · ${durationMs}ms`,
          aiGenerated: false,
          userConfirmed: !isProduction
        })
      }

      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        headers: respHeaders,
        contentType,
        bodyText: responseText,
        bodyBase64: isBinary ? slice.toString('base64') : undefined,
        size: buf.length,
        durationMs,
        truncated,
        finalUrl: res.url || finalUrl,
        method: req.method,
        resolvedHeaders: headers,
        tests,
        consoleLogs: scriptError ? [...consoleLogs, `[脚本错误] ${scriptError}`] : consoleLogs,
        error: scriptError ? `测试脚本执行出错：${scriptError}` : undefined,
        variableChanges: allChanges
      }
    } catch (e) {
      return emptyResult((e as Error).message || String(e))
    }
  }
}