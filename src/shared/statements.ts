import type { DbDialect } from './types'
/** 拆分多语句 SQL（正确处理字符串、注释、反引号、以及 PG 的 $tag$ 引用；Oracle PL/SQL 块） */
export function splitSqlStatements(sql: string, dialect: DbDialect = 'mysql'): string[] {
  const trimmed = sql.trim()
  if (!trimmed) return []

  // Oracle PL/SQL 匿名块 / 存储过程：按行拆，遇到独占一行的 END; 结束
  if (dialect === 'oracle' && /^\s*(declare|begin)\b/i.test(stripLeadingComments(trimmed))) {
    const out: string[] = []
    let buf: string[] = []
    for (const line of trimmed.split(/\r?\n/)) {
      buf.push(line)
      if (/^\s*END\s*;\s*$/i.test(line)) {
        const stmt = buf.join('\n').trim()
        if (stmt) out.push(stmt)
        buf = []
      }
    }
    if (buf.join('\n').trim()) out.push(buf.join('\n').trim())
    return out
  }

  const statements: string[] = []
  let buf = ''
  let state: 'normal' | 'single' | 'double' | 'backtick' | 'bracket' | 'lineComment' | 'blockComment' | 'dollar' = 'normal'
  let dollarTag = ''
  let i = 0
  const n = sql.length

  const pushBuf = (): void => {
    const t = buf.trim()
    if (t && stripLeadingComments(t).trim().length > 0) statements.push(t)
    buf = ''
  }

  while (i < n) {
    const ch = sql[i]
    const next = sql[i + 1]

    if (state === 'bracket') {
      buf += ch
      if (ch === ']' && next === ']') {
        buf += next
        i += 2
        continue
      }
      if (ch === ']') state = 'normal'
      i++
      continue
    }
    if (state === 'normal') {
      if (ch === '[' && (dialect === 'sqlserver' || dialect === 'sqlite')) {
        state = 'bracket'
        buf += ch
        i++
        continue
      }
      if (ch === "'") {
        state = 'single'
        buf += ch
        i++
        continue
      }
      if (ch === '"') {
        state = 'double'
        buf += ch
        i++
        continue
      }
      if (ch === '`') {
        state = 'backtick'
        buf += ch
        i++
        continue
      }
      if (ch === '-' && next === '-') {
        state = 'lineComment'
        buf += ch
        i++
        continue
      }
      if (ch === '#' && (dialect === 'mysql' || dialect === 'sqlite')) {
        state = 'lineComment'
        buf += ch
        i++
        continue
      }
      if (ch === '/' && next === '*') {
        state = 'blockComment'
        buf += ch
        i++
        continue
      }
      if (ch === '$' && (dialect === 'postgres' || dialect === 'sqlite')) {
        const rest = sql.slice(i)
        const m = rest.match(/^\$[A-Za-z_0-9]*\$/)
        if (m) {
          state = 'dollar'
          dollarTag = m[0]
          buf += dollarTag
          i += dollarTag.length
          continue
        }
      }
      if (ch === ';') {
        pushBuf()
        i++
        continue
      }
      buf += ch
      i++
      continue
    }

    if (state === 'single') {
      buf += ch
      if (ch === '\\' && next !== undefined && dialect === 'mysql') {
        buf += next
        i += 2
        continue
      }
      if (ch === "'") {
        if (next === "'") {
          buf += next
          i += 2
          continue
        }
        state = 'normal'
      }
      i++
      continue
    }

    if (state === 'double') {
      buf += ch
      if (ch === '"') {
        if (next === '"') {
          buf += next
          i += 2
          continue
        }
        state = 'normal'
      }
      i++
      continue
    }

    if (state === 'backtick') {
      buf += ch
      if (ch === '`') {
        if (next === '`') {
          buf += next
          i += 2
          continue
        }
        state = 'normal'
      }
      i++
      continue
    }

    if (state === 'lineComment') {
      buf += ch
      if (ch === '\n') state = 'normal'
      i++
      continue
    }

    if (state === 'blockComment') {
      buf += ch
      if (ch === '*' && next === '/') {
        buf += next
        i += 2
        state = 'normal'
        continue
      }
      i++
      continue
    }

    if (state === 'dollar') {
      if (sql.startsWith(dollarTag, i)) {
        buf += dollarTag
        i += dollarTag.length
        state = 'normal'
        continue
      }
      buf += ch
      i++
      continue
    }
  }
  pushBuf()
  return statements
}

export function stripLeadingComments(sql: string): string {
  let s = sql
  for (let guard = 0; guard < 50; guard++) {
    s = s.replace(/^\s+/, '')
    if (s.startsWith('--')) {
      const idx = s.indexOf('\n')
      s = idx === -1 ? '' : s.slice(idx + 1)
      continue
    }
    if (s.startsWith('#')) {
      const idx = s.indexOf('\n')
      s = idx === -1 ? '' : s.slice(idx + 1)
      continue
    }
    if (s.startsWith('/*')) {
      const idx = s.indexOf('*/')
      s = idx === -1 ? '' : s.slice(idx + 2)
      continue
    }
    break
  }
  return s
}
