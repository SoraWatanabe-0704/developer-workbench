import { Cookie, CookieJar } from 'tough-cookie'

export class SessionCookies {
  private jar = new CookieJar(undefined, { allowSecureOnLocal: false })

  list() {
    return this.jar.serializeSync().cookies.flatMap(entry => {
      const cookie = Cookie.fromJSON(entry)
      if (!cookie || (cookie.expiryTime() ?? Infinity) <= Date.now()) return []
      return [{ domain: cookie.domain || '', name: cookie.key, value: cookie.value, path: cookie.path,
        secure: cookie.secure, httpOnly: cookie.httpOnly, expires: cookie.isPersistent() ? cookie.expiryTime() : null }]
    }).sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name))
  }

  clear(): void {
    this.jar.removeAllCookiesSync()
  }

  // Handle each hop separately. A cookie valid on one path may be invalid on the next.
  async send(url: string, init: RequestInit, send: (url: string, init: RequestInit) => Promise<Response>): Promise<Response> {
    let current = new URL(url)
    const headers = new Headers(init.headers)
    let method = init.method || 'GET'
    let body = init.body
    for (let i = 0; i <= 20; i++) {
      const outgoing = new Headers(headers)
      if (!outgoing.has('cookie')) {
        const value = this.jar.getCookieStringSync(current.href)
        if (value) outgoing.set('cookie', value)
      }
      const res = await send(current.href, { ...init, method, body, headers: outgoing, redirect: 'manual', credentials: 'omit' })
      for (const raw of res.headers.getSetCookie()) {
        const cookie = Cookie.parse(raw)
        if (!cookie) continue
        // Freeze Max-Age at receipt. Reads must not extend the lifetime of a session.
        if (typeof cookie.maxAge === 'number') {
          cookie.expires = new Date(Math.min(8640000000000000, cookie.maxAge <= 0 ? 0 : Date.now() + cookie.maxAge * 1000))
          cookie.maxAge = null
        }
        this.jar.setCookieSync(cookie, current.href, { ignoreError: true })
      }
      const location = res.headers.get('location')
      if (init.redirect !== 'follow' || !location || ![301, 302, 303, 307, 308].includes(res.status)) return res
      await res.body?.cancel()
      const next = new URL(location, current)
      if (!['http:', 'https:'].includes(next.protocol)) throw new Error('不支持的重定向协议')
      if (next.origin !== current.origin) {
        headers.delete('authorization')
        headers.delete('proxy-authorization')
        headers.delete('cookie')
      }
      if ((res.status === 303 && method !== 'HEAD') || ([301, 302].includes(res.status) && method === 'POST')) {
        method = 'GET'
        body = undefined
        headers.delete('content-type')
        headers.delete('content-length')
      }
      current = next
    }
    throw new Error('重定向次数过多')
  }
}
