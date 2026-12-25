import { it, describe, expect } from 'vitest'
import { drawing, item, page, wire, portable, describeChanges } from '../src/shared/diagram'
import { arrange, compose, ddl, fromMermaid, generate, java, refreshER, toMermaid } from '../src/renderer/src/diagram/generate'
const sample =
  'CREATE TABLE users(id BIGINT PRIMARY KEY, email VARCHAR(80)); CREATE TABLE orders(id INT, user_id BIGINT, amount DECIMAL(10,2), CONSTRAINT rel FOREIGN KEY(user_id) REFERENCES users(id), PRIMARY KEY(id));'
describe('editable diagrams', () => {
  it('retains port selection, routes, positions and local bindings without exporting connection IDs', () => {
    const p = page({
      id: 'p',
      nodes: [
        item('db', 'DB', 'table', { link: { connectionId: 'production' }, bindings: { test: { connectionId: 'test' } }, angle: 35 }),
        item('http', 'HTTP', 'api', { requestId: 'secret-ref' })
      ],
      edges: [wire('a', 'http', 'db', 'query', { sourcePort: 'top', targetPort: 'left', points: [{ x: 30, y: 80 }] })]
    })
    expect(page(JSON.parse(JSON.stringify(p)))).toEqual(p)
    expect(p.edges[0].sourcePort).toBe('top')
    expect(p.nodes[0].angle).toBe(35)
    expect(JSON.stringify(portable(p))).not.toMatch(/production|secret-ref|bindings|connectionId/)
  })
  it('normalizes line styles, width and arrows while staying compatible with legacy dash flags', () => {
    expect(wire('a', 'x', 'y', '', { dash: true })).toMatchObject({ dash: true, lineStyle: 'dashed', width: 1.7, arrowStart: false })
    expect(wire('b', 'x', 'y', '', { lineStyle: 'dotted' })).toMatchObject({ dash: true, lineStyle: 'dotted' })
    expect(wire('c', 'x', 'y', '', { lineStyle: 'solid', dash: true })).toMatchObject({ dash: false, lineStyle: 'solid' })
    expect(wire('d', 'x', 'y', '', { lineStyle: 'dashed', width: 99, arrowStart: true })).toMatchObject({
      lineStyle: 'dashed',
      width: 8,
      arrowStart: true
    })
    expect(wire('e', 'x', 'y', '', { width: 0 }).width).toBe(0.5)
    const styled = page({
      id: 'styled',
      nodes: [item('x', 'X'), item('y', 'Y')],
      edges: [wire('e1', 'x', 'y', 'flow', { lineStyle: 'dotted', width: 2.5, arrowStart: true })]
    })
    expect(page(JSON.parse(JSON.stringify(styled)))).toEqual(styled)
    expect(portable(styled).edges[0]).toMatchObject({ lineStyle: 'dotted', width: 2.5, arrowStart: true })
  })
  it('supports shape border styles, no-fill and standalone free lines', () => {
    const n = item('n', 'N', 'box', { fillEnabled: false, borderStyle: 'dashed', border: 2 })
    expect(n).toMatchObject({ fillEnabled: false, borderStyle: 'dashed', border: 2 })
    expect(item('m', 'M', 'box', { borderStyle: 'bogus' as never }).borderStyle).toBe('solid')
    expect(item('x', 'X').fillEnabled).toBe(true)
    const free = wire('l1', '', '', '自由连线', {
      fromPoint: { x: 10, y: 20 },
      toPoint: { x: 110, y: 80 },
      lineStyle: 'dashed',
      arrowStart: true
    })
    expect(free).toMatchObject({
      from: '',
      to: '',
      fromPoint: { x: 10, y: 20 },
      toPoint: { x: 110, y: 80 },
      lineStyle: 'dashed',
      arrowStart: true
    })
    const d = drawing({ nodes: [n], edges: [free] })
    expect(d.edges[0].fromPoint).toEqual({ x: 10, y: 20 })
    expect(page(JSON.parse(JSON.stringify(page({ id: 'free', ...d })))).edges[0]).toEqual(free)
    // 从图形端口拖出、末端悬空的半连接连线
    const half = wire('l2', 'n', '', '悬空连线', { sourcePort: 'right', toPoint: { x: 220, y: 60 }, lineStyle: 'dashed' })
    expect(half).toMatchObject({
      from: 'n',
      to: '',
      sourcePort: 'right',
      toPoint: { x: 220, y: 60 },
      lineStyle: 'dashed'
    })
    expect(half.fromPoint).toBeUndefined()
    const d2 = drawing({ nodes: [n], edges: [half] })
    expect(d2.edges[0]).toMatchObject({ from: 'n', to: '', toPoint: { x: 220, y: 60 } })
    expect(page(JSON.parse(JSON.stringify(page({ id: 'half', ...d2 })))).edges[0]).toEqual(half)
  })
  it('rejects invalid graphs and refuses executable markup and unbounded styles', () => {
    const n = item('n', 'ok', 'box', { fill: 'url(https://a)', w: Infinity, font: 1500 })
    expect(n.fill).toBe('#eef2ff')
    expect(n.w).toBe(158)
    expect(n.font).toBe(60)
    expect(() => item('__proto__', 'no')).toThrow()
    expect(() => drawing({ nodes: [n, n], edges: [] })).toThrow()
    expect(() => drawing({ nodes: [n], edges: [wire('a', 'n', 'other')] })).toThrow()
    expect(() => drawing({ nodes: Array(601).fill(n), edges: [] })).toThrow()
    expect(() => page({ id: 'a', source: 'A'.repeat(200001) })).toThrow()
  })
  it('identifies primary keys and real foreign keys including inline constraints', () => {
    const d = ddl(sample)
    expect(d.nodes[1].detail).toMatch(/PK  id/)
    expect(d.nodes[1].detail).toContain('DECIMAL(10,2)')
    expect(d.edges).toMatchObject([{ dash: false, from: d.nodes[1].id, to: d.nodes[0].id }])
    expect(ddl('CREATE TABLE a(id int); CREATE TABLE b(a_id int REFERENCES a(id))').edges[0].dash).toBe(false)
    expect(() => ddl('CREATE TABLE o ( id int')).toThrow()
  })
  it('distinguishes inferred relationships and retains manual layout and annotations on refresh', () => {
    const previous = ddl('CREATE TABLE users(id int); CREATE TABLE orders(user_id int)')
    expect(previous.edges[0].dash).toBe(true)
    previous.nodes[0].x = 118
    previous.nodes.push(item('note', 'todo', 'note'))
    const updated = refreshER(previous, ddl(sample))
    expect(updated.nodes.find((n) => n.title === 'users')?.x).toBe(118)
    expect(updated.nodes.find((n) => n.id === 'note')?.title).toBe('todo')
    expect(updated.edges).toHaveLength(1)
    expect(describeChanges(page({ id: 'x', ...previous }), page({ id: 'x', ...updated })).join(' ')).toContain('email')
  })
  it('extracts dependencies from Compose without embedded service configuration', () => {
    const d = compose(
      'services:\n  api:\n    environment:\n      PASS: secret\n    depends_on:\n      redis:\n        condition: service_started\n  redis:\n    image: redis:7'
    )
    expect(d.nodes[1].detail).toBe('redis:7')
    expect(d.edges).toHaveLength(1)
    expect(JSON.stringify(d)).not.toContain('secret')
  })
  it('maps Java DTOs, record components and references', () => {
    const d = java('class Order { private Long id; private User customer; } record User(Long id, String name) {}')
    expect(d.nodes[0].detail).toContain('customer: User')
    expect(d.nodes[1].detail).toContain('name: String')
    expect(d.edges).toHaveLength(1)
  })
  it('converts supported Mermaid flowcharts into editable nodes with labels', () => {
    const d = fromMermaid('flowchart TD\n A[客户] -->|HTTP| B[网关]')
    expect(d.nodes[0].title).toBe('客户')
    expect(d.edges[0].title).toBe('HTTP')
    const round = fromMermaid(toMermaid(d))
    expect(round.nodes.map((n) => n.title)).toEqual(['客户', '网关'])
    expect(() => fromMermaid('sequenceDiagram\n  client->>db: read')).toThrow()
  })
  it('lays out generated diagrams and rejects missing endpoints', () => {
    const d = generate({
      nodes: [
        { id: 'a', title: 'User' },
        { id: 'b', title: 'Login' }
      ],
      edges: [{ from: 'a', to: 'b' }]
    })
    expect(d.nodes[1].x).toBeGreaterThan(d.nodes[0].x)
    const v = arrange(d, true)
    expect(v.nodes[1].y).toBeGreaterThan(v.nodes[0].y)
    expect(() => generate({ nodes: [{ id: 'a', title: 'a' }], edges: [{ from: 'a', to: 'b' }] })).toThrow()
  })
})
