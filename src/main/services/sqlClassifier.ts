import type {
  DbDialect,
  EnvironmentType,
  SqlConfirmationItem,
  SqlExecutionMode,
  SqlKind,
  SqlRiskLevel,
  SqlStatementAnalysis
} from '../../shared/types'

const SQL_KINDS: SqlKind[] = [
  'SELECT',
  'SHOW',
  'DESCRIBE',
  'EXPLAIN',
  'INSERT',
  'UPDATE',
  'DELETE',
  'REPLACE',
  'MERGE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'CREATE',
  'CALL',
  'USE',
  'TRANSACTION',
  'OTHER'
]

const SAFE_KINDS = new Set<SqlKind>(['SELECT', 'SHOW', 'DESCRIBE', 'EXPLAIN', 'USE', 'TRANSACTION'])
const DANGER_KINDS = new Set<SqlKind>(['DROP', 'TRUNCATE'])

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
  let state: 'normal' | 'single' | 'double' | 'backtick' | 'lineComment' | 'blockComment' | 'dollar' = 'normal'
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

    if (state === 'normal') {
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

function maskStringLiterals(sql: string): string {
  return sql
    .replace(/'(?:[^'\\]|\\.|'')*'/g, "''")
    .replace(/"(?:[^"\\]|\\.|"")*"/g, '""')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
}

function mapKeyword(word: string): SqlKind {
  const w = word.toUpperCase()
  if (SQL_KINDS.includes(w as SqlKind)) return w as SqlKind
  switch (w) {
    case 'WITH':
      return 'SELECT'
    case 'BEGIN':
    case 'START':
    case 'COMMIT':
    case 'ROLLBACK':
    case 'SAVEPOINT':
      return 'TRANSACTION'
    case 'DESC':
      return 'DESCRIBE'
    case 'EXEC':
    case 'EXECUTE':
      return 'CALL'
    case 'UPSERT':
      return 'INSERT'
    case 'GRANT':
    case 'REVOKE':
      return 'ALTER'
    case 'ANALYZE':
    case 'VACUUM':
    case 'OPTIMIZE':
    case 'COMMENT':
    case 'SET':
    case 'RESET':
    case 'LOCK':
    case 'UNLOCK':
    case 'RENAME':
    case 'FLUSH':
    case 'KILL':
      return 'OTHER'
    default:
      return 'OTHER'
  }
}

/** 判断 WITH ... CTE 主语句类型 */
function classifyWithStatement(cleaned: string): SqlKind {
  let depth = 0
  const tokens: string[] = []
  const re = /[()]|[A-Za-z_]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(cleaned))) {
    const tok = m[0]
    if (tok === '(') {
      depth++
      continue
    }
    if (tok === ')') {
      depth--
      continue
    }
    if (depth === 0) {
      const up = tok.toUpperCase()
      if (['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'REPLACE'].includes(up)) {
        return up as SqlKind
      }
      tokens.push(up)
    }
  }
  void tokens
  return 'SELECT'
}

export interface StatementClassification {
  kind: SqlKind
  targets: string[]
  crossDatabase: boolean
  specialDanger?: string
}

function stripIdent(s: string): string {
  return s.replace(/[`"\[\]\s]/g, '')
}

export function classifyStatement(statement: string, dialect: DbDialect, currentDatabase?: string): StatementClassification {
  const cleaned = stripLeadingComments(statement)
  const masked = maskStringLiterals(cleaned)
  const first = cleaned.match(/^\(*\s*([A-Za-z_]+)/)
  let kind: SqlKind = first ? mapKeyword(first[1]) : 'OTHER'
  if (first && first[1].toUpperCase() === 'WITH') {
    kind = classifyWithStatement(masked)
  }
  if (first && first[1].toUpperCase() === 'DESC') kind = 'DESCRIBE'

  // Oracle 匿名块 / 存储过程
  if (dialect === 'oracle' && /^\s*(declare|begin)\b/i.test(cleaned)) {
    kind = 'CALL'
  }

  // EXPLAIN ANALYZE 在 PostgreSQL / MySQL 8+ 会真实执行语句：按被分析语句的真实类型判定，
  // 避免 EXPLAIN ANALYZE DELETE/UPDATE 被误判为只读 EXPLAIN 而绕过确认
  const inheritedTargets: string[] = []
  let inheritedCross = false
  let inheritedDanger: string | undefined
  if (kind === 'EXPLAIN') {
    const em = cleaned.match(/^\s*explain\s*(\([^)]*\))?\s*([\s\S]+)$/i)
    if (em) {
      let opts = em[1] ?? ''
      let rest = em[2].trim()
      if (!opts) {
        const lead = rest.match(/^((?:(?:analy[sz]e|verbose|costs|buffers|timing|summary|settings|wal)\s+)+)([\s\S]+)$/i)
        if (lead) {
          opts = lead[1]
          rest = lead[2]
        }
      }
      if (/\banaly[sz]e\b/i.test(opts) && rest) {
        const inner = classifyStatement(rest, dialect, currentDatabase)
        kind = inner.kind
        inheritedTargets.push(...inner.targets)
        inheritedCross = inner.crossDatabase
        inheritedDanger = inner.specialDanger
      }
    }
  }

  const targets = new Set<string>(inheritedTargets)
  const targetRe =
    /\b(?:FROM|JOIN|INTO|UPDATE|TABLE|VIEW|DATABASE|SCHEMA|INDEX|PROCEDURE|FUNCTION|TRIGGER|SEQUENCE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?((?:[`"\[\]\w$]+)(?:\s*\.\s*[`"\[\]\w$]+){0,2})/gi
  let m: RegExpExecArray | null
  while ((m = targetRe.exec(masked))) {
    const raw = m[1].trim()
    const up = raw.toUpperCase()
    // 跳过 SQL 关键字误匹配（例如 FROM SELECT）
    if (['SELECT', 'VALUES', 'SET', 'WHERE', 'TABLE', 'LATERAL', 'UNNEST', 'DUAL'].includes(up)) continue
    targets.add(stripIdent(raw))
  }
  if (/^\s*create\s+(?:unique\s+)?index/i.test(cleaned)) {
    const on = masked.match(/\bON\s+((?:[`"\[\]\w$]+)(?:\s*\.\s*[`"\[\]\w$]+){0,2})/i)
    if (on) targets.add(stripIdent(on[1]))
  }
  if (kind === 'TRUNCATE') {
    const t = masked.match(/\bTRUNCATE\s+(?:TABLE\s+)?((?:[`"\[\]\w$]+)(?:\s*\.\s*[`"\[\]\w$]+){0,2})/i)
    if (t) targets.add(stripIdent(t[1]))
  }

  // 跨库判断
  let crossDatabase = inheritedCross
  if (currentDatabase) {
    const cur = currentDatabase.toLowerCase()
    for (const t of targets) {
      const parts = t.split('.').filter(Boolean)
      if (parts.length >= 2) {
        let dbPart: string | null = null
        if (dialect === 'mysql' || dialect === 'sqlite' || dialect === 'sqlserver') {
          dbPart = parts[0].toLowerCase()
        } else if (dialect === 'postgres') {
          // schema.table：非 public 视为跨 schema
          if (parts[0].toLowerCase() !== 'public' && parts[0].toLowerCase() !== cur) crossDatabase = true
        } else if (dialect === 'oracle') {
          dbPart = parts[0].toLowerCase()
        }
        if (dbPart && dbPart !== cur && dbPart !== 'main') crossDatabase = true
      }
    }
  }

  // 特殊危险语句
  let specialDanger: string | undefined = inheritedDanger
  if (/\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(masked)) specialDanger = specialDanger || '写文件操作（INTO OUTFILE/DUMPFILE）'
  if (/\bxp_cmdshell\b/i.test(cleaned)) specialDanger = specialDanger || '调用系统命令（xp_cmdshell）'
  if (/^\s*load\s+data\b/i.test(cleaned)) specialDanger = specialDanger || '批量导入数据（LOAD DATA）'
  if (/^\s*(shutdown|kill)\b/i.test(cleaned)) specialDanger = specialDanger || '实例/会话控制命令'
  if (dialect === 'mysql' && /\/\*!/.test(statement)) specialDanger = specialDanger || 'MySQL 版本注释中包含服务端可执行 SQL'
  if (kind === 'SELECT' && (dialect === 'postgres' || dialect === 'sqlserver') && /\bINTO\s+(?!@)/i.test(masked)) {
    specialDanger = specialDanger || 'SELECT ... INTO 会创建新表（写操作）'
  }
  if (dialect === 'postgres' && first && first[1].toUpperCase() === 'WITH' && /\b(?:insert\s+into|update\s+[`"\w.]+\s+set|delete\s+from|merge\s+into)\b/i.test(masked)) {
    specialDanger = specialDanger || 'WITH 子句包含数据修改语句（数据修改 CTE 会真实修改数据）'
  }

  return { kind, targets: [...targets], crossDatabase, specialDanger }
}

export interface AnalyzeOptions {
  mode: SqlExecutionMode
  environmentType?: EnvironmentType | null
  aiGenerated?: boolean
  currentDatabase?: string
}

export function analyzeSql(sql: string, dialect: DbDialect, opts: AnalyzeOptions): SqlStatementAnalysis[] {
  const statements = splitSqlStatements(sql, dialect)
  const isProduction = opts.environmentType === 'production'
  const ai = !!opts.aiGenerated

  return statements.map((statement, index) => {
    const c = classifyStatement(statement, dialect, opts.currentDatabase)
    let risk: SqlRiskLevel = SAFE_KINDS.has(c.kind) ? 'safe' : 'confirm'
    if (DANGER_KINDS.has(c.kind)) risk = 'danger'
    if (c.specialDanger) risk = 'danger'

    const reasons: string[] = []
    if (c.kind === 'DROP') reasons.push('DROP 会永久删除对象及其数据')
    if (c.kind === 'TRUNCATE') reasons.push('TRUNCATE 会清空整张表数据')
    if ((c.kind === 'DELETE' || c.kind === 'UPDATE') && !/\bwhere\b/i.test(maskStringLiterals(stripLeadingComments(statement)))) {
      reasons.push(`${c.kind} 语句未包含 WHERE 条件，可能影响全表`)
      risk = 'danger'
    }
    if (c.specialDanger) reasons.push(c.specialDanger)
    if (c.crossDatabase) reasons.push('语句引用了当前数据库之外的对象（跨库操作）')
    if (isProduction && risk !== 'safe') reasons.push('当前连接属于生产环境')

    let requiresConfirm: boolean
    if (opts.mode === 'manual') {
      requiresConfirm = true
      reasons.push('手动模式下每条 SQL 都需确认')
    } else {
      requiresConfirm = risk !== 'safe'
    }
    // 跨库语句即使只读也需要确认（避免误操作其它库的数据）
    if (c.crossDatabase && opts.mode !== 'manual') {
      requiresConfirm = true
    }
    // AI 生成的 SQL 一律需要人工确认（即使只读 SELECT 也不能自动执行）
    if (ai) {
      requiresConfirm = true
      reasons.push(isProduction ? 'AI 生成的 SQL 执行前必须人工确认；生产环境禁止 AI 自动执行' : 'AI 生成的 SQL 执行前必须人工确认')
    }

    return {
      index,
      statement,
      kind: c.kind,
      risk,
      doubleConfirm: risk === 'danger',
      reason: reasons.join('；') || (risk === 'safe' ? '只读语句' : '写操作需要确认'),
      targets: c.targets,
      crossDatabase: c.crossDatabase,
      requiresConfirm,
      aiAllowedAuto: !ai && risk === 'safe' && !c.crossDatabase && !isProduction && opts.mode !== 'manual'
    }
  })
}

export function buildConfirmations(analysis: SqlStatementAnalysis[]): SqlConfirmationItem[] {
  return analysis
    .filter((a) => a.requiresConfirm)
    .map((a) => ({
      index: a.index,
      statement: a.statement,
      kind: a.kind,
      risk: a.risk,
      doubleConfirm: a.doubleConfirm,
      reason: a.reason,
      targets: a.targets,
      crossDatabase: a.crossDatabase
    }))
}

/** 粗略提取语句类型（供历史记录等展示） */
export function detectSqlKind(sql: string, dialect: DbDialect = 'mysql'): SqlKind {
  const stmts = splitSqlStatements(sql, dialect)
  if (stmts.length === 0) return 'OTHER'
  return classifyStatement(stmts[0], dialect).kind
}