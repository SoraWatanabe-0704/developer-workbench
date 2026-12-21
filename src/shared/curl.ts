import type { ApiAuth, ApiBody, ApiFormField, ApiRequestConfig, ApiScripts, HttpMethod, KeyValueItem } from './types'

let kvSeq = 0
function kv(key = '', value = '', enabled = true): KeyValueItem {
  kvSeq++
  return { id: `curl_${Date.now()}_${kvSeq}`, key, value, enabled }
}

function tokenize(input: string): string[] {
  const tokens: string[] = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  let hasToken = false
  const s = input.replace(/\\\r?\n/g, ' ')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inSingle) {
      if (ch === "'") inSingle = false
      else cur += ch
      continue
    }
    if (inDouble) {
      if (ch === '"') inDouble = false
      else if (ch === '\\' && i + 1 < s.length) {
        const next = s[++i]
        if (next === 'n') cur += '\n'
        else if (next === 't') cur += '\t'
        else cur += next
      } else cur += ch
      continue
    }
    if (ch === "'") {
      inSingle = true
      hasToken = true
    } else if (ch === '"') {
      inDouble = true
      hasToken = true
    } else if (/\s/.test(ch)) {
      if (hasToken || cur.length) {
        tokens.push(cur)
        cur = ''
        hasToken = false
      }
    } else if (ch === '\\' && i + 1 < s.length) {
      cur += s[++i]
      hasToken = true
    } else {
      cur += ch
      hasToken = true
    }
  }
  if (hasToken || cur.length) tokens.push(cur)
  return tokens
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v.replace(/\+/g, ' '))
  } catch {
    return v
  }
}

export interface CurlParseResult {
  ok: boolean
  error?: string
  warnings: string[]
  /** 解析结果（可直接合并进 ApiRequestConfig） */
  request?: Pick<ApiRequestConfig, 'method' | 'url' | 'params' | 'headers' | 'auth' | 'body' | 'scripts' | 'timeoutMs'>
}

/** 解析 curl 命令为 API 请求配置（支持常见参数：-X -H -d -F -u -b -A -e --url --data-raw/--data-urlencode --max-time -G -I） */
export function parseCurlCommand(input: string): CurlParseResult {
  const warnings: string[] = []
  const text = input.trim()
  if (!text) return { ok: false, error: '请输入 curl 命令', warnings }
  const tokens = tokenize(text)
  if (tokens.length === 0 || !/^(curl|curl\.exe)$/i.test(tokens[0])) {
    return { ok: false, error: '命令需要以 curl 开头', warnings }
  }
  let method: HttpMethod | null = null
  let url = ''
  const headers: KeyValueItem[] = []
  const dataParts: string[] = []
  const urlEncoded: KeyValueItem[] = []
  const formFields: ApiFormField[] = []
  let auth: ApiAuth = { type: 'inherit' }
  let timeoutMs: number | undefined
  let forceGet = false
  let headOnly = false
  let formMode = false
  let explicitContentType = ''

  const needValue = (i: number, flag: string): string | null => {
    if (i + 1 >= tokens.length) {
      warnings.push(`参数 ${flag} 缺少值`)
      return null
    }
    return tokens[i + 1]
  }

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok === '-X' || tok === '--request') {
      const v = needValue(i, tok)
      if (v) {
        method = v.toUpperCase() as HttpMethod
        i++
      }
    } else if (tok === '-H' || tok === '--header') {
      const v = needValue(i, tok)
      if (v) {
        i++
        const idx = v.indexOf(':')
        if (idx > 0) {
          const k = v.slice(0, idx).trim()
          const val = v.slice(idx + 1).trim()
          if (k.toLowerCase() === 'content-type') explicitContentType = val
          headers.push(kv(k, val))
        } else warnings.push(`无法解析 Header：${v}`)
      }
    } else if (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary' || tok === '--data-ascii') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        if (v.startsWith('@') && tok !== '--data-raw') {
          warnings.push(`数据文件引用 ${v} 暂未自动读取，请手动填写 Body`)
        } else dataParts.push(v)
      }
    } else if (tok === '--data-urlencode') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        const idx = v.indexOf('=')
        if (idx > 0) urlEncoded.push(kv(v.slice(0, idx), v.slice(idx + 1)))
        else urlEncoded.push(kv(v, ''))
      }
    } else if (tok === '-F' || tok === '--form') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        formMode = true
        const idx = v.indexOf('=')
        if (idx > 0) {
          const key = v.slice(0, idx)
          const val = v.slice(idx + 1)
          if (val.startsWith('@')) formFields.push({ ...kv(key, ''), kind: 'file', filePath: val.slice(1) })
          else formFields.push({ ...kv(key, val), kind: 'text' })
        } else warnings.push(`无法解析表单字段：${v}`)
      }
    } else if (tok === '-u' || tok === '--user') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        const idx = v.indexOf(':')
        auth = idx >= 0 ? { type: 'basic', username: v.slice(0, idx), password: v.slice(idx + 1) } : { type: 'basic', username: v, password: '' }
      }
    } else if (tok === '--url') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        url = v
      }
    } else if (tok === '-A' || tok === '--user-agent') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        headers.push(kv('User-Agent', v))
      }
    } else if (tok === '-e' || tok === '--referer') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        headers.push(kv('Referer', v))
      }
    } else if (tok === '-b' || tok === '--cookie') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        headers.push(kv('Cookie', v))
      }
    } else if (tok === '--max-time' || tok === '-m') {
      const v = needValue(i, tok)
      if (v !== null) {
        i++
        const sec = Number(v)
        if (Number.isFinite(sec) && sec > 0) timeoutMs = Math.round(sec * 1000)
      }
    } else if (tok === '-G' || tok === '--get') {
      forceGet = true
    } else if (tok === '-I' || tok === '--head') {
      headOnly = true
    } else if (tok === '-o' || tok === '--output' || tok === '-w' || tok === '--write-out' || tok === '--connect-timeout' || tok === '--retry') {
      // 带值但对请求无影响的参数
      if (i + 1 < tokens.length) i++
    } else if (tok === '--compressed' || tok === '-k' || tok === '--insecure' || tok === '-s' || tok === '--silent' || tok === '-L' || tok === '--location' || tok === '-i' || tok === '--include' || tok === '-v' || tok === '--verbose') {
      if (tok === '-k' || tok === '--insecure') warnings.push('已忽略 -k / --insecure（请按需在连接或请求中处理 TLS 校验）')
    } else if (tok.startsWith('-')) {
      warnings.push(`未识别的参数已忽略：${tok}`)
    } else if (!url) {
      url = tok
    } else {
      warnings.push(`多余的位置参数已忽略：${tok}`)
    }
  }

  if (!url) return { ok: false, error: '未能解析出请求 URL', warnings }
  if (!/^https?:\/\//i.test(url) && !url.startsWith('{{') && !/^wss?:\/\//i.test(url)) url = 'http://' + url

  // 拆分 URL 中的 query
  const params: KeyValueItem[] = []
  let baseUrl = url
  const qIdx = url.indexOf('?')
  if (qIdx >= 0) {
    baseUrl = url.slice(0, qIdx)
    const query = url.slice(qIdx + 1)
    for (const part of query.split('&')) {
      if (!part) continue
      const eq = part.indexOf('=')
      const k = eq >= 0 ? safeDecode(part.slice(0, eq)) : safeDecode(part)
      const v = eq >= 0 ? safeDecode(part.slice(eq + 1)) : ''
      params.push(kv(k, v))
    }
  }

  // 构造 Body
  let body: ApiBody = { type: 'none', raw: '', formData: [kv()], urlencoded: [kv()] }
  const dataJoined = dataParts.join('&')
  const isJsonRaw = dataJoined.trim().startsWith('{') || dataJoined.trim().startsWith('[')
  if (formMode) {
    body = { type: 'form-data', raw: '', formData: formFields.length ? formFields : [kv()], urlencoded: [kv()] }
  } else if (urlEncoded.length > 0 && dataParts.length === 0) {
    body = { type: 'urlencoded', raw: '', urlencoded: [...urlEncoded, kv()], formData: [kv()] }
  } else if (dataParts.length > 0) {
    if (forceGet) {
      // -G 时把数据拼到 query
      for (const part of dataJoined.split('&')) {
        const eq = part.indexOf('=')
        if (eq >= 0) params.push(kv(safeDecode(part.slice(0, eq)), safeDecode(part.slice(eq + 1))))
      }
    } else if (isJsonRaw || /json/i.test(explicitContentType)) {
      body = { type: 'json', raw: dataJoined, formData: [kv()], urlencoded: [kv()] }
    } else if (/application\/x-www-form-urlencoded/i.test(explicitContentType)) {
      const items = dataJoined.split('&').map((part) => {
        const eq = part.indexOf('=')
        return eq >= 0 ? kv(safeDecode(part.slice(0, eq)), safeDecode(part.slice(eq + 1))) : kv(safeDecode(part), '')
      })
      body = { type: 'urlencoded', raw: '', urlencoded: [...items, kv()], formData: [kv()] }
    } else {
      body = { type: 'raw', raw: dataJoined, rawContentType: explicitContentType || 'text/plain', formData: [kv()], urlencoded: [kv()] }
    }
  }

  let finalMethod: HttpMethod
  if (method) finalMethod = method
  else if (headOnly) finalMethod = 'HEAD'
  else if (formMode || dataParts.length > 0) finalMethod = 'POST'
  else finalMethod = 'GET'

  const scripts: ApiScripts = { preRequest: '', test: '' }
  return {
    ok: true,
    warnings,
    request: {
      method: finalMethod,
      url: baseUrl,
      params: [...params, kv()],
      headers: [...headers, kv()],
      auth,
      body,
      scripts,
      ...(timeoutMs ? { timeoutMs } : {})
    }
  }
}
