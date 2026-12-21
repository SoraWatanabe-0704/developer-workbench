import vm from 'vm'
import type { ApiTestResult } from '../../../shared/types'

/**
 * API 测试 / 前置脚本沙箱
 * - 使用 node:vm 独立上下文执行，不暴露 require / process / fs / 网络等宿主能力
 * - 仅提供受控的 pm API（pm.test / pm.expect / pm.response / pm.request / pm.environment / pm.variables / pm.sendRequest）
 * - 无同步超时保护之外的系统权限；pm.sendRequest 只能经由宿主代理发出 HTTP 请求
 */

export interface SandboxSendRequestArgs {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string | null
}

export interface SandboxHostHooks {
  /** 宿主代理发送请求（受超时与大小限制） */
  sendRequest: (args: SandboxSendRequestArgs) => Promise<{ code: number; status: string; headers: Record<string, string>; bodyText: string }>
}

export interface SandboxVariableChange {
  scope: 'environment' | 'local' | 'globals'
  key: string
  value: string | null
}

export interface SandboxRunInput {
  code: string
  eventName: 'prerequest' | 'test'
  requestName?: string
  /** 当前请求（可被 pre-request 脚本修改） */
  request: {
    method: string
    url: string
    headers: { key: string; value: string }[]
    body: string | null
  }
  /** 响应（仅 test 事件可用） */
  response?: {
    code: number
    status: string
    headers: { key: string; value: string }[]
    bodyText: string
    responseTime: number
    responseSize: number
  }
  environmentVars: Record<string, string>
  globalsVars?: Record<string, string>
  localVars?: Record<string, string>
  hooks: SandboxHostHooks
}

export interface SandboxRunOutput {
  ok: boolean
  error?: string
  tests: ApiTestResult[]
  consoleLogs: string[]
  variableChanges: SandboxVariableChange[]
  /** 经 pre-request 修改后的请求 */
  request: SandboxRunInput['request']
}

function fmt(v: unknown): string {
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    return a.every((x, i) => deepEqual(x, b[i]))
  }
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** 轻量 chai 风格断言（供沙箱内 pm.expect 使用） */
export function createExpect(): (actual: unknown) => Record<string, unknown> {
  return function expect(actual: unknown): Record<string, unknown> {
    const state = { negate: false, deep: false }
    const check = (pass: boolean, msg: string): void => {
      if (state.negate ? pass : !pass) throw new Error((state.negate ? 'not ' : '') + msg)
    }
    const api: Record<string, unknown> = {
      get to(): unknown {
        return api
      },
      get be(): unknown {
        return api
      },
      get been(): unknown {
        return api
      },
      get is(): unknown {
        return api
      },
      get that(): unknown {
        return api
      },
      get which(): unknown {
        return api
      },
      get and(): unknown {
        return api
      },
      get has(): unknown {
        return api
      },
      get have(): unknown {
        return api
      },
      get with(): unknown {
        return api
      },
      get at(): unknown {
        return api
      },
      get of(): unknown {
        return api
      },
      get same(): unknown {
        return api
      },
      get but(): unknown {
        return api
      },
      get does(): unknown {
        return api
      },
      get not(): unknown {
        state.negate = !state.negate
        return api
      },
      get deep(): unknown {
        state.deep = true
        return api
      },
      get ok(): unknown {
        check(!!actual, `expected ${fmt(actual)} to be truthy`)
        return api
      },
      get true(): unknown {
        check(actual === true, `expected ${fmt(actual)} to be true`)
        return api
      },
      get false(): unknown {
        check(actual === false, `expected ${fmt(actual)} to be false`)
        return api
      },
      get null(): unknown {
        check(actual === null, `expected ${fmt(actual)} to be null`)
        return api
      },
      get undefined(): unknown {
        check(actual === undefined, `expected ${fmt(actual)} to be undefined`)
        return api
      },
      get NaN(): unknown {
        check(typeof actual === 'number' && Number.isNaN(actual), `expected ${fmt(actual)} to be NaN`)
        return api
      },
      get exist(): unknown {
        check(actual !== null && actual !== undefined, `expected ${fmt(actual)} to exist`)
        return api
      },
      get empty(): unknown {
        let isEmpty = false
        if (typeof actual === 'string' || Array.isArray(actual)) isEmpty = actual.length === 0
        else if (actual && typeof actual === 'object') isEmpty = Object.keys(actual as object).length === 0
        check(isEmpty, `expected ${fmt(actual)} to be empty`)
        return api
      },
      equal(expected: unknown) {
        const pass = state.deep ? deepEqual(actual, expected) : actual === expected
        check(pass, `expected ${fmt(actual)} to equal ${fmt(expected)}`)
        return api
      },
      equals(expected: unknown) {
        return (api.equal as (e: unknown) => unknown)(expected)
      },
      eq(expected: unknown) {
        return (api.equal as (e: unknown) => unknown)(expected)
      },
      eql(expected: unknown) {
        check(deepEqual(actual, expected), `expected ${fmt(actual)} to deeply equal ${fmt(expected)}`)
        return api
      },
      above(n: number) {
        check(typeof actual === 'number' && actual > n, `expected ${fmt(actual)} to be above ${n}`)
        return api
      },
      below(n: number) {
        check(typeof actual === 'number' && actual < n, `expected ${fmt(actual)} to be below ${n}`)
        return api
      },
      least(n: number) {
        check(typeof actual === 'number' && actual >= n, `expected ${fmt(actual)} to be at least ${n}`)
        return api
      },
      most(n: number) {
        check(typeof actual === 'number' && actual <= n, `expected ${fmt(actual)} to be at most ${n}`)
        return api
      },
      within(a: number, b: number) {
        check(typeof actual === 'number' && actual >= a && actual <= b, `expected ${fmt(actual)} to be within ${a}..${b}`)
        return api
      },
      closeTo(expected: number, delta: number) {
        check(typeof actual === 'number' && Math.abs(actual - expected) <= delta, `expected ${fmt(actual)} to be close to ${expected}`)
        return api
      },
      include(v: unknown) {
        let pass = false
        if (typeof actual === 'string') pass = actual.includes(String(v))
        else if (Array.isArray(actual)) pass = state.deep ? actual.some((x) => deepEqual(x, v)) : actual.includes(v)
        else if (actual && typeof actual === 'object' && v && typeof v === 'object') {
          pass = Object.entries(v as Record<string, unknown>).every(([k, val]) => deepEqual((actual as Record<string, unknown>)[k], val))
        } else if (actual && typeof actual === 'object') pass = Object.prototype.hasOwnProperty.call(actual, String(v))
        check(pass, `expected ${fmt(actual)} to include ${fmt(v)}`)
        return api
      },
      contain(v: unknown) {
        return (api.include as (x: unknown) => unknown)(v)
      },
      members(arr: unknown[]) {
        const pass = Array.isArray(actual) && arr.length === actual.length && arr.every((x) => (actual as unknown[]).includes(x))
        check(pass, `expected ${fmt(actual)} to have members ${fmt(arr)}`)
        return api
      },
      property(name: string, ...rest: unknown[]) {
        let cur: unknown = actual
        let ok = true
        for (const part of name.split('.')) {
          if (cur && typeof cur === 'object' && part in (cur as object)) cur = (cur as Record<string, unknown>)[part]
          else {
            ok = false
            break
          }
        }
        check(ok, `expected ${fmt(actual)} to have property ${name}`)
        if (ok && rest.length > 0) {
          const val = cur
          const expected = rest[0]
          const pass = state.deep ? deepEqual(val, expected) : val === expected
          if (state.negate ? pass : !pass) throw new Error(`expected property ${name} to equal ${fmt(expected)} (got ${fmt(val)})`)
        }
        return api
      },
      match(re: RegExp) {
        check(typeof actual === 'string' && re.test(actual), `expected ${fmt(actual)} to match ${String(re)}`)
        return api
      },
      string(s: string) {
        check(typeof actual === 'string' && actual.includes(s), `expected ${fmt(actual)} to include string ${s}`)
        return api
      },
      lengthOf(n: number) {
        const len = actual && typeof actual === 'object' && 'length' in (actual as object) ? (actual as { length: number }).length : Object.keys(actual ?? {}).length
        check(len === n, `expected length ${len} to equal ${n}`)
        return api
      },
      length(n: number) {
        return (api.lengthOf as (x: number) => unknown)(n)
      },
      oneOf(arr: unknown[]) {
        check(arr.some((x) => (state.deep ? deepEqual(x, actual) : x === actual)), `expected ${fmt(actual)} to be one of ${fmt(arr)}`)
        return api
      },
      a(type: string) {
        const t = Object.prototype.toString.call(actual).slice(8, -1).toLowerCase()
        const at = typeof actual
        const pass = type.toLowerCase() === at || type.toLowerCase() === t || (type === 'array' && Array.isArray(actual)) || (type === 'null' && actual === null)
        check(pass, `expected ${fmt(actual)} to be a ${type}`)
        return api
      },
      an(type: string) {
        return (api.a as (x: string) => unknown)(type)
      },
      keys(...keys: string[]) {
        const actualKeys = actual && typeof actual === 'object' ? Object.keys(actual as object) : []
        const flat = keys.length === 1 && Array.isArray(keys[0]) ? (keys[0] as unknown as string[]) : keys
        const pass = flat.length === actualKeys.length && flat.every((k) => actualKeys.includes(k))
        check(pass, `expected keys ${fmt(actualKeys)} to equal ${fmt(flat)}`)
        return api
      },
      throw() {
        let threw = false
        if (typeof actual === 'function') {
          try {
            ;(actual as () => void)()
          } catch {
            threw = true
          }
        }
        check(threw, `expected function to throw`)
        return api
      }
    }
    return api
  }
}

/** 执行一段脚本（异步），返回测试结果、日志、变量变更、修改后的请求 */
export async function runScript(input: SandboxRunInput): Promise<SandboxRunOutput> {
  const tests: ApiTestResult[] = []
  const consoleLogs: string[] = []
  const variableChanges: SandboxVariableChange[] = []
  const envVars: Record<string, string> = { ...input.environmentVars }
  const globalsVars: Record<string, string> = { ...(input.globalsVars ?? {}) }
  const localVars: Record<string, string> = { ...(input.localVars ?? {}) }
  const request = {
    method: input.request.method,
    url: input.request.url,
    headers: input.request.headers.map((h) => ({ ...h })),
    body: input.request.body
  }

  const recordChange = (scope: SandboxVariableChange['scope'], key: string, value: string | null): void => {
    variableChanges.push({ scope, key, value })
  }

  const makeScope = (scope: 'environment' | 'globals' | 'local'): Record<string, unknown> => {
    const store = scope === 'environment' ? envVars : scope === 'globals' ? globalsVars : localVars
    return {
      get(key: string): string | undefined {
        return store[String(key)]
      },
      set(key: string, value: unknown): void {
        const v = value === null || value === undefined ? '' : String(value)
        store[String(key)] = v
        recordChange(scope, String(key), v)
      },
      unset(key: string): void {
        delete store[String(key)]
        recordChange(scope, String(key), null)
      },
      has(key: string): boolean {
        return Object.prototype.hasOwnProperty.call(store, String(key))
      },
      toObject(): Record<string, string> {
        return { ...store }
      }
    }
  }

  const headerApi = (list: { key: string; value: string }[]): Record<string, unknown> => ({
    get(name: string): string | undefined {
      return list.find((h) => h.key.toLowerCase() === String(name).toLowerCase())?.value
    },
    has(name: string): boolean {
      return list.some((h) => h.key.toLowerCase() === String(name).toLowerCase())
    },
    add(h: { key: string; value: string }): void {
      list.push({ key: String(h.key), value: String(h.value) })
    },
    upsert(h: { key: string; value: string }): void {
      const i = list.findIndex((x) => x.key.toLowerCase() === String(h.key).toLowerCase())
      if (i >= 0) list[i].value = String(h.value)
      else list.push({ key: String(h.key), value: String(h.value) })
    },
    remove(name: string): void {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].key.toLowerCase() === String(name).toLowerCase()) list.splice(i, 1)
    },
    toObject(): Record<string, string> {
      const out: Record<string, string> = {}
      for (const h of list) out[h.key] = h.value
      return out
    },
    each(cb: (h: { key: string; value: string }) => void): void {
      list.forEach((h) => cb({ key: h.key, value: h.value }))
    }
  })

  const pmRequest = {
    method: request.method,
    url: {
      raw: request.url,
      toString(): string {
        return request.url
      }
    },
    headers: headerApi(request.headers),
    body: {
      mode: 'raw',
      raw: request.body ?? ''
    }
  }

  const responseHeaders = input.response?.headers ?? []
  let responseJsonCache: { ok: boolean; value: unknown } | null = null
  const pmResponse = input.response
    ? {
        code: input.response.code,
        status: input.response.status,
        responseTime: input.response.responseTime,
        responseSize: input.response.responseSize,
        headers: headerApi(responseHeaders),
        text(): string {
          return input.response?.bodyText ?? ''
        },
        json(): unknown {
          if (!responseJsonCache) {
            try {
              responseJsonCache = { ok: true, value: JSON.parse(input.response?.bodyText ?? '') }
            } catch (e) {
              responseJsonCache = { ok: false, value: e }
            }
          }
          if (!responseJsonCache.ok) throw new Error('Response body is not valid JSON')
          return responseJsonCache.value
        },
        to: {
          have: {
            status(code: number): void {
              if (!input.response || input.response.code !== code) throw new Error(`expected response to have status ${code} but got ${input.response?.code}`)
            },
            header(name: string): void {
              if (!responseHeaders.some((h) => h.key.toLowerCase() === String(name).toLowerCase())) throw new Error(`expected response to have header ${name}`)
            },
            jsonBody(): void {
              try {
                JSON.parse(input.response?.bodyText ?? '')
              } catch {
                throw new Error('expected response body to be valid JSON')
              }
            }
          }
        }
      }
    : undefined

  const makeSendRequest = (sendRequest: SandboxHostHooks['sendRequest']): ((req: unknown, cb?: (err: Error | null, res?: unknown) => void) => Promise<unknown>) => {
    const toResponseObject = (r: { code: number; status: string; headers: Record<string, string>; bodyText: string }): Record<string, unknown> => ({
      code: r.code,
      status: r.status,
      headers: {
        get: (n: string): string | undefined => {
          const k = Object.keys(r.headers).find((x) => x.toLowerCase() === String(n).toLowerCase())
          return k ? r.headers[k] : undefined
        },
        toObject: (): Record<string, string> => ({ ...r.headers })
      },
      text: (): string => r.bodyText,
      json: (): unknown => JSON.parse(r.bodyText)
    })
    return (req: unknown, cb?: (err: Error | null, res?: unknown) => void): Promise<unknown> => {
      let parsed: SandboxSendRequestArgs
      if (typeof req === 'string') parsed = { method: 'GET', url: req }
      else {
        const r = req as { url?: string; method?: string; header?: Record<string, string>; body?: { mode?: string; raw?: string } | string }
        let body: string | null = null
        if (typeof r.body === 'string') body = r.body
        else if (r.body && typeof r.body === 'object' && r.body.mode === 'raw') body = r.body.raw ?? null
        parsed = { method: (r.method || 'GET').toUpperCase(), url: String(r.url || ''), headers: r.header, body }
      }
      return sendRequest(parsed).then(
        (res) => {
          const obj = toResponseObject(res)
          cb?.(null, obj)
          return obj
        },
        (err: Error) => {
          cb?.(err)
          throw err
        }
      )
    }
  }

  const pm: Record<string, unknown> = {
    test(name: string, fn: () => void): void {
      const start = performance.now()
      try {
        fn()
        tests.push({ name: String(name), passed: true, durationMs: Math.round(performance.now() - start) })
      } catch (e) {
        tests.push({ name: String(name), passed: false, error: (e as Error).message || String(e), durationMs: Math.round(performance.now() - start) })
      }
    },
    expect: createExpect(),
    environment: makeScope('environment'),
    globals: makeScope('globals'),
    variables: makeScope('local'),
    collectionVariables: makeScope('local'),
    request: pmRequest,
    response: pmResponse,
    info: { eventName: input.eventName, requestName: input.requestName || '', iteration: 0 },
    sendRequest: makeSendRequest(input.hooks.sendRequest)
  }

  const sandbox: Record<string, unknown> = {
    pm,
    console: {
      log: (...args: unknown[]) => consoleLogs.push(args.map(fmt).join(' ')),
      info: (...args: unknown[]) => consoleLogs.push(args.map(fmt).join(' ')),
      warn: (...args: unknown[]) => consoleLogs.push('[warn] ' + args.map(fmt).join(' ')),
      error: (...args: unknown[]) => consoleLogs.push('[error] ' + args.map(fmt).join(' '))
    }
  }

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: true, wasm: false }
  })

  try {
    const wrapped = `(async () => {\n${input.code}\n})()`
    const script = new vm.Script(wrapped, { filename: `workbench-${input.eventName}-script.js` })
    const promise = script.runInContext(context, { timeout: 2000 }) as Promise<unknown>
    await Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('脚本执行超时（10s）')), 10000))
    ])
    // 回写经脚本修改的请求
    const rawUrl = pmRequest.url && typeof pmRequest.url === 'object' ? String((pmRequest.url as { raw?: string }).raw ?? request.url) : request.url
    request.method = String(pmRequest.method || request.method)
    request.url = rawUrl
    request.headers = (pmRequest.headers as { toObject(): Record<string, string> }).toObject
      ? Object.entries((pmRequest.headers as { toObject(): Record<string, string> }).toObject()).map(([key, value]) => ({ key, value }))
      : request.headers
    if (pmRequest.body && typeof pmRequest.body === 'object' && 'raw' in (pmRequest.body as object)) {
      request.body = (pmRequest.body as { raw: string }).raw ?? request.body
    }
    return { ok: true, tests, consoleLogs, variableChanges, request }
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e), tests, consoleLogs, variableChanges, request }
  }
}