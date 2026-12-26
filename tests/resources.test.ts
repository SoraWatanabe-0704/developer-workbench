import { describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { discover } from '../src/shared/discovery'
import { maskConfig, configFor, groupResources, linkKey, validateResource, type Profile, type Query } from '../src/shared/resources'
import { nginxCommand, nginxOverview, remotePath } from '../src/shared/nginx'
import { endpoint, requestSpec, parseResponse, nacos } from '../src/main/services/nacos'
import type { Connection } from '../src/shared/types'
import type { AppContext } from '../src/main/appContext'

const source = { profileId: 'profile', namespace: 'test', group: 'G', dataId: 'service.yml' }
const sample = `spring:
  application:
    name: service
  datasource:
    dynamic:
      datasource:
        a:
          url: jdbc:mysql://DB.internal:3306/main?useSSL=false&password=private
          username: reader
          password: private
        b:
          jdbc-url: jdbc:mysql://reader:private@db.internal/catalog
`
const [a, b] = discover(sample, source).resources
const connection = { id: 'c1', kind: 'mysql', environmentId: 'test', config: { ...configFor(a), database: 'default' } } as Connection
describe('service discovery', () => {
  it('uses one MySQL connection for two schemas without persisting config credentials', () => {
    expect(a.property).toBe('spring.datasource.dynamic.datasource.a.url')
    expect([a, b].map((r) => r.database)).toEqual(['main', 'catalog'])
    expect(JSON.stringify([a, b])).not.toContain('private')
    expect(configFor(a)).not.toHaveProperty('database')
    const groups = groupResources([a, b], 'test', [connection])
    expect(groups).toHaveLength(1)
    expect(groups[0].defaultId).toBe('c1')
    expect(linkKey(a, 'p', 'c1')).not.toBe(linkKey({ ...a, service: 'another' }, 'p', 'c1'))
  })
  it('keeps environments, TLS, accounts, ports, routes and ambiguous matches separate', () => {
    const tunnel = { ...connection, id: 'via', config: { ...connection.config, sshTunnel: { enabled: true } } } as Connection
    expect(groupResources([a], 'test', [tunnel])[0].defaultId).toBe('new')
    expect(groupResources([a], 'test', [connection, { ...connection, id: 'c2' }])[0].defaultId).toBe('')
    expect(groupResources([a], 'dev', [connection])[0].defaultId).toBe('new')
    expect(groupResources([a, { ...a, port: 3307 }, { ...a, tls: true }, { ...a, username: 'admin' }], 'test', [])).toHaveLength(4)
    expect(validateResource({ ...a, username: '${DB_USER}' })).toBe(false)
    expect(validateResource({ ...a, username: '' })).toBe(false)
  })
  it('handles properties, JSON and other supported stores', () => {
    const { resources } = discover(
      'spring.application.name=svc\nspring.datasource.url=jdbc:mysql://localhost/demo\nspring.datasource.username=app\nspring.data.redis.host=cache\nspring.data.redis.database=2\nspring.kafka.bootstrap-servers=b:9092, a:9092\nspring.elasticsearch.uris=https://search:9200',
      source
    )
    expect(resources.map((r) => r.kind)).toEqual(['mysql', 'redis', 'kafka', 'elasticsearch'])
    expect(resources[0].service).toBe('svc')
    expect(resources[1].database).toBe('2')
    expect(resources[3].tls).toBe(true)
    const pg = discover('{"url":"jdbc:postgresql://db/one","username":"user"}', source).resources[0]
    expect(groupResources([pg, { ...pg, database: 'two' }], null, [])).toHaveLength(2)
    expect(discover('jdbc:mysql://db/app?sslMode=VERIFY_IDENTITY', source).skipped).toEqual(['url'])
  })
})
describe('Nacos', () => {
  it('masks JDBC credentials, XML values and Nginx auth headers', () => {
    const sample =
      'jdbc:mysql://user:private@host/db?password=private\n<password>private</password>\nproxy_set_header Authorization private;'
    expect(maskConfig(sample)).not.toContain('private')
  })
  const profile: Profile = {
    id: 'profile',
    api: 'v3',
    url: 'http://localhost:8848/nacos/',
    name: 'test',
    sshId: '',
    project: '',
    environmentId: null,
    namespace: ''
  }
  const query: Query = { ...source, action: 'list' }
  it('maps version-specific parameters and projects metadata only', () => {
    expect(requestSpec(profile, query).url.pathname).toBe('/nacos/v3/admin/cs/config/list')
    expect(requestSpec({ ...profile, api: 'v1' }, query).url.searchParams.get('tenant')).toBe('test')
    expect(
      parseResponse(profile, query, JSON.stringify({ code: 0, data: { pageItems: [{ groupName: 'G', dataId: 'a', content: 'secret' }] } }))
        .items
    ).toEqual([{ group: 'G', dataId: 'a' }])
    expect(() => endpoint('http://user:pass@localhost')).toThrow()
    expect(() => endpoint('http://localhost?token=secret')).toThrow()
  })
  it('rejects conflicts, posts only after a fresh read, supports SSH and refuses redirects', async () => {
    let writes = 0,
      channels = 0
    const server = createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer test') {
        res.writeHead(302, { location: '/bad' })
        res.end()
        return
      }
      if (req.method === 'POST') writes++
      res.end(req.method === 'POST' ? 'true' : 'latest')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const port = (server.address() as { port: number }).port
      const client = {
        forwardOut: (_src: string, _port: number, host: string, dest: number, callback: Function) => {
          channels++
          const socket = connect(dest, host, () => callback(null, socket))
        }
      }
      const ctx = { requireSsh: () => ({}), ssh: { connect: async () => ({ client }) } } as unknown as AppContext
      const p: Profile = { ...profile, api: 'v1', url: 'http://127.0.0.1:' + port }
      const write: Query = { ...query, action: 'publish', before: 'old', content: 'next' }
      await expect(nacos(ctx, p, write, 'Bearer test')).rejects.toThrow('远端已变更')
      await expect(nacos(ctx, p, write, '')).rejects.toThrow('302')
      expect(writes).toBe(0)
      await nacos(ctx, { ...p, sshId: 'ssh' }, { ...write, before: 'latest' }, 'Bearer test')
      expect(channels).toBe(2)
      expect(writes).toBe(1)
    } finally {
      server.close()
    }
  })
})
describe('remote nginx', () => {
  it('maps proxy routes to upstreams across configuration files', () => {
    const view = nginxOverview(`# configuration file /etc/nginx/nginx.conf:
http { upstream backend { server api:8080; } error_log /var/log/nginx/error.log; }
# configuration file /etc/nginx/conf.d/app.conf:
server { # ignored
 location /api { proxy_pass http://backend; }
 server_name app.test;
}`)
    expect(view.files).toHaveLength(2)
    expect(view.routes[0]).toMatchObject({ domain: 'app.test', location: '/api', target: 'http://backend' })
    expect(view.pools.get('backend')).toEqual(['api:8080'])
    expect(view.logs).toContain('/var/log/nginx/error.log')
  })
  it('gates reload on a successful check and restricts paths', () => {
    expect(nginxCommand('nginx', 'reload')).toBe('nginx -t && nginx -s reload')
    expect(() => remotePath('/var/log/../file')).toThrow()
    expect(() => nginxCommand('nginx; exit', 'inspect')).toThrow()
  })
})
