// Run the built application with a disposable profile and real IPC, SQLite and Monaco.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow } = require('electron')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-e2e-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const js = (win, source) => win.webContents.executeJavaScript(source)
async function until(check, name) {
  for (let n = 0; n < 200; n++) {
    if (await check()) return
    await sleep(75)
  }
  throw new Error('Timed out waiting for ' + name)
}
const visible = (win, selector) => until(() => js(win, '!!document.querySelector(' + JSON.stringify(selector) + ')'), selector)
async function click(win, selector) {
  await visible(win, selector)
  await js(win, 'document.querySelector(' + JSON.stringify(selector) + ').click()')
}
async function openWindow(primary, init) {
  const id = await js(primary, 'window.api.win.newWindow(' + (JSON.stringify(init) || '') + ')')
  let win
  await until(() => {
    win = BrowserWindow.getAllWindows().find(w => w.webContents.id === id)
    return win && !win.webContents.isLoading() && win.webContents.getURL().includes('index.html')
  }, 'new window')
  await visible(win, '.app-rail')
  return win
}

async function verifyPostgres(win, host) {
  const input = { kind: 'postgres', name: 'Local test', config: {
    host, port: Number(process.env.WB_TEST_PG_PORT || 5432), username: 'postgres', database: 'postgres'
  } }
  const { id } = await js(win, 'window.api.connections.create(' + JSON.stringify(input) + ')')
  const tabs = [8, 2].map((seconds, i) => ({
    type: 'sql', title: 'Concurrent ' + i,
    params: { connectionId: id, database: 'postgres', sql: 'SELECT pg_sleep(' + seconds + '), 42 AS answer' }
  }))
  const child = await openWindow(win, { tabs })
  const select = async index => {
    await until(() => js(child, "document.querySelectorAll('.tab-title').length === 2"), 'SQL tabs')
    await js(child, "document.querySelectorAll('.tab-title')[" + index + "].click()")
    await visible(child, '.monaco-editor .view-line')
  }
  const run = '.sql-toolbar [data-variant="primary"]'
  const stop = '.sql-toolbar button[title="取消正在执行的查询"]'
  for (const index of [0, 1]) {
    await select(index)
    await click(child, run)
    await visible(child, stop)
  }
  await select(0)
  await click(child, stop)
  await until(() => js(child, "document.body.innerText.includes('查询已取消')"), 'first query cancellation')
  await select(1)
  await until(() => js(child, "document.querySelector('.data-grid tbody')?.innerText.includes('42')"), 'second query result')
  child.destroy()
  console.log('Electron passed: PostgreSQL concurrent queries across SQL tab switches')
}

async function verifySshFont(win) {
  const { Server, utils } = require('ssh2')
  const { createHash } = require('node:crypto')
  const { once } = require('node:events')
  const key = utils.generateKeyPairSync('ed25519')
  const sizes = []
  let shellCount = 0, peer
  const server = new Server({ hostKeys: [key.private] }, client => {
    client.on('error', () => {})
    peer = client
    client.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== '127.0.0.1' || info.destPort !== 5432) return reject()
      const channel = accept()
      channel.on('error', () => {})
      channel.on('data', data => channel.write(data))
    })
    client.on('authentication', auth => auth.method === 'password' && auth.password === 'fixture' ? auth.accept() : auth.reject())
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', (approve, _, size) => { sizes.push(size.rows); approve() })
      session.on('window-change', (approve, _, size) => { sizes.push(size.rows); approve?.() })
      session.on('shell', approve => {
        shellCount++
        const channel = approve()
        channel.write('connected\r\n')
        channel.on('data', data => channel.write('echo ' + data.toString()))
      })
    }))
  })
  const host = '127.0.0.1'
  server.listen(0, host)
  await once(server, 'listening')
  const port = server.address().port
  const hash = createHash('sha256').update(Buffer.from(key.public.split(' ')[1], 'base64')).digest('hex')
  const knownHosts = { [host + ':' + port]: 'SHA256:' + hash }
  const input = { kind: 'ssh', name: 'SSH test', config: { host, port, username: 'test' }, secrets: { password: 'fixture' } }
  let id, term
  try {
    await js(win, 'window.api.settings.update(' + JSON.stringify({ knownHosts, fontProfiles: { ssh: { size: 14 } } }) + ')')
    id = (await js(win, 'window.api.connections.create(' + JSON.stringify(input) + ')')).id
    term = await openWindow(win, { tabs: [{ type: 'terminal', title: 'SSH test', params: {
      termKind: 'ssh', connectionId: id, path: 'test-ssh'
    } }] })
    const output = () => js(term, 'document.querySelector(".xterm-rows")?.textContent || ""')
    await until(async () => (await output()).includes('connected'), 'SSH prompt')
    const previous = sizes.at(-1)
    await js(win, 'window.api.settings.update({fontProfiles:{ssh:{size:22,lineHeight:1.4}}})')
    await until(() => sizes.at(-1) < previous, 'SSH window resize')
    await js(term, "window.api.terminal.write('test-ssh','ping')")
    await until(async () => (await output()).includes('echo ping'), 'SSH output after resize')
    assert.equal(shellCount, 1)
    assert.ok((await output()).includes('connected'))
    console.log('Electron passed: SSH resize, scrollback and live channel')
    await verifyForwards(term, id, () => peer.end())
  } finally {
    if (term) term.destroy()
    if (id) await js(win, 'window.api.ssh.disconnect(' + JSON.stringify(id) + ')')
    server.close()
  }
}

async function verifyForwards(win, connectionId, disconnect) {
  const invoke = (method, arg) => js(win, 'window.api.ssh.forward' + method + '(' + (JSON.stringify(arg) || '') + ')')
  const first = async () => (await invoke('List'))[0]
  const fill = (sel, value) => js(win, "(() => { const el = document.querySelector('" + sel + "');" +
    "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el," + JSON.stringify(value) +
    "); el.dispatchEvent(new Event('input',{bubbles:true})) })()")
  await visible(win, '[data-ssh-row]')
  await js(win, "document.querySelector('[data-ssh-row]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true, clientX:110,clientY:180}))")
  await click(win, '[data-forward-quick]')
  await visible(win, '[data-forward-name]')
  assert.equal(await js(win, "document.querySelector('[data-forward-server]').value"), connectionId)
  await fill('[data-forward-name]', 'PostgreSQL')
  await fill('[data-forward-remote]', '5432')
  await click(win, '[data-forward-test]')
  await visible(win, '[data-forward-ok=true]')
  await click(win, '[data-forward-save-run]')
  await visible(win, '[data-forward-row][data-state=running]')
  const rule = await first()
  assert.equal(rule.localPort, 0)
  assert.ok(rule.boundPort > 0)
  assert.equal(await invoke('Check', rule.boundPort), false)
  const db = new (require('better-sqlite3'))(path.join(profile, 'workbench.db'), {readonly:true})
  try {
    assert.deepEqual(db.prepare('SELECT name,local_port FROM ssh_forwards').get(), {name:'PostgreSQL',local_port:0})
  } finally { db.close() }
  const socket = require('node:net').connect(rule.boundPort, '127.0.0.1')
  try {
    socket.write('fixture')
    const [reply] = await require('node:events').once(socket, 'data')
    assert.equal(reply.toString(), 'fixture')
    await until(async () => (await first()).connections === 1, 'active forwarded connection')
    await preview(win, 'ssh-forward')
    await js(win, "window.api.settings.update({theme:'dark',locale:'en-US'})")
    await until(() => js(win, "document.documentElement.classList.contains('dark') && document.querySelector('[data-forward-page]').innerText.includes('Local port forwarding')"), 'dark English forwarding page')
    await js(win, "window.api.settings.update({theme:'light',locale:'zh-CN'})")
    await click(win, '[data-forward-restart]')
    await until(async () => socket.destroyed && (await first()).startedAt > rule.startedAt, 'restart closes socket')
  } finally { socket.destroy() }
  const running = await first()
  const duplicate = await invoke('Save', { ...rule, id: '', name: 'Conflict', localPort: running.boundPort })
  await assert.rejects(invoke('Start', duplicate.id), /EADDRINUSE/)
  await invoke('Remove', duplicate.id)
  await click(win, '[data-forward-toggle]')
  await visible(win, '[data-state=stopped]')
  assert.equal(await invoke('Check', running.boundPort), true)
  await click(win, '[data-forward-edit]')
  await visible(win, '[data-forward-name]')
  await fill('[data-forward-name]', 'Database')
  await click(win, '[data-forward-save]')
  await until(async () => (await first()).name === 'Database', 'updated rule')
  await click(win, '[data-forward-copy]')
  await click(win, '[data-forward-save]')
  await until(async () => (await invoke('List')).length === 2, 'duplicate')
  await invoke('Remove', (await invoke('List'))[1].id)
  await invoke('Start', rule.id)
  const active = await first()
  disconnect()
  await until(async () => (await first()).status === 'error', 'SSH disconnect updates rule')
  assert.equal(await invoke('Check', active.boundPort), true)
  await invoke('Remove', rule.id)
  assert.equal((await invoke('List')).length, 0)
  console.log('Electron passed: SSH forwarding, TCP checks, persistence, copy, edit, restart, conflicts and disconnect cleanup')
}

async function verifyFonts(win, large) {
  const saved = () => js(win, 'window.api.settings.get()')
  const waitSize = (window, selector, px) => until(() => js(window,
    '(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); return !!el && getComputedStyle(el).fontSize === "' + px + 'px" })()'
  ), selector + ' at ' + px + 'px')
  const editor = '.monaco-editor .view-lines'
  const cell = '.data-grid tbody tr[aria-rowindex] td:nth-child(2)'
  const panel = await openWindow(win)
  await click(panel, 'button[title="设置"]')
  await click(panel, '[data-font-section="sql"]')
  await click(panel, '.font-stepper button:last-child')
  await waitSize(panel, '.font-sample', 14)
  assert.deepEqual((await saved()).fontProfiles, {})
  await click(panel, '[data-font-save]')
  await waitSize(win, editor, 14)
  await waitSize(large, editor, 14)
  await waitSize(large, cell, 13)
  const key = k => js(win, "document.querySelector('.monaco-editor textarea').dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,bubbles:true,cancelable:true,key:" + JSON.stringify(k) + "}))")
  assert.equal(await key('='), false)
  await waitSize(win, editor, 15)
  await key('-')
  await waitSize(win, editor, 14)
  await key('0')
  await waitSize(win, editor, 13)
  await js(large, "document.querySelector('.data-grid').dispatchEvent(new WheelEvent('wheel',{metaKey:true,bubbles:true,cancelable:true,deltaY:-100}))")
  await waitSize(large, cell, 14)
  assert.equal((await saved()).fontProfiles.grid.size, 14)
  await click(panel, '[data-presentation-mode]')
  await waitSize(win, editor, 17)
  await waitSize(large, cell, 18)
  assert.equal((await saved()).fontProfiles.grid.size, 14)
  await click(panel, '[data-presentation-mode]')
  await waitSize(win, editor, 13)
  await js(panel, "window.api.settings.update({fontProfiles:{grid:{size:32,lineHeight:2},redis:{size:19},local:{size:16},ssh:{size:21}}})")
  await waitSize(large, cell, 32)
  await js(large, "document.querySelector('.data-grid').parentElement.scrollTop=1000000")
  await visible(large, '.data-grid tr[aria-rowindex="5001"]')
  const redis = await openWindow(win, { tabs: [{type:'redis-command', title:'Redis', params:{}}] })
  await waitSize(redis, 'input[data-font-scope="redis"]', 19)
  redis.destroy()
  await js(panel, "window.api.settings.update({fontProfiles:{file:{size:18,weight:600,lineHeight:2},es:{size:21}}})")
  const filePath = path.join(profile, 'sample.sql')
  fs.writeFileSync(filePath, 'SELECT 42')
  const file = await openWindow(win, { tabs: [{ type: 'file-editor', title: 'sample.sql', params: { path: filePath } }] })
  await waitSize(file, editor, 18)
  assert.equal(await js(file, "getComputedStyle(document.querySelector('.monaco-editor .view-lines')).fontWeight"), '600')
  assert.equal(await js(file, "getComputedStyle(document.querySelector('.monaco-editor .view-line')).height"), '36px')
  file.destroy()

  // ES requests index metadata on mount. Only use the isolated local fixture.
  const server = require('node:http').createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-elastic-product': 'Elasticsearch' })
    res.end('[]')
  })
  server.listen(0, '127.0.0.1')
  await require('node:events').once(server, 'listening')
  try {
    const input = { kind: 'elasticsearch', name: 'ES fixture', config: { host: '127.0.0.1', port: server.address().port } }
    const { id } = await js(win, 'window.api.connections.create(' + JSON.stringify(input) + ')')
    const es = await openWindow(win, { tabs: [{ type: 'es-dsl', title: 'DSL', params: { connectionId: id } }] })
    await waitSize(es, editor, 21)
    es.destroy()
  } finally {
    server.close()
    server.closeAllConnections()
  }
  await verifySshFont(win)
  const term = await openWindow(win, { tabs: [{type:'terminal', title:'Local', params:{termKind:'local',path:'test-local'}}] })
  try {
    await visible(term, '.xterm-rows > div')
    await js(term, 'window.firstTerminal = document.querySelector(".xterm")')
    const rowCount = () => js(term, 'document.querySelectorAll(".xterm-rows > div").length')
    const rows = await rowCount()
    await js(panel, "window.api.settings.update({fontProfiles:{local:{size:25,lineHeight:1.6}}})")
    await until(async () => (await rowCount()) < rows && (await rowCount()) > 0, 'terminal reflow')
    assert.equal(await js(term, 'document.querySelector(".xterm") === window.firstTerminal'), true)
  } finally {
    await js(term, "window.api.terminal.close('test-local')")
    term.destroy()
  }
  await click(panel, '[data-font-reset-all]')
  await click(panel, '[data-font-save]')
  await until(async () => !Object.keys((await saved()).fontProfiles).length, 'font reset')
  panel.destroy()
  console.log('Electron passed: font preview, keyboard and wheel, presentation, multi-window sync, grid, Redis, file, ES and live terminal')
}

async function preview(win, file) {
  if (!process.env.WB_PREVIEW_DIR) return
  await sleep(350)
  const screenshot = await win.webContents.capturePage()
  fs.writeFileSync(path.join(process.env.WB_PREVIEW_DIR, file + '.png'), screenshot.resize({ width: 1200 }).toPNG())
}

async function verifyDto(win, connectionId) {
  const requests = []
  const server = require('node:http').createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body))
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: 'public class OrdersDTO { /* localFixture */ }' } }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let child
  try {
    const provider = { type: 'openai', model: 'fixture', name: 'Local test', apiKey: 'fixture', baseUrl: 'http://127.0.0.1:' + server.address().port }
    await js(win, 'window.api.ai.createProvider(' + JSON.stringify(provider) + ')')
    child = await openWindow(win, { tabs: [{ type: 'table-structure', title: 'orders', params: { connectionId, table: 'orders' } }] })
    await click(child, '[data-java-dto]')
    const code = (text) => js(child, "document.querySelector('[data-dto-preview] .view-lines')?.textContent.includes('" + text + "')")
    await until(() => code('OrdersDTO'), 'local Java preview')
    assert.equal(requests.length, 0)
    await preview(child, 'java-dto')
    await click(child, '[data-dto-ai]')
    await until(() => code('localFixture'), 'AI Java preview')
    assert.equal(requests.length, 1)
    const data = JSON.parse(requests[0].messages.find(m => m.role === 'user').content)
    assert.deepEqual(Object.keys(data).sort(), ['className', 'columns', 'style', 'table'])
    assert.equal(data.table, 'orders')
    assert.ok(data.columns.length)
    for (const column of data.columns) assert.deepEqual(Object.keys(column).sort(), ['dataType', 'name', 'nullable'])
    console.log('Electron passed: local Java DTO and explicit AI generation with schema metadata only')
  } catch (error) {
    if (child) console.error(await js(child, 'document.body.innerText.slice(-550)'))
    throw error
  } finally {
    child?.destroy()
    server.close()
  }
}

async function verifyKafka(win) {
  const { Admin } = await import('@platformatic/kafka')
  const { dialog } = require('electron')
  const kafkaBrokers = process.env.WB_TEST_KAFKA
  const admin = new Admin({ clientId: 'wb-e2e', bootstrapBrokers: kafkaBrokers.split(','), autocreateTopics: false })
  const topic = 'wb-e2e-' + require('node:crypto').randomUUID()
  const original = dialog.showMessageBox
  let child, confirmations = 0
  try {
    await admin.createTopics({ topics: [topic], partitions: 2, replicas: 1 })
    const conn = { kind: 'kafka', name: 'Local Kafka', config: { kafkaBrokers } }
    const test = await js(win, 'window.api.connections.test(' + JSON.stringify(conn) + ')')
    assert.ok(test.ok, test.message)
    const { id } = await js(win, 'window.api.connections.create(' + JSON.stringify(conn) + ')')
    child = await openWindow(win, { tabs: [{ type: 'kafka', title: 'Kafka', params: { connectionId: id } }] })
    await visible(child, '[data-kafka-overview]')
    await preview(child, 'kafka-overview')
    await click(child, '[data-kafka-topic="' + topic + '"]')
    await click(child, '[data-kafka-page=partitions]')
    await until(() => js(child, "document.querySelectorAll('.mq-table tbody tr').length === 2"), 'partitions')
    await click(child, '[data-kafka-page=send]')
    dialog.showMessageBox = async (parent, opts) => {
      assert.equal(parent, child)
      assert.equal(opts.title, 'Kafka')
      assert.ok(opts.detail.includes(topic))
      confirmations++
      return { response: 1 }
    }
    await visible(child, '.mq [data-font-scope=kafka] .monaco-editor')
    await click(child, '[data-kafka-send]')
    await visible(child, '[data-kafka-receipt]')
    const sample = { topic, format: 'json', key: 'order-1042', headers: { event: 'payment' },
      value: '{"orderId":9223372036854775807,"status":"PAID","currency":"CNY","total":128.50}' }
    await js(child, 'window.api.kafka.send(' + JSON.stringify(id) + ',' + JSON.stringify(sample) + ')')
    await click(child, '[data-kafka-page=browse]')
    await click(child, '[data-kafka-run]')
    await click(child, '[data-kafka-row]')
    await until(() => js(child, "document.querySelector('.mq pre')?.textContent.includes('9223372036854775807')"), 'lossless JSON')
    await preview(child, 'kafka-messages')
    await click(child, '[data-kafka-advanced]')
    await visible(child, '.mq [data-font-scope=kafka] .monaco-editor .view-line')
    await click(child, '[data-kafka-run]')
    await until(() => js(child, "document.querySelectorAll('[data-kafka-row]').length === 2"), 'advanced JSON query')
    await click(child, '[data-kafka-live]')
    await click(child, '[data-kafka-stop]')
    await visible(child, '[data-kafka-run]')
    const env = await js(child, "window.api.environments.create({name:'E2E restricted',type:'production',isProduction:true})")
    const prod = await js(child, 'window.api.connections.create(' + JSON.stringify({ ...conn, name: 'Restricted', environmentId: env.id }) + ')')
    const payload = JSON.stringify({ topic, format: 'json', value: '{}', headers: {} })
    await assert.rejects(js(child, 'window.api.kafka.send(' + JSON.stringify(prod.id) + ',' + payload + ')'), /Production/)
    assert.equal(confirmations, 2)
    const audit = await js(child, "window.api.logs.list({module:'kafka'})")
    assert.ok(audit.some(item => item.action === 'Kafka Produce' && item.result === 'success' && item.userConfirmed))
    assert.ok(audit.some(item => item.action === 'Kafka Fetch' && item.target === topic))
    assert.doesNotMatch(JSON.stringify(audit), /order-1042|9223372036854775807|payment/)
    console.log('Electron passed: Kafka partitions, confirmed publish, read, live cancellation and production block')
  } catch (error) {
    if (child) console.error(await js(child, 'document.body.innerText.slice(-650)'))
    throw error
  } finally {
    dialog.showMessageBox = original
    child?.destroy()
    await admin.deleteTopics({ topics: [topic] }).finally(() => admin.close())
  }
}

async function verify(win) {
  await visible(win, '.home-start')
  await click(win, '.dialog-surface button[title="关闭"]')
  assert.equal((await js(win, 'window.api.app.info()')).isPrimary, true)
  assert.equal(await js(win, "performance.getEntriesByType('resource').some(r => /CodeEditor-|Terminal-/.test(r.name))"), false)
  await click(win, '.home-start button:first-child')
  await visible(win, '.monaco-editor .view-line')
  await click(win, '.sql-toolbar [data-variant="primary"]')
  await until(() => js(win, "document.querySelectorAll('.data-grid tbody tr').length===20"), 'demo rows')
  const connectionId = await js(win, 'window.api.connections.list().then(c=>c[0].id)')
  await until(() => js(win, 'window.api.session.load().then(s=>s?.tabs?.length===1)'), 'session save')
  const snapshot = await js(win, 'window.api.session.load()')
  const empty = await openWindow(win)
  await visible(empty, '.home')
  assert.equal(await js(empty, 'window.api.session.load()'), null)
  assert.equal(await js(empty, 'window.api.session.save({tabs:[]})'), false)
  assert.deepEqual(await js(win, 'window.api.session.load()'), snapshot)
  empty.destroy()

  const sql = 'SELECT a.id AS a, b.id AS b, c.id AS c FROM orders a CROSS JOIN orders b CROSS JOIN orders c LIMIT 5000'
  const large = await openWindow(win, { tabs: [{type:'sql', title:'Large result', params:{ connectionId, sql }}] })
  await visible(large, '.monaco-editor .view-line')
  await click(large, '.sql-toolbar [data-variant="primary"]')
  await visible(large, '.data-grid[aria-rowcount="5001"]')
  assert.ok(await js(large, "document.querySelectorAll('.data-grid tbody tr').length<100"))
  await js(large, "document.querySelector('.data-grid').parentElement.scrollTop=1000000")
  await visible(large, '.data-grid tr[aria-rowindex="5001"]')
  assert.equal(await js(large, "document.querySelector('.data-grid tr[aria-rowindex=\"5001\"] td').textContent"), '5000')
  assert.deepEqual(await js(win, 'window.api.session.load()'), snapshot)
  await verifyFonts(win, large)
  await verifyDto(win, connectionId)
  if (process.env.WB_TEST_KAFKA) await verifyKafka(win)
  large.destroy()
  const socketDir = process.env.WB_TEST_PG_HOST
  if (socketDir && path.isAbsolute(socketDir)) await verifyPostgres(win, socketDir)
  await click(win, '.search-launcher')
  await visible(win, '.menu-pop [data-idx]')
  await until(() => js(win, "document.querySelector('.menu-pop').innerText.includes('orders')"), 'cached tables')
  await js(win, "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
  await js(win, "window.api.settings.update({locale:'en-US'})")
  await click(win, '[data-module=connections]')
  await until(() => js(win, "document.querySelector('.management-bar')?.innerText.includes('New connection')"), 'English UI')
  await click(win, '[data-module=dashboard]')
  await visible(win, '.home')
  assert.equal(await js(win, 'document.documentElement.lang'), 'en-US')
  console.log('Electron passed: lazy loading, demo query, session ownership, 5000 rows, table cache and language switch')
}

const timer = setTimeout(() => app.exit(2), 65000)
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await verify(win)
      clearTimeout(timer)
      app.exit(0)
    } catch (error) {
      console.error(error)
      if (!win.isDestroyed()) console.error(await js(win, 'document.body.innerText.slice(0, 450)'))
      app.exit(1)
    }
  })
})
app.once('quit', () => fs.rmSync(profile, {recursive:true, force:true, maxRetries:2}))
require('../out/main/index.js')
