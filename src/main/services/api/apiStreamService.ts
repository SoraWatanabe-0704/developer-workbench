import type {
  ApiAuth,
  ApiRequestConfig,
  ApiStreamEvent,
  ApiStreamRequest,
  ApiWsRequest,
  CollectionRunItemResult,
  CollectionRunOptions,
  CollectionRunResult
} from '../../../shared/types'
import type { ApiStore } from './apiStore'
import type { HttpClientService } from './httpClient'
import { interpolate } from './httpClient'

/** Collection Runner：按文件夹树顺序执行集合内全部请求并汇总断言结果 */
export class ApiRunnerService {
  constructor(
    private apiStore: ApiStore,
    private http: HttpClientService
  ) {}

  async run(opts: CollectionRunOptions): Promise<CollectionRunResult> {
    const start = performance.now()
    const collection = this.apiStore.getCollection(opts.collectionId)
    if (!collection) throw new Error('集合不存在')
    const items = this.apiStore.listItems(opts.collectionId)
    const childrenOf = new Map<string | null, typeof items>()
    for (const it of items) {
      const arr = childrenOf.get(it.parentId) ?? []
      arr.push(it)
      childrenOf.set(it.parentId, arr)
    }
    for (const arr of childrenOf.values()) arr.sort((a, b) => Number(a.type === 'request') - Number(b.type === 'request') || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))

    interface Planned {
      item: (typeof items)[number]
      inheritedAuth?: ApiAuth
    }
    const planned: Planned[] = []
    const collect = (parentId: string | null, inheritedAuth: ApiAuth | undefined, depth: number): void => {
      if (depth > 50) return
      for (const it of childrenOf.get(parentId) ?? []) {
        if (it.type === 'folder') {
          const fa = (it.data as { auth?: ApiAuth }).auth
          collect(it.id, fa && fa.type !== 'inherit' ? fa : inheritedAuth, depth + 1)
        } else {
          planned.push({ item: it, inheritedAuth })
        }
      }
    }
    if (opts.folderId) {
      const folder = items.find((i) => i.id === opts.folderId && i.type === 'folder')
      if (!folder) throw new Error('文件夹不存在')
      const fa = (folder.data as { auth?: ApiAuth }).auth
      collect(folder.id, fa && fa.type !== 'inherit' ? fa : undefined, 0)
    } else {
      const ca = collection.auth && collection.auth.type !== 'inherit' ? collection.auth : undefined
      collect(null, ca, 0)
    }

    const results: CollectionRunItemResult[] = []
    const iterations = Math.max(1, Math.min(20, opts.iterations ?? 1))
    const delayMs = Math.max(0, Math.min(10000, opts.delayMs ?? 0))
    let passed = 0
    let failed = 0
    let stop = false
    for (let iter = 0; iter < iterations && !stop; iter++) {
      for (const p of planned) {
        const cfg = p.item.data as ApiRequestConfig
        const env = opts.environmentId ? this.apiStore.getApiEnvironment(opts.environmentId) : undefined
        let item: CollectionRunItemResult
        try {
          const res = await this.http.send({
            request: cfg,
            inheritedAuth: p.inheritedAuth,
            environmentId: opts.environmentId ?? null,
            collectionId: opts.collectionId,
            collectionVariables: collection.variables ?? [],
            requestId: p.item.id,
            recipeName: iterations > 1 ? `${p.item.name} #${iter + 1}` : p.item.name
          })
          const testsPassed = res.tests.every((t) => t.passed)
          const ok = !res.error && testsPassed && res.ok
          item = {
            itemId: p.item.id,
            name: iterations > 1 ? `${p.item.name} #${iter + 1}` : p.item.name,
            method: res.method || cfg.method,
            url: res.finalUrl || cfg.url,
            status: res.status,
            ok,
            durationMs: res.durationMs,
            tests: res.tests,
            error: res.error || (res.status === 0 ? '请求失败' : res.ok ? undefined : `HTTP ${res.status}`)
          }
          void env
        } catch (e) {
          item = {
            itemId: p.item.id,
            name: iterations > 1 ? `${p.item.name} #${iter + 1}` : p.item.name,
            method: cfg.method,
            url: cfg.url,
            status: null,
            ok: false,
            durationMs: 0,
            tests: [],
            error: (e as Error).message || String(e)
          }
        }
        results.push(item)
        if (item.ok) passed++
        else {
          failed++
          if (opts.stopOnFailure) {
            stop = true
            break
          }
        }
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      }
    }
    return {
      collectionId: opts.collectionId,
      total: results.length,
      passed,
      failed,
      durationMs: Math.round(performance.now() - start),
      items: results
    }
  }
}

/** SSE / WebSocket 调试流服务 */
export class ApiStreamService {
  private sseControllers = new Map<string, AbortController>()
  private sockets = new Map<string, WebSocket>()

  constructor(
    private apiStore: ApiStore,
    private http: HttpClientService
  ) {}

  private scopeFor(environmentId: string | null | undefined): Record<string, string> {
    return this.http.buildVariableScope({
      request: { method: 'GET', url: '', params: [], headers: [], auth: { type: 'none' }, body: { type: 'none' }, scripts: {} },
      environmentId
    })
  }

  private authHeader(auth: ApiAuth | undefined, scope: Record<string, string>): Record<string, string> {
    if (!auth) return {}
    if (auth.type === 'bearer') {
      const t = interpolate(auth.token ?? '', scope)
      return t ? { Authorization: `Bearer ${t}` } : {}
    }
    if (auth.type === 'basic') {
      const u = interpolate(auth.username ?? '', scope)
      const p = interpolate(auth.password ?? '', scope)
      return { Authorization: 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64') }
    }
    if (auth.type === 'apikey' && auth.apiKeyIn !== 'query') {
      const v = interpolate(auth.apiKeyValue ?? '', scope)
      return v ? { [interpolate(auth.apiKeyName || 'X-API-Key', scope)]: v } : {}
    }
    return {}
  }

  /** 启动 SSE 请求（在后台读取流并逐条推送事件） */
  startSse(req: ApiStreamRequest, emit: (ev: ApiStreamEvent) => void): void {
    if (this.sseControllers.has(req.streamId)) throw new Error('SSE 请求标识已在使用')
    const request = req.request
    const scope = this.http.buildVariableScope({ request, environmentId: req.environmentId, collectionVariables: req.collectionVariables })
    let url = interpolate(request.url.trim(), scope)
    if (!url) {
      emit({ id: req.streamId, type: 'error', error: '请求 URL 为空' })
      return
    }
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url
    try {
      const u = new URL(url)
      for (const p of request.params ?? []) {
        if (p.enabled && p.key?.trim()) u.searchParams.append(interpolate(p.key.trim(), scope), interpolate(p.value ?? '', scope))
      }
      url = u.toString()
    } catch {
      /* 保留原 URL */
    }
    const headers: Record<string, string> = { Accept: 'text/event-stream', 'Cache-Control': 'no-cache' }
    for (const h of request.headers ?? []) {
      if (h.enabled && h.key?.trim()) headers[interpolate(h.key.trim(), scope)] = interpolate(h.value ?? '', scope)
    }
    const auth = request.auth && request.auth.type !== 'inherit' ? request.auth : undefined
    Object.assign(headers, this.authHeader(auth, scope))
    let body: string | undefined
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.body?.type !== 'none') {
      if (request.body?.type === 'json' || request.body?.type === 'raw') body = interpolate(request.body.raw ?? '', scope)
    }
    const ctrl = new AbortController()
    this.sseControllers.set(req.streamId, ctrl)
    void (async () => {
      try {
        const res = await fetch(url, { method: request.method || 'GET', headers, body, signal: ctrl.signal })
        if (!res.ok || !res.body) {
          emit({ id: req.streamId, type: 'error', code: res.status, error: `HTTP ${res.status} ${res.statusText}` })
          return
        }
        emit({ id: req.streamId, type: 'open', code: res.status, data: res.statusText })
        const reader = res.body.getReader()
        const decoder = new TextDecoder('utf-8')
        let buffer = ''
        let dataLines: string[] = []
        let eventName = ''
        const flush = (): void => {
          if (dataLines.length > 0 || eventName) {
            const payload = dataLines.join('\n')
            emit({ id: req.streamId, type: 'message', data: eventName ? `[${eventName}] ${payload}` : payload })
          }
          dataLines = []
          eventName = ''
        }
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            if (line === '') {
              flush()
              continue
            }
            if (line.startsWith(':')) continue
            if (line.startsWith('event:')) eventName = line.slice(6).trim()
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
            else if (line.startsWith('id:') || line.startsWith('retry:')) continue
            else if (line.trim()) dataLines.push(line)
          }
        }
        flush()
        emit({ id: req.streamId, type: 'close', code: res.status })
      } catch (e) {
        const err = e as Error
        if (err.name === 'AbortError') emit({ id: req.streamId, type: 'close', data: '已停止' })
        else emit({ id: req.streamId, type: 'error', error: err.message || String(err) })
      } finally {
        if (this.sseControllers.get(req.streamId) === ctrl) this.sseControllers.delete(req.streamId)
      }
    })()
  }

  cancelSse(streamId: string): void {
    const ctrl = this.sseControllers.get(streamId)
    if (ctrl) {
      ctrl.abort()
    }
  }

  /** 建立 WebSocket 连接 */
  wsConnect(req: ApiWsRequest, emit: (ev: ApiStreamEvent) => void): void {
    if (this.sockets.has(req.wsId)) throw new Error("WebSocket 标识已在使用")
    const scope: Record<string, string> = {}
    Object.assign(scope, this.scopeFor(req.environmentId))
    let url = interpolate(req.url.trim(), scope)
    if (!url) {
      emit({ id: req.wsId, type: 'error', error: 'WebSocket URL 为空' })
      return
    }
    if (/^http:\/\//i.test(url)) url = 'ws://' + url.slice(7)
    else if (/^https:\/\//i.test(url)) url = 'wss://' + url.slice(8)
    else if (!/^wss?:\/\//i.test(url)) url = 'ws://' + url
    const headerObj: Record<string, string> = {}
    for (const h of req.headers ?? []) {
      if (h.key?.trim()) headerObj[h.key.trim()] = interpolate(h.value ?? '', scope)
    }
    const WS = (globalThis as unknown as { WebSocket?: typeof WebSocket }).WebSocket
    if (!WS) {
      emit({ id: req.wsId, type: 'error', error: '当前运行环境不支持 WebSocket' })
      return
    }
    let ws: WebSocket
    const protocols = req.protocols && req.protocols.length ? req.protocols : undefined
    try {
      if (Object.keys(headerObj).length > 0) {
        try {
          ws = new (WS as unknown as new (u: string, p: string[] | undefined, opts: { headers: Record<string, string> }) => WebSocket)(url, protocols, { headers: headerObj })
        } catch {
          ws = new WS(url, protocols)
        }
      } else {
        ws = new WS(url, protocols)
      }
    } catch (e) {
      emit({ id: req.wsId, type: 'error', error: (e as Error).message || String(e) })
      return
    }
    this.sockets.set(req.wsId, ws)
    ws.addEventListener('open', () => emit({ id: req.wsId, type: 'open' }))
    ws.addEventListener('message', (ev: MessageEvent) => {
      let data: string
      const d = ev.data as unknown
      if (typeof d === 'string') data = d
      else if (d instanceof ArrayBuffer) data = Buffer.from(d).toString('utf8')
      else if (d && typeof (d as { toString?: () => string }).toString === 'function') data = String((d as { toString: () => string }).toString())
      else data = String(d)
      emit({ id: req.wsId, type: 'message', data })
    })
    ws.addEventListener('close', (ev: { code: number; reason: string }) => {
      this.sockets.delete(req.wsId)
      emit({ id: req.wsId, type: 'close', code: ev.code, data: ev.reason })
    })
    ws.addEventListener('error', () => {
      emit({ id: req.wsId, type: 'error', error: 'WebSocket 连接出错' })
    })
  }

  wsSend(wsId: string, data: string): boolean {
    const ws = this.sockets.get(wsId)
    if (!ws) return false
    ws.send(data)
    return true
  }

  wsClose(wsId: string): void {
    const ws = this.sockets.get(wsId)
    if (!ws) return
    try {
      ws.close()
    } catch {
      /* ignore */
    }
  }

  closeAll(): void {
    for (const id of [...this.sseControllers.keys()]) this.cancelSse(id)
    for (const id of [...this.sockets.keys()]) this.wsClose(id)
  }
}


export class WindowStreams {
  private services = new Map<Electron.WebContents, ApiStreamService>()
  constructor(private store: ApiStore, private http: HttpClientService) {}

  forWindow(sender: Electron.WebContents): ApiStreamService {
    const existing = this.services.get(sender)
    if (existing) return existing
    const streams = new ApiStreamService(this.store, this.http)
    this.services.set(sender, streams)
    const dispose = (): void => {
      this.services.delete(sender)
      sender.removeListener('destroyed', dispose)
      sender.removeListener('did-start-navigation', navigation)
      streams.closeAll()
    }
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean): void => {
      if (mainFrame && !inPlace) dispose()
    }
    sender.once('destroyed', dispose)
    sender.on('did-start-navigation', navigation)
    return streams
  }

  eventsFor(sender: Electron.WebContents): (ev: ApiStreamEvent) => void {
    const owner = this.forWindow(sender)
    return ev => {
      if (this.services.get(sender) === owner && !sender.isDestroyed()) sender.send('api:streamEvent', ev)
    }
  }

  closeAll(): void {
    for (const streams of this.services.values()) streams.closeAll()
    this.services.clear()
  }
}
