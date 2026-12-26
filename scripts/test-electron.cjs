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
  const received = []
  const net = require('node:net')
  let jumpCount = 0
  const server = new Server({ hostKeys: [key.private] }, client => {
    client.on('error', () => {})
    peer = client
    client.on('request', (accept, reject, name, info) => {
      if (name === 'cancel-tcpip-forward') return accept?.()
      if (name !== 'tcpip-forward' || info.bindAddr !== '127.0.0.1') return reject?.()
      const listener = net.createServer(socket => {
        client.forwardOut(host, listener.address().port, host, socket.remotePort, (e, channel) => {
          if (e) return socket.destroy()
          channel.on('error', () => socket.destroy())
          socket.on('error', () => channel.destroy())
          socket.pipe(channel).pipe(socket)
        })
      })
      listener.on('error', () => reject?.())
      listener.listen(info.bindPort, host, () => accept(listener.address().port))
      client.once('close', () => listener.close())
    })
    client.on('tcpip', (accept, reject, info) => {
      if (info.destIP === host && info.destPort === port) {
        jumpCount++
        const stream = accept()
        const socket = net.connect(port, host)
        stream.on('error', () => socket.destroy())
        socket.on('error', () => stream.destroy())
        stream.on('close', () => socket.destroy())
        socket.pipe(stream).pipe(socket)
        return
      }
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
      session.on('exec', (acceptExec, rejectExec, info) => {
        if (info.command !== 'nginx -T') return rejectExec()
        const channel = acceptExec()
        channel.write('# configuration file /etc/nginx/nginx.conf:\nhttp { upstream app { server api:8080; } server { server_name app.internal; location /api { proxy_pass http://app; } } }\n')
        channel.exit(0)
        channel.end()
      })
      session.on('shell', approve => {
        shellCount++
        const channel = approve()
        channel.write('connected\r\n')
        channel.on('data', data => { received.push(data.toString()); channel.write('echo ' + data.toString()) })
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
    await click(term,'[data-panel=ops]')
    await visible(term,'[data-dock=ops]')
    await click(term,'[data-panel=ops]')
    await js(win,"window.api.settings.update({terminalOptions:{profiles:{ssh:{theme:'Nord',mode:'deep',autoReconnect:true}}}})")
    await visible(term,'.wb-term-bar[data-phase=ready]')
    await assert.rejects(js(win,"window.api.terminal.write('test-ssh','cross-window')"))
    await click(term,'[data-panel=settings]')
    await visible(term,'[data-enable-integration]')
    await click(term,'[data-panel=settings]')
    assert.ok(!(await output()).includes('echo '))
    const previous = sizes.at(-1)
    await js(win, 'window.api.settings.update({fontProfiles:{ssh:{size:22,lineHeight:1.4}}})')
    await until(() => sizes.at(-1) < previous, 'SSH window resize')
    await js(term, "window.api.terminal.write('test-ssh','ping')")
    await until(async () => (await output()).includes('echo ping'), 'SSH output after resize')
    assert.equal(shellCount, 1)
    assert.ok((await output()).includes('connected'))
    peer.end()
    await until(async () => shellCount === 2 && (await output()).includes('connected') && !(await output()).includes('ping'), 'SSH automatic reconnect')
    await visible(term,'.wb-term-bar[data-phase=ready]')
    await js(term, "window.api.terminal.write('test-ssh','pong')")
    await until(async () => (await output()).includes('echo pong'), 'SSH input after reconnect')
    assert.equal(received.join(''), 'pingpong')
    await js(win,"window.api.settings.update({terminalOptions:{}})")
    console.log('Electron passed: SSH resize, scrollback, window isolation, auto reconnect without command replay')
    await verifyRemoteNginx(win, id)
    await verifyForwards(term, id, () => peer.end())
    const hops = []
    for (const name of ['Gateway A', 'Gateway B']) {
      const hop = await js(win, 'window.api.connections.create(' + JSON.stringify({ ...input, name }) + ')')
      hops.push(hop.id)
    }
    await verifyForwardModes(term, id, hops, () => peer.end())
    assert.ok(jumpCount >= 2)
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
    await until(async () => (await first()).uploaded === 7 && (await first()).downloaded === 7, 'traffic totals')
    await preview(win, 'ssh-forward')
    await click(win, '[data-forward-details]')
    await visible(win, '[data-forward-topology]')
    for (const kind of ['db', 'redis', 'es']) {
      await click(win, '[data-link-' + kind + ']')
      await until(() => js(win, "Array.from(document.querySelectorAll('.dialog-surface input')).some(el=>el.value==='" + rule.boundPort + "')"), 'forward port prefill for ' + kind)
      await js(win, "Array.from(document.querySelectorAll('.dialog-surface')).at(-1).querySelector('button').click()")
    }
    await click(win, '.dialog-surface button')
    await js(win, "window.api.settings.update({theme:'dark',locale:'en-US'})")
    await until(() => js(win, "document.documentElement.classList.contains('dark') && document.querySelector('[data-forward-page]').innerText.includes('SSH port forwarding')"), 'dark English forwarding page')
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

async function verifyForwardDiagnosis(win) {
  const requests = []
  const server = require('node:http').createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body))
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: 'Test diagnosis' } }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let provider
  try {
    const input = { type: 'openai', model: 'fixture', name: 'Diagnostic test', apiKey: 'fixture', baseUrl: 'http://127.0.0.1:' + server.address().port }
    provider = await js(win, 'window.api.ai.createProvider(' + JSON.stringify(input) + ')')
    await click(win, '[data-forward-ai]')
    await visible(win, '[data-forward-answer]')
    assert.equal(requests.length, 1)
    const data = JSON.parse(requests[0].messages.find(message => message.role === 'user').content)
    assert.equal(data.hops, 2)
    assert.equal(data.mode, 'local')
    assert.equal(data.sentData, true)
    assert.doesNotMatch(JSON.stringify(requests[0].messages), /127\.0\.0\.1|5432|Gateway A|PostgreSQL|payload|SSH test/)
    console.log('Electron passed: explicit AI diagnosis with minimized forwarding metadata')
  } finally {
    server.close()
    if (provider) await js(win, 'window.api.ai.removeProvider(' + JSON.stringify(provider.id) + ')')
  }
}

async function verifyForwardModes(win, connectionId, jumpIds, disconnect) {
  const net = require('node:net')
  const { once } = require('node:events')
  const host = '127.0.0.1'
  const invoke = (name, arg) => js(win, 'window.api.ssh.forward' + name + '(' + (JSON.stringify(arg) || '') + ')')
  const find = async id => (await invoke('List')).find(r => r.id === id)
  const echo = net.createServer(socket => { socket.on('error', () => {}); socket.pipe(socket) })
  echo.listen(0, host)
  await once(echo, 'listening')
  const base = { id: '', connectionId, localHost: host, localPort: 0, remoteHost: host, remotePort: 5432, notify: false }
  const exchange = async (port, socks = false) => {
    const client = net.connect(port, host)
    client.setTimeout(4000, () => client.destroy(new Error('Timeout testing forwarding on ' + port)))
    try {
      await once(client, 'connect')
      const read = async n => {
        const parts = []
        let total = 0
        while (total < n) {
          const [data] = await once(client, 'data')
          parts.push(data)
          total += data.length
        }
        return Buffer.concat(parts)
      }
      if (socks) {
        client.write(Buffer.from([5, 1]))
        client.write(Buffer.from([0]))
        assert.deepEqual(await read(2), Buffer.from([5, 0]))
        client.write(Buffer.concat([Buffer.from([5,1,0,1,127,0,0,1,21,56]), Buffer.from('payload')]))
        const result = await read(17)
        assert.equal(result[1], 0)
        assert.equal(result.subarray(10).toString(), 'payload')
      } else {
        client.write('payload')
        assert.equal((await read(7)).toString(), 'payload')
      }
    } finally { client.destroy() }
  }
  try {
    const local = await invoke('Save', { ...base, name: 'PostgreSQL', mode: 'local', jumpIds })
    const remote = await invoke('Save', { ...base, name: 'Callback', mode: 'remote', remotePort: echo.address().port })
    const proxy = await invoke('Save', { ...base, name: 'SOCKS5', mode: 'dynamic' })
    await until(() => js(win, "document.querySelectorAll('[data-forward-row]').length === 3"), 'three forwarding modes')
    await click(win, '[data-forward-all]')
    await click(win, '[data-forward-batch-start]')
    await until(async () => (await invoke('List')).every(r => r.status === 'running' || r.status === 'error'), 'batch start')
    const profiles = await invoke('List')
    for (const profile of profiles) assert.equal(profile.status, 'running', profile.name + ' ' + profile.error)
    await exchange((await find(local.id)).boundPort)
    await exchange((await find(remote.id)).boundPort)
    await exchange((await find(proxy.id)).boundPort, true)
    await until(async () => (await invoke('List')).every(r => r.downloaded >= 7 && r.uploaded >= 7), 'traffic in all three modes')
    if (process.env.WB_PREVIEW_DIR) {
      await until(() => js(win, "!document.body.innerText.includes('转发异常 ·')"), 'notification timeout')
      await Promise.all(profiles.map(r => exchange(r.boundPort, r.mode === 'dynamic')))
      await until(async () => (await invoke('List')).some(r => r.downloadRate > 0), 'traffic rates')
    }
    await preview(win, 'forward-modes')
    await click(win, '[data-forward-details]')
    await visible(win, '[data-forward-topology]')
    assert.match(await js(win, "document.querySelector('[data-forward-topology]').textContent"), /Gateway A.*Gateway B/)
    await preview(win, 'forward-topology')
    await verifyForwardDiagnosis(win)
    await click(win, '.dialog-surface button')
    await click(win, '[data-forward-all]')
    await click(win, '[data-forward-batch-stop]')
    await until(async () => (await invoke('List')).every(r => r.status === 'stopped'), 'batch stop')
    await invoke('Save', { ...local, jumpIds: [], reconnect: true })
    await invoke('Start', local.id)
    disconnect()
    await until(async () => (await find(local.id)).status === 'retrying', 'retry scheduled')
    await until(async () => (await find(local.id)).status === 'running', 'automatic reconnect')
    disconnect()
    await until(async () => (await find(local.id)).status === 'retrying', 'manual stop before retry')
    await invoke('Stop', local.id)
    await sleep(2100)
    assert.equal((await find(local.id)).status, 'stopped')
    const json = JSON.stringify({ format: 'workbench.ssh-forwards', version: 1,
      rules: [{ ...base, name: 'imported', server: {id: connectionId}, via: [], mode: 'local', autoStart: true }] })
    assert.equal(await invoke('Import', json), 1)
    const imported = (await invoke('List')).at(-1)
    assert.equal(imported.autoStart, false)
    assert.equal(imported.status, 'stopped')
    const linked = await invoke('Start', local.id)
    await click(win, '[data-forward-details]')
    await click(win, '[data-link-api]')
    const url = 'http://127.0.0.1:' + linked.boundPort + '/'
    await until(() => js(win, "Array.from(document.querySelectorAll('input')).some(el=>el.value==='" + url + "')"), 'linked API request')
    console.log('Electron passed: forwarding in three modes, traffic, two hops, batch controls, import, quick links and reconnect cancellation')
  } finally {
    for (const rule of await invoke('List')) {
      await invoke('Stop', rule.id)
      await invoke('Remove', rule.id)
    }
    echo.close()
  }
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
  const term = await openWindow(win, { tabs: [{type:'terminal', title:'Local', params:{termKind:'local',path:'test-local',terminalCwd:profile}}] })
  try {
    await visible(term, '.xterm-rows > div')
    await js(term, 'window.firstTerminal = document.querySelector(".xterm")')
    const rowCount = () => js(term, 'document.querySelectorAll(".xterm-rows > div").length')
    const rows = await rowCount()
    await js(panel, "window.api.settings.update({fontProfiles:{local:{size:25,lineHeight:1.6}}})")
    await until(async () => (await rowCount()) < rows && (await rowCount()) > 0, 'terminal reflow')
    assert.equal(await js(term, 'document.querySelector(".xterm") === window.firstTerminal'), true)
    await js(win,"window.api.settings.update({terminalOptions:{profiles:{local:{theme:'TokyoNight',mode:'deep',prompt:'double'}}}})")
    await visible(term,'.wb-term-bar[data-phase=ready]')
    await click(term,'[data-panel=broadcast]')
    assert.equal(await js(term,'document.querySelectorAll("[data-dock=broadcast] input:checked").length'),0)
    await click(term,'[data-panel=settings]')
    await visible(term,'[data-enable-integration]')
    if (process.platform !== 'win32') {
      await until(()=>js(term,'/[$#]\\s*$/.test(document.querySelector(".xterm-rows").textContent.trim())'),'idle bash prompt')
      await click(term,'[data-enable-integration]')
      await click(term,'[role=dialog] input[type=checkbox]')
      await click(term,'[role=dialog] [data-variant=primary]')
      await until(()=>js(term,'!!document.querySelector("[data-dock=settings]")&&!document.querySelector("[data-enable-integration]")'), 'interactive shell integration')
      await click(term,'[data-panel=record]')
      await click(term,'[data-record-toggle]')
      await click(term,'[role=dialog] [data-variant=danger]')
      await visible(term,'[data-panel=record] strong')
      await click(term,'[data-panel=commands]')
      await js(term,`(()=>{const a=document.querySelector('[data-dock=commands] textarea')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(a,'echo WORKBENCH_OK')
        a.dispatchEvent(new Event('input',{bubbles:true}))})()`)
      await click(term,'[data-dock=commands] [data-active=true]')
      await click(term,'[role=dialog] [data-variant=primary]')
      await click(term,'[data-panel=blocks]')
      await visible(term,'[data-dock=blocks] details')
      await click(term,'[data-dock=blocks] summary')
      assert.ok((await js(term,'document.querySelector("[data-dock=blocks] pre").textContent')).includes('WORKBENCH_OK'))
      await preview(term,'terminal2')
      await click(term,'[data-panel=record]')
      await click(term,'[data-record-toggle]')
      await visible(term,'[data-dock=record] input[type=range]')
      await click(term,'[data-panel=record]')
      await js(term,"window.api.terminal.write('test-local','ls -l\\r')")
      await until(()=>js(term,'document.querySelector(".xterm-rows").textContent.includes("workbench.db")'),'directory output')
      await preview(term,'terminal-files')
    }
    if(process.platform!=='win32')await click(term,'[data-panel=settings]')
    await click(term,'[data-terminal-settings]')
    await visible(term,'select[aria-label="Terminal profile"]')
    await preview(term,'terminal-settings')
    await js(win,'window.api.settings.update({terminalOptions:{}})')
    assert.equal(await js(term, 'document.querySelector(".xterm") === window.firstTerminal'), true)
    // 点击分屏后界面激活标识应指向右侧新终端，点击左右窗格时同步切换
    await click(term, 'button[title="左右分屏（新开一个同连接终端）"]')
    await until(() => js(term, `document.querySelectorAll('.xterm').length === 2 && document.body.textContent.includes('分屏 · 右侧激活')`), 'split marks right pane active')
    await js(term, `document.querySelectorAll('.xterm')[0].dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, button: 0}))`)
    await until(() => js(term, `document.body.textContent.includes('分屏 · 左侧激活')`), 'clicking left pane marks left active')
    await js(term, `document.querySelectorAll('.xterm')[1].dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, button: 0}))`)
    await until(() => js(term, `document.body.textContent.includes('分屏 · 右侧激活')`), 'clicking right pane marks right active')
    await click(term, 'button[title="关闭分屏"]')
    await until(() => js(term, 'document.querySelectorAll(".xterm").length === 1'), 'close terminal split')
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
  let reply
  const server = require('node:http').createServer(async (req, res) => {
    if(req.url==='/status'){
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify({ticket:{status:'VALUE_NOT_STORED'}}))
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body))
    res.setHeader('Content-Type', 'application/json')
    const content=reply || (requests.length===1?'public class OrdersDTO { /* localFixture */ }':
      JSON.stringify({nodes:[{id:'A',title:'DiagramFixture',kind:'gateway'},{id:'B',title:'Store',kind:'database'}],edges:[{from:'A',to:'B'}]}))
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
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
    await visible(child, '[data-ai-apply]')
    assert.equal(await code('localFixture'), false)
    await click(child, '[data-ai-apply]')
    await until(() => code('localFixture'), 'AI Java preview')
    assert.equal(requests.length, 1)
    const data = JSON.parse(requests[0].messages.find(m => m.role === 'user').content)
    assert.deepEqual(Object.keys(data).sort(), ['className', 'columns', 'style', 'table'])
    assert.equal(data.table, 'orders')
    assert.ok(data.columns.length)
    for (const column of data.columns) assert.deepEqual(Object.keys(column).sort(), ['dataType', 'name', 'nullable'])
    console.log('Electron passed: local Java DTO and explicit AI generation with schema metadata only')
    child.destroy()
    child=await openWindow(win,{tabs:[{type:'diagram',title:'AI test',params:{path:'ai-graph'}}]})
    await click(child,'[data-dg-ai]')
    await js(child,`(()=>{const a=document.querySelector('.dg-dialog textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(a,'Draw an API and store')
      a.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await click(child,'[data-run-gen]')
    await visible(child,'.dialog-surface [data-variant=primary]')
    assert.equal(requests.length,1)
    await click(child,'.dialog-surface [data-variant=primary]')
    await until(()=>js(child,'document.querySelector(".dg-host")?.textContent.includes("DiagramFixture")'),'AI graph')
    assert.equal(requests.length,2)
    const prompt=JSON.parse(requests[1].messages.find(m=>m.role==='user').content)
    assert.deepEqual(Object.keys(prompt).sort(),['language','request'])
    assert.equal(prompt.request,'Draw an API and store')
    console.log('Electron passed: confirmed AI diagram request, limited payload and editable result')
    const load = async (type, params, content) => {
      child.destroy()
      reply = content
      child = await openWindow(win, {tabs:[{type, title:'AI test', params}]})
      await visible(child,'[data-ai-toggle][data-configured=true]')
    }
    const generate = async (selector) => {
      await click(child,selector)
      await visible(child,'.dialog-surface textarea')
      await js(child,`(() => {
        const input = document.querySelector('.dialog-surface textarea')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input, 'test prompt')
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })()`)
      await click(child,'.dialog-surface .ai-action[data-variant=primary]:enabled')
      await visible(child,'[data-ai-apply]')
    }
    await load('api', {draftRequest:{method:'GET',url:'https://original.invalid',headers:[{key:'Authorization',value:'fixture-secret'}]}},
      JSON.stringify({method:'POST',url:'https://draft.invalid/orders'}))
    const url = () => js(child, 'document.querySelector("[data-api-url]").value')
    await generate('[data-ai-request]')
    assert.equal(await url(), 'https://original.invalid')
    assert.equal(await js(child, 'document.querySelector(".ai-changes").innerText.includes("fixture-secret")'), false)
    assert.ok(!JSON.stringify(requests.at(-1)).includes('fixture-secret'))
    await preview(child,'ai-request')
    await click(child,'.dialog-surface .ui-icon')
    assert.equal(await url(), 'https://original.invalid')
    await generate('[data-ai-request]')
    reply = JSON.stringify({method:'GET',url:'https://draft.invalid/updated'})
    await click(child,'[data-ai-retry]')
    await until(()=>js(child,'document.querySelector(".ai-changes")?.innerText.includes("updated")'),'regenerated request')
    await click(child,'[data-ai-apply]')
    await until(async()=>await url()==='https://draft.invalid/updated','apply generated request')
    await load('redis-command', {}, '```redis\nGET demo\n```')
    await generate('[data-ai-redis]')
    const command = () => js(child,'document.querySelector("input[data-font-scope=redis]").value')
    assert.equal(await command(),'')
    await click(child,'[data-ai-apply]')
    await until(async()=>await command()==='GET demo','apply command')
    await load('es-dsl',{connectionId,sql:'{"size":22}'},'```json\n{"size":37}\n```')
    const editor = text => js(child,'document.querySelector(".monaco-editor .view-lines")?.textContent.includes('+JSON.stringify(text)+')')
    await until(()=>editor('22'),'initial DSL')
    await generate('[data-ai-es]')
    assert.ok(await editor('22'))
    await click(child,'[data-ai-apply]')
    await until(()=>editor('37'),'apply DSL')
    await load('sql',{connectionId,sql:'SELECT 42'},'```sql\nSELECT 84\n```')
    await until(()=>editor('42'),'initial SQL')
    await click(child,'[data-ai-optimize]')
    await visible(child,'.ai-changes')
    assert.ok(await editor('42'))
    await preview(child,'ai-sql')
    await click(child,'[data-ai-apply]')
    await until(()=>editor('84'),'apply SQL')
    console.log('Electron passed: AI draft review, cancel, retry and apply for API, Redis, ES and SQL')
    const saved = await js(win, 'window.api.db.semanticGet(' + JSON.stringify(connectionId) + ')')
    const model = {
      ...saved,
      tables: [
        { name: 'users', enabled: false, columns: [], indexes: [] },
        { name: 'orders', columns: [{name:'user_id', enabled:false}], indexes: [] }
      ],
      glossary: [{term:'FixtureGMV', definition:'订单金额'}]
    }
    const revision = await js(win, 'window.api.db.semanticSave(' + JSON.stringify(model) + ')')
    try {
      await load('text2sql', { connectionId }, 'SELECT SUM(total_amount) FROM orders')
      await visible(child, '[data-sql-question]')
      const count = requests.length
      await js(child, `(() => {
        const input = document.querySelector('[data-sql-question]')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'FixtureGMV')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await click(child, '[data-schema-preview]')
      await visible(child, '[data-schema-content]')
      const previewText = await js(child, "document.querySelector('[data-schema-content]').textContent")
      assert.match(previewText, /★ FixtureGMV/)
      assert.doesNotMatch(previewText, /user_id|users/)
      assert.equal(requests.length, count)
      await click(child, '.ai-action[data-variant=primary]:enabled')
      await visible(child, '.monaco-editor')
      const message = requests.at(-1).messages.find(m => m.role === 'user').content
      assert.ok(message.includes(previewText))
      assert.doesNotMatch(message, /user_id|users/)
      console.log('Electron passed: local question-aware preview and matching filtered Text2SQL prompt')
      await visible(child, '[data-sem-findings]')
      const call = (method, ...args) => js(win, 'window.api.db.'+method+'(...'+JSON.stringify(args)+')')
      await assert.rejects(call('semanticSave',model), /Definitions changed/)
      assert.equal((await call('semanticSave',revision)).updatedAt,revision.updatedAt)
      const history = await call('semanticHistory',connectionId)
      assert.equal(history[0].version,revision.updatedAt)
      assert.deepEqual((await call('semanticRevision',connectionId,'',revision.updatedAt)).glossary,model.glossary)
      await load('sql',{connectionId,sql:"SELECT id FROM orders WHERE status = 'paid'"}, JSON.stringify({
        businessName:'Fixture record',columns:[{name:'id',businessName:'Fixture identifier'}]
      }))
      await visible(child,'.monaco-editor')
      await click(child,'[data-sem-open]')
      await click(child,'[data-sem-adopt]')
      await until(()=>js(child,"document.querySelector('[data-sem-findings]').textContent.includes('orders.status')"),'review adopted rule')
      await click(child,'[data-sem-tab=tables]')
      await click(child,'[data-sem-table=orders]')
      await click(child,'[data-sem-draft]')
      await click(child,'[data-sem-generate]')
      await click(child,'[data-sem-accept]')
      const input = JSON.parse(requests.at(-1).messages.find(m=>m.role==='user').content)
      assert.equal(input.name,'orders')
      assert.ok(input.columns.every(c=>c.name!=='user_id'&&Object.keys(c).every(k=>['name','dataType'].includes(k))))
      await click(child,'[data-sem-tab=versions]')
      await until(()=>js(child,"document.body.innerText.includes('orders.status')"),'draft diff')
      await click(child,'[data-sem-save]')
      await until(async()=> (await call('semanticGet',connectionId)).tables.some(t=>t.businessName==='Fixture record'),'draft saved')
      const updated=await call('semanticGet',connectionId)
      assert.equal(updated.rules[0].value,'paid')
      assert.ok((await call('schemaContext',connectionId,'','orders')).evidence.some(x=>x.rules.length===1))
      await click(child,'[data-sem-open]')
      await visible(child,'[data-sem-sql]')
      await click(child,'[data-sem-tab=lineage]')
      await click(child,'[data-sem-diagram]:enabled')
      await visible(child,'.dg-host .x6-node')
      console.log('Electron passed: version guard, rule feedback, AI dictionary draft, field filtering and lineage diagram')
      const portProbe = require('node:net').createServer()
      await new Promise(resolve=>portProbe.listen(0,'127.0.0.1',resolve))
      const localPort = portProbe.address().port
      await new Promise(resolve=>portProbe.close(resolve))
      await js(win,'window.api.settings.update({mcpServerEnabled:true,mcpServerPort:'+localPort+'})')
      try {
        await until(async()=> (await js(win,'window.api.ai.mcpServerStatus()')).running,'local MCP server')
        const local=await js(win,'window.api.ai.mcpServerStatus()')
        const rpc=await fetch(local.url,{method:'POST',headers:{Authorization:'Bearer '+local.token,'Content-Type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'db_semantics',arguments:{connectionId,question:'orders'}}})})
        const result=(await rpc.json()).result
        assert.equal(result.isError,false)
        const context=JSON.parse(result.content[0].text)
        assert.match(context.text,/orders\.status/)
        assert.doesNotMatch(context.text,/user_id|users/)
        assert.equal(context.version,(await call('semanticGet',connectionId)).updatedAt)
      } finally {
        await js(win,'window.api.settings.update({mcpServerEnabled:false})')
      }
      const collection=await js(win,'window.api.api.createCollection({name:"Semantic fixture"})')
      const item=await js(win,'window.api.api.createItem('+JSON.stringify({
        collectionId:collection.id,type:'request',name:'Fixture status',
        data:{method:'GET',url:'http://127.0.0.1:'+server.address().port+'/status'}
      })+')')
      await load('api',{requestId:item.id},'')
      await click(child,'[data-api-send]')
      await click(child,'[data-sem-map]')
      const selectOption=async(index,value)=>{
        await until(()=>js(child,`(() => {
          const input=document.querySelectorAll('[data-sem-mapping] select')[${index}]
          if(!input||![...input.options].some(o=>o.value===${JSON.stringify(value)}))return false
          input.value=${JSON.stringify(value)}
          input.dispatchEvent(new Event('change',{bubbles:true}))
          return true
        })()`),'map '+value)
      }
      await selectOption(0,'$.ticket.status')
      await selectOption(1,connectionId)
      await selectOption(2,'orders')
      await selectOption(3,'status')
      await click(child,'[data-sem-map-save]:enabled')
      await until(async()=> (await call('semanticGet',connectionId)).apiLinks.some(l=>l.path==='$.ticket.status'&&l.column==='status'),'save mapping')
      assert.ok(!JSON.stringify(await call('semanticGet',connectionId)).includes('VALUE_NOT_STORED'))
      console.log('Electron passed: filtered MCP lookup and saved API mapping without response values')
      await load('sql',{connectionId,sql:'SELECT id FROM orders'},'')
      await click(child,'[data-sem-open]')
      await visible(child,'[data-sem-sql]')
      await click(child,'[data-sem-tab=versions]')
      await click(child,'[data-sem-version="'+revision.updatedAt+'"]')
      await click(child,'[data-sem-restore]:enabled')
      assert.equal((await call('semanticGet',connectionId)).rules.length,1)
      await click(child,'[data-sem-save]')
      await until(async()=> (await call('semanticGet',connectionId)).rules.length===0,'restore draft explicitly saved')
      assert.deepEqual((await call('semanticGet',connectionId)).apiLinks,[])
      assert.equal((await call('semanticRevision',connectionId,'',updated.updatedAt)).rules.length,1)
      console.log('Electron passed: explicit semantic version restore preserves history')
    } finally {
      const latest=await js(win, 'window.api.db.semanticGet(' + JSON.stringify(connectionId) + ')')
      await js(win, 'window.api.db.semanticSave(' + JSON.stringify({...saved,updatedAt:latest.updatedAt}) + ')')
    }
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

async function verifyDbStudio(win, connectionId) {
  const sql = 'SELECT o.id, o.user_id, o.status FROM orders o ORDER BY o.id LIMIT 5;\nSELECT * FROM users;'
  const child = await openWindow(win, { tabs: [{ type: 'sql', title: 'SQL · Orders', params: { connectionId, sql } }] })
  const call = (method, ...args) => js(child, 'window.api.db.' + method + '(...' + JSON.stringify(args) + ')')
  const query = (sql, params = {}) => call('execute', { connectionId, sql, confirmed: true, ...params })
  try {
    await visible(child, '.monaco-editor .view-line')
    await click(child, '.sql-toolbar [data-variant="primary"]')
    await visible(child, '.data-grid[aria-rowcount="6"]')
    await preview(child, 'database-editor')
    await click(child, '[data-db-tools]')
    await click(child, '[data-tool=builder]')
    await until(() => js(child, "document.querySelector('.db-studio pre')?.textContent.includes('orders')"), 'Query builder')
    await preview(child, 'database-builder')
    await click(child, '[data-tool=code]')
    await until(() => js(child, "document.querySelector('.db-studio pre')?.textContent.includes('interface Orders')"), 'TypeScript output')
    await click(child, '[data-tool=mock]')
    await until(() => js(child, "document.querySelector('.db-studio pre')?.textContent.includes('INSERT INTO')"), 'Mock rows')
    await click(child, '.dialog-surface button[title="关闭"]')
    const clickWord = async (word, modifiers = []) => {
      const pos = await js(
        child,
        "(()=>{const el=[...document.querySelectorAll('.monaco-editor .view-line span')].find(el=>el.childElementCount===0&&el.textContent.includes(" +
          JSON.stringify(word) +
          '));if(!el)return null;const text=el.firstChild,range=document.createRange(),idx=text.textContent.indexOf(' +
          JSON.stringify(word) +
          ');range.setStart(text,idx);range.setEnd(text,idx+' +
          word.length +
          ');const b=range.getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()'
      )
      assert.ok(pos, word)
      child.focus()
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        child.webContents.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1, modifiers })
    }
    await clickWord('user_id')
    await sleep(150)
    child.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F12', modifiers: ['alt'] })
    child.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F12', modifiers: ['alt'] })
    await visible(child, '.dialog-surface .data-grid')
    await preview(child, 'database-peek')
    await click(child, '.dialog-surface button[title="关闭"]')
    await sleep(100)
    await clickWord('user_id', ['meta'])
    await visible(child, '[data-schema-hit=true]')
    assert.match(await js(child, "document.querySelector('[data-schema-hit=true]').innerText"), /user_id/)
    await preview(child, 'database-column')
    await click(child, 'button[title="Alt + ←"]')
    await visible(child, '.monaco-editor .view-line')
    const data = await call('tableData', { connectionId, table: 'orders', page: 0, pageSize: 100 })
    assert.equal(data.rows.length, 40)
    const row = await query("SELECT :name AS label, :name AS other, ':name' AS raw", { bindings: { name: "O'Neil" } })
    assert.deepEqual(row.results[0].rows[0], { label: "O'Neil", other: "O'Neil", raw: ':name' })
    const read = async (transactionId) => (await query('SELECT status FROM orders WHERE id=1', { transactionId })).results[0].rows[0].status
    const original = await read()
    const estimate = await query("UPDATE orders SET status='preview' WHERE id=1", { confirmed: false })
    assert.match(estimate.confirmations[0].reason, /预计匹配 1 行/)
    await visible(child, '.data-grid tbody tr:first-child td:nth-child(4)')
    await js(
      child,
      `document.querySelector('.data-grid tbody tr:first-child td:nth-child(4)').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`
    )
    await visible(child, '[data-db-stage]')
    await js(
      child,
      `(()=>{const el=document.querySelector('[data-db-cell-edit]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'reviewed'); el.dispatchEvent(new Event('input',{bubbles:true}))})()`
    )
    await click(child, '[data-db-stage]')
    await click(child, '[data-db-review]')
    assert.equal(await read(), original)
    await preview(child, 'database-review')
    await click(child, '[data-db-commit]')
    await until(async () => (await read()) === 'reviewed', 'commit staged changes')
    await query('UPDATE orders SET status=:original WHERE id=1', { bindings: { original } })
    const tx = await call('begin', connectionId)
    await query("UPDATE orders SET status='temporary' WHERE id=1", { transactionId: tx })
    assert.equal(await read(tx), 'temporary')
    assert.equal(await read(), original)
    const wrong = await js(win, 'window.api.db.execute(' + JSON.stringify({ connectionId, sql: 'SELECT 1', transactionId: tx }) + ')')
    assert.equal(wrong.status, 'blocked')
    await call('finish', tx, false)
    assert.equal(await read(), original)
    const tx2 = await call('begin', connectionId)
    await query('UPDATE orders SET status=:s WHERE id=1', { transactionId: tx2, bindings: { s: 'committed' } })
    await call('finish', tx2, true)
    assert.equal(await read(), 'committed')
    const conflict = await query("UPDATE orders SET status='first' WHERE id=1;UPDATE orders SET status='second' WHERE id=2 AND status='stale'", {
      expectOne: true
    })
    assert.ok(conflict.results[1].error)
    assert.equal(await read(), 'committed')
    await call('protect', connectionId, { readOnly: false, maxRows: 1, timeoutMs: 0 })
    assert.ok((await query("UPDATE orders SET status='blocked'")).results[0].error)
    assert.equal(await read(), 'committed')
    await call('protect', connectionId, { readOnly: true, maxRows: 0, timeoutMs: 0 })
    assert.equal((await query('DELETE FROM orders')).status, 'blocked')
    await call('protect', connectionId, { readOnly: false, maxRows: 0, timeoutMs: 0 })
    await query('UPDATE orders SET status=:value WHERE id=1', { bindings: { value: original }, expectOne: true })
    assert.equal(await read(), original)
    await click(child, '[data-db-explain]')
    await visible(child, '[data-db-plan]')
    await click(child, '[data-db-explain]')
    await visible(child, '[data-db-view] option[value="diff"]')
    await js(
      child,
      `(()=>{const el=document.querySelector('[data-db-view]');el.value='diff';el.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
    await until(() => js(child, "document.querySelectorAll('[data-db-plan]').length===2"), 'plan comparison')
    const jobs = await call('jobs', connectionId, { add: 'SELECT COUNT(*) FROM orders', minutes: 5 })
    assert.equal(jobs.length, 1)
    assert.equal((await call('jobs', connectionId, { remove: jobs[0].id })).length, 0)
    assert.ok((await call('monitor', connectionId, undefined, 'metrics'))[0].pages)
    console.log(
      'Electron passed: SQL current statement, peek, definition, builder, code, mock, bindings, transaction isolation, conflicts, protection and schedules'
    )
  } catch (e) {
    await preview(child, 'db-error')
    throw e
  } finally {
    child.destroy()
  }
}

async function verifySplitSql(win, connectionId) {
  const tabs = ['left', 'right'].map(name=>({
    type:'sql',title:name,params:{connectionId,sql:'SELECT 1 AS split_'+name}
  }))
  const child=await openWindow(win,{tabs})
  try {
    await visible(child,'.monaco-editor .view-line')
    await js(child,`(()=>{const el=document.querySelector('select[aria-label=Split]');el.selectedIndex=2;el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await until(()=>js(child, "document.querySelectorAll('[data-split-pane] .monaco-editor .view-line').length===2"), 'both SQL panes')
    const press = n=>js(child,`document.querySelectorAll('[data-split-pane] .sql-toolbar')[${n}].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}))`)
    const results = ()=>js(child,`[...document.querySelectorAll('[data-split-pane]')].map(el=>el.querySelector('.data-grid')?.innerText||'')`)
    await press(1)
    await until(async()=> (await results())[1].includes('split_right'),'right pane shortcut')
    assert.equal((await results())[0],'')
    await press(0)
    await until(async()=> (await results())[0].includes('split_left'),'left pane shortcut')
    const history = await js(child,'window.api.db.sqlHistory('+JSON.stringify(connectionId)+',10)')
    assert.equal(history.filter(h=>/AS split_(left|right)/.test(h.sql)).length,2)
    console.log('Electron passed: SQL keyboard isolation in split panes')
  } finally {child.destroy()}
}

async function verifyPersonal(win) {
  const child = await openWindow(win)
  const run = a => js(child, 'window.api.studio.run('+JSON.stringify(a)+')')
  try {
    await click(child,'[data-module=studio]')
    await visible(child,'.studio textarea')
    await js(child, `(()=>{
      const el=document.querySelector('.studio textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'{"id":90071992547409931234}')
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await click(child,'.studio .action')
    await until(()=>js(child, "document.querySelector('.studio pre')?.innerText.includes('90071992547409931234')"), 'studio JSON precision')
    await preview(child,'studio')
    await click(child,'[data-studio-page=projects]')
    await visible(child,'.studio[data-page="projects"] input[placeholder="Project"]')
    await js(child, `(()=>{
      const el=document.querySelector('.studio input[placeholder="Project"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Demo Project')
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await click(child,'.studio .action')
    await until(async()=> (await run({type:'load'})).library.projects.length===1,'saved project')
    await click(child,'[data-studio-page=tools]')
    await until(()=>js(child, "document.querySelector('.studio pre')?.innerText.includes('90071992547409931234')"), 'tool retained output')
    const entry = await run({type:'load'})
    assert.ok(entry.library.recent.includes('JSON'))
    await assert.rejects(()=>run({type:'save',library:entry.library,revision:-1}))
    const fixture = await js(child,`window.api.connections.create({kind:'redis',name:'Snapshot test',config:{host:'127.0.0.1',port:6379}})`)
    const file=await run({type:'backup'})
    assert.ok((await run({type:'status'})).backups.includes(file))
    const bytes=fs.readFileSync(path.join(profile,'snapshots',file),'utf8')
    assert.match(bytes,/^(ss|aes):/)
    await js(child,'window.api.connections.remove('+JSON.stringify(fixture.id)+')')
    const {dialog}=require('electron')
    const real=dialog.showMessageBox
    try {
      dialog.showMessageBox=async opts=>({response:opts.message.includes('合并恢复')?1:0})
      const result=await run({type:'restore',id:file})
      assert.equal(result.connections,1)
      assert.ok((await js(child,'window.api.connections.list()')).some(c=>c.id===fixture.id))
      assert.equal((await run({type:'restore',id:file})).connections,0)
    } finally {dialog.showMessageBox=real}
    await js(child,'window.api.connections.remove('+JSON.stringify(fixture.id)+')')
    const net=require('node:net')
    const sock=net.createServer()
    await new Promise(resolve=>sock.listen(0,'127.0.0.1',resolve))
    const port=sock.address().port
    await new Promise(resolve=>sock.close(resolve))
    const job=await run({type:'mock',port,rules:[{method:'GET',path:'/debug',status:200,body:{ok:true}}]})
    const target='http://127.0.0.1:'+port+'/debug'
    assert.deepEqual(JSON.parse(await run({type:'request',method:'GET',headers:{},url:target})),{ok:true})
    assert.match(await run({type:'read',id:job}),/GET \/debug 200/)
    await run({type:'stop',id:job})
    assert.equal((await run({type:'status'})).jobs.find(j=>j.id===job).state,'stopped')
    await assert.rejects(()=>run({type:'git',target:profile,args:['reset']}))
    await assert.rejects(()=>run({type:'docker',target:'x',args:['rm']}))
    const s={id:'test',kind:'port',port:1234,cron:'0 9 * * *'}
    await run({type:'schedule',schedule:s})
    assert.ok((await run({type:'status'})).schedules[0].next>Date.now())
    await run({type:'unschedule',id:'test'})
    const tabCount=()=>js(child,"document.querySelectorAll('.tab-item').length")
    const switchView=async key=>{
      await click(child,'[data-studio-mode="'+key+'"]')
      await visible(child,'.studio[data-page="'+key+'"]')
    }
    const edit=async(selector,value)=>js(child,`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)})
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)})
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    assert.equal(await js(child,"document.querySelectorAll('[data-studio-page]').length"),13)
    await switchView('compare')
    await edit('.studio textarea[placeholder=B]','right draft')
    await switchView('tools')
    assert.match(await js(child,"document.querySelector('.studio textarea').value"),/90071992547409931234/)
    await switchView('compare')
    assert.equal(await js(child,"document.querySelector('.studio textarea[placeholder=B]').value"),'right draft')
    await click(child,'button[title="Toolbox"]')
    await switchView('compare')
    assert.equal(await js(child,"document.querySelector('.studio textarea[placeholder=B]').value"),'')
    await edit('.studio-search input','markdown')
    await click(child,'[data-studio-page=notes]')
    await visible(child,'[data-clip-filter=notes][aria-pressed=true]')
    await edit('.studio textarea','note draft')
    await click(child,'[data-clip-filter=all]')
    assert.equal(await js(child,"document.querySelector('.studio textarea').value"),'note draft')
    await edit('.studio .library-grid input','Test note')
    await click(child,'.studio .library-grid .action')
    await until(async()=>(await run({type:'load'})).library.clips.some(c=>c.kind==='Markdown' && c.body==='note draft'),'saved note')
    await click(child,'[data-clip-filter=clips]')
    assert.equal(await js(child,"document.querySelectorAll('.studio .library-grid button.truncate').length"),0)
    await click(child,'[data-clip-filter=all]')
    await visible(child,'.studio .library-grid button.truncate')
    await preview(child,'studio-library')
    for (const [query,key,selector] of [['snapshot','backup','.settings-content details'],['budget','ai','.settings-content details fieldset']]) {
      await edit('.studio-search input',query)
      await click(child,'[data-studio-page="'+key+'"]')
      await visible(child,selector)
      if (key==='ai') {
        await click(child,'.settings-content details:has(fieldset) summary')
        await edit('.settings-content details fieldset input[type=number]','25')
        await click(child,'.settings-content details fieldset button')
        await until(async()=>(await run({type:'load'})).library.limit===25,'USD budget persisted from settings')
      }
      await click(child,'[data-module=studio]')
      await visible(child,'.studio-search input')
    }
    const groups = {
      projects:[], clips:[], mock:['proxy','scenarios','openapi'], redis:['es'], rabbit:['rocket'],
      logs:['monitor','batch'], docker:['service'], nacos:[], resources:[], nginx:[], git:[], tasks:['schedule']
    }
    for(const [key,modes] of Object.entries(groups)){
      await click(child,'[data-studio-page="'+key+'"]')
      await visible(child,'.studio[data-page="'+(key==='clips'?'notes':key)+'"]')
      const count=await tabCount()
      if(key==='mock') await edit('.studio textarea','mock draft')
      for(const mode of modes){
        await switchView(mode)
        assert.equal(await tabCount(),count,'mode stays in its group tab')
        if(mode==='proxy') assert.equal(await js(child,"document.querySelector('.studio textarea').value"),'[]')
      }
      if(key==='mock'){
        await switchView('mock')
        assert.equal(await js(child,"document.querySelector('.studio textarea').value"),'mock draft')
      }
      assert.equal(await js(child,"document.querySelector('[data-studio-page][aria-current=true]').dataset.studioPage"),key)
    }
    const tabMetrics = () => js(child, `(() => {
      const strip = document.querySelector('.tab-item').parentElement
      return {
        count: strip.querySelectorAll('.tab-item').length,
        horizontal: strip.scrollWidth > strip.clientWidth,
        vertical: strip.scrollHeight - strip.clientHeight,
        left: strip.scrollLeft
      }
    })()`)
    const crowded = await tabMetrics()
    assert.ok(crowded.horizontal)
    assert.equal(crowded.vertical, 0, 'crowded tab strip must not scroll vertically')
    assert.ok(crowded.left > 0, 'active tab scrolled into view')
    await click(child, '.tab-item:first-child')
    await until(async () => (await tabMetrics()).left < crowded.left, 'scroll back to the first tab')
    await click(child, '.tab-item:last-of-type button')
    await until(async () => (await tabMetrics()).count === crowded.count - 1, 'close a tab in an overflowing strip')
    assert.equal((await tabMetrics()).vertical, 0, 'closing a tab preserves single-row layout')
    await js(child,`(()=>{const el=document.querySelector('select[aria-label=Split]');el.selectedIndex=2;el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
    await until(()=>js(child,"document.querySelectorAll('.studio').length===2"),'studio split')
    console.log('Electron passed: local toolbox, precise JSON, revision guard, encrypted snapshot, scheduler, all studio pages and split')
  } finally {child.destroy()}
}

async function dragDiagramPorts(child, sourcePort, targetPort) {
  const ports = await js(
    child,
    `[...document.querySelectorAll('.dg-host .x6-node')].map(n=>[...n.querySelectorAll('.x6-port-body')].map(el=>{
    const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}
  }))`
  )
  await dragDiagramPointer(child, ports[0][sourcePort], ports[1][targetPort])
}

async function dragDiagramPointer(child, a, ...points) {
  child.focus()
  const mouse = (type, xy) => child.webContents.sendInputEvent({ type, ...xy, button: 'left', clickCount: 1 })
  mouse('mouseMove', a)
  await sleep(120)
  mouse('mouseDown', a)
  for (const b of points) {
    for (let i = 1; i <= 15; i++) {
      mouse('mouseMove', { x: Math.round(a.x + (i * (b.x - a.x)) / 15), y: Math.round(a.y + (i * (b.y - a.y)) / 15) })
      await sleep(12)
    }
    a = b
  }
  mouse('mouseUp', a)
  await sleep(50)
}

async function verifyCancelledEdge(win) {
  const child = await openWindow(win, { tabs: [{ type: 'diagram', title: 'Canvas', params: { path: 'cancel-edge' } }] })
  const read = () => js(child, 'window.api.diagram.read("cancel-edge")')
  const center = (selector, index = 0) => js(child, `(() => {
    const r = document.querySelectorAll('${selector}')[${index}].getBoundingClientRect()
    return {x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)}
  })()`)
  try {
    await visible(child, '.dg-host .x6-graph-svg')
    await js(child, `window.diagramErrors = []
      window.addEventListener('error', e => window.diagramErrors.push(e.message))
      const host = document.querySelector('.dg-host'), r = host.getBoundingClientRect()
      window.edgeDrags = 0
      window.addEventListener('mouseup', () => {
        if (host.querySelector('.x6-edge')) window.edgeDrags++
      }, true)
      for (const x of [0.3, 0.65]) {
        const transfer = new DataTransfer()
        document.querySelector('[data-shape=box]').dispatchEvent(new DragEvent('dragstart', {dataTransfer: transfer, bubbles: true}))
        host.dispatchEvent(new DragEvent('drop', {clientX: r.x + r.width*x, clientY: r.y + r.height/2,
          dataTransfer: transfer, bubbles: true, cancelable: true}))
      }`)
    await until(async () => (await read())?.nodes.length === 2, 'drop two boxes')
    assert.ok(
      await js(child, `(() => {
        const t = document.querySelector('.x6-widget-transform')
        const visible = [...document.querySelectorAll('.x6-widget-transform-resize')].filter(h => getComputedStyle(h).display !== 'none')
        const sel = document.querySelector('.x6-widget-selection-box-node')
        return !!t && visible.length === 4 && (!sel || getComputedStyle(sel).display === 'none')
      })()`),
      'newly dropped node should immediately expose single-layer corner resize handles'
    )
    const before = (await read()).nodes[1]
    const start = await center('.dg-host .x6-node .x6-port-body', 2)
    const below = { x: start.x, y: start.y + 80 }
    await dragDiagramPointer(child, start)
    assert.equal(await js(child, 'window.edgeDrags'), 0, 'clicking a port should not start a connection')
    await dragDiagramPointer(child, start, below, start)
    await until(() => js(child, 'document.querySelectorAll(".dg-host .x6-edge").length===0'), 'self connection cancelled')
    assert.deepEqual(await js(child, 'window.diagramErrors'), [])
    // 从图形端口拉出后停在空白处，末端悬空也应保留连线
    await dragDiagramPointer(child, start, below)
    await visible(child, '.dg-host .x6-edge')
    await click(child, '[data-dg-save]')
    await until(async () => (await read()).edges.length === 1, 'half-free edge persisted')
    const half = (await read()).edges[0]
    assert.equal(half.from, (await read()).nodes[0].id)
    assert.equal(half.to, '')
    assert.equal(half.sourcePort, 'bottom')
    assert.ok(Number.isFinite(half.toPoint?.x) && Number.isFinite(half.toPoint?.y), 'free endpoint point saved')
    await click(child, '.dg header button[title="撤销"]')
    await until(() => js(child, 'document.querySelectorAll(".dg-host .x6-edge").length===0'), 'undo half-free edge')

    const box = await center('.dg-host .x6-node', 1)
    await dragDiagramPointer(child, box)
    await visible(child, '.dg-inspector [data-dg-title]')
    const handle = await center('.dg-host [data-position=bottom-right]')
    await dragDiagramPointer(child, handle, { x: handle.x + 40, y: handle.y + 30 })
    await dragDiagramPointer(child, box, { x: box.x - 40, y: box.y + 40 })
    await click(child, '[data-dg-save]')
    await until(async () => {
      const { nodes, edges } = await read()
      const node = nodes.find(n => n.id === before.id)
      return !edges.length && node.w > before.w && node.h > before.h && node.x < before.x && node.y > before.y
    }, 'resize and move after a cancelled connection')
    await dragDiagramPorts(child, 1, 3)
    await until(async () => (await read()).edges.length === 1, 'valid connection after cancellation')
    const edgeMid = await js(child, `(() => {
      const p = document.querySelector('.dg-host .x6-edge').querySelectorAll('path')[1]
      const pt = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM()
      return { x: Math.round(pt.x * m.a + pt.y * m.c + m.e), y: Math.round(pt.x * m.b + pt.y * m.d + m.f) }
    })()`)
    await dragDiagramPointer(child, edgeMid)
    await visible(child, '.dg-inspector [data-line-style=dashed]')
    await click(child, '[data-line-style=dashed]')
    await until(async () => {
      const page = await read()
      return page.edges[0]?.lineStyle === 'dashed' && page.edges[0]?.dash === true
    }, 'edge line style applied')
    assert.ok(
      await js(child, `[...document.querySelectorAll('.dg-host .x6-edge path')].some(p => p.getAttribute('stroke-dasharray') === '7 4')`),
      'dashed edge should render a dash pattern'
    )
    assert.deepEqual(await js(child, 'window.diagramErrors'), [])
    console.log('Electron passed: cancelled connections leave selection, resizing, moving and connecting available')
  } finally {
    child.destroy()
  }
}

async function verifyShortEdges(win) {
  // Four grid cells separate the two nodes. The different widths keep their centers aligned.
  const doc = {
    id: 'short-edges',
    nodes: [
      { id: 'a', x: 100, y: 100, w: 100, h: 50 },
      { id: 'b', x: 90, y: 190, w: 120, h: 60 },
      { id: 'c', x: 250, y: 190, w: 120, h: 60 },
      { id: 'd', x: 250, y: 100, w: 120, h: 50 },
      { id: 'e', x: 410, y: 100, w: 120, h: 50 }
    ],
    edges: [
      { id: 'left', from: 'c', to: 'b', sourcePort: 'left', targetPort: 'right' },
      { id: 'up', from: 'c', to: 'd', sourcePort: 'top', targetPort: 'bottom' },
      { id: 'auto', from: 'd', to: 'e' },
      { id: 'manual', from: 'a', to: 'd', points: [{ x: 220, y: 30 }] }
    ]
  }
  await js(win, 'window.api.diagram.save(' + JSON.stringify(doc) + ')')
  const open = () => openWindow(win, { tabs: [{ type: 'diagram', title: 'Edges', params: { path: doc.id } }] })
  let child = await open()
  const check = async () => {
    const paths = await js(child, `[...document.querySelectorAll('.dg-host .x6-edge')].map(el => {
      const {y, width, height} = el.querySelector('path').getBBox()
      return {id: el.getAttribute('data-cell-id'), y, width, height}
    })`)
    assert.equal(paths.length, 5)
    for (const { id, y, width, height } of paths) {
      if (id === 'manual') assert.equal(y, 30, 'manual waypoint must be preserved')
      else if (id === 'left' || id === 'auto') assert.ok(width > 0 && height < 0.01, 'horizontal edge ' + id)
      else assert.ok(height > 0 && width < 0.01, 'vertical edge ' + id)
    }
  }
  try {
    await visible(child, '.dg-host .x6-edge')
    await dragDiagramPorts(child, 2, 0)
    await until(() => js(child, 'document.querySelectorAll(".dg-host .x6-edge").length === 5'), 'four-cell edge')
    await check()
    await until(() => js(child, 'window.api.diagram.read("short-edges").then(d => d.edges.length === 5)'), 'save short edge')
    child.destroy()
    child = await open()
    await visible(child, '.dg-host .x6-edge')
    await check()
    console.log('Electron passed: short aligned edges and manual bends before and after reload')
  } finally {
    child.destroy()
  }
}

async function verifyDiagrams(win, connectionId) {
  const child = await openWindow(win, { tabs: [{ type: 'diagram', title: 'Workflow', params: { path: 'test-design' } }] })
  const count = () => js(child, 'document.querySelectorAll(".dg-host .x6-node").length')
  const read = () => js(child, 'window.api.diagram.read("test-design")')
  const input = async (selector, v) =>
    js(
      child,
      `(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
  child.webContents.on('console-message', (_, level, msg) => {
    if (level >= 2) console.log('Diagram client', msg.slice(0, 330))
  })
  try {
    await visible(child, '.dg-host .x6-graph-svg')
    await preview(child, 'diagram-start')
    await click(child, '[data-dg-panel=templates]')
    await click(child, '[data-template=architecture]')
    await until(async () => (await count()) === 7, 'architecture template')
    await preview(child, 'diagram')
    await dragDiagramPorts(child, 2, 2)
    await until(() => js(child, 'document.querySelectorAll(".dg-host .x6-edge").length===7'), 'connect ports by dragging')
    await click(child, '.dg header button[title="撤销"]')
    await until(() => js(child, 'document.querySelectorAll(".dg-host .x6-edge").length===6'), 'undo edge')

    await click(child, '[data-shape=decision]')
    await visible(child, '[data-dg-title]')
    await input('[data-dg-title]', 'Approved?')
    await click(child, '[data-dg-save]')
    await until(async () => (await read())?.nodes.some((n) => n.title === 'Approved?'), 'diagram save')
    const p = await read()
    assert.equal(p.edges.length, 6)
    assert.ok(p.nodes.every((n) => Number.isFinite(n.x)))
    await preview(child, 'diagram-editor')
    await assert.rejects(js(child, 'window.api.diagram.save(' + JSON.stringify({ ...p, revision: 0 }) + ')'))
    await input('.dg-name', 'Before switching tabs')
    await click(child, '[data-module=dashboard]')
    await until(async () => (await read())?.title === 'Before switching tabs', 'save before switching')
    await click(child, '[data-module=diagram]')
    await until(async () => (await count()) === 8, 'restore drawing')
    await click(child, '[data-dg-panel=versions]')
    await click(child, '[data-version="' + p.revision + '"]')
    await click(child, '[data-version-restore]')
    await click(child, '[role=dialog] [data-variant=primary]')
    await until(async () => (await read()).title === p.title, 'restore historical diagram')
    assert.ok((await read()).revision > p.revision)
    await click(child, '[data-dg-mermaid]')
    await visible(child, '.dg-code img')
    await until(() => js(child, 'document.querySelector(".dg-code img").naturalWidth>0'), 'Mermaid preview')
    await preview(child, 'diagram-mermaid')
    await click(child, '[data-dg-mermaid]')
    await until(async () => (await count()) === 8, 'canvas after preview')
    await click(child, '[data-dg-panel=resources]')
    await input('.dg-side select', connectionId)
    await js(child, `Array.from(document.querySelectorAll('.dg-side button')).find(b=>/生成全部|All tables/.test(b.textContent)).click()`)
    await until(async () => await js(child, 'document.querySelector(".dg-host")?.textContent.includes("orders")'), 'DB diagram')
    await preview(child, 'diagram-er')
    await click(child, '[data-dg-panel=versions]')
    await visible(child, '.dg-side button.wide')
    await click(child, '[data-dg-panel=resources]')
    await js(child, `document.querySelector('.dg-side button').click()`)
    await click(child, '[role=dialog] [data-variant=primary]')
    await until(() => js(child, 'document.querySelector(".dg-host")?.textContent.includes("tables")'), 'resource status')
    await js(child, `document.querySelector('.dg-side button').click()`)
    await until(() => js(child, '!document.querySelector(".dg-host")?.textContent.includes("tables")'), 'monitor cleanup')
    await js(
      child,
      `window.diagramExports={};window.saveAsBlob=URL.createObjectURL.bind(URL)
      URL.createObjectURL=blob=>{const url=window.saveAsBlob(blob);window.diagramExports[url]=blob;return url}
      const original=HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click=function(){
        if(this.download&&window.diagramExports[this.href])window.diagramExports[this.download.split('.').pop()]=window.diagramExports[this.href]
        else original.call(this)
      }; true`
    )
    for (const ext of ['json', 'svg', 'png', 'pdf', 'drawio', 'vsdx']) {
      await input('[aria-label="Export format"]', ext)
      await until(() => js(child, `window.diagramExports['${ext}']?.size>100`), 'export ' + ext)
    }
    assert.equal(await js(child, 'window.diagramExports.pdf.text().then(s=>s.startsWith("%PDF"))'), true)
    for (const ext of ['drawio', 'vsdx', 'json']) {
      await js(
        child,
        `(()=>{const input=document.querySelector('.dg input[type=file]'),transfer=new DataTransfer()
        transfer.items.add(new File([window.diagramExports['${ext}']],'Imported-${ext}.${ext}'))
        input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`
      )
      await until(
        async () =>
          await js(
            child,
            `window.api.diagram.list().then(a=>a.filter(x=>!x.shelf).length>=${3 + ['drawio', 'vsdx', 'json'].indexOf(ext)})`
          ),
        'import ' + ext
      )
      const next = await js(child, 'window.api.diagram.list().then(a=>window.api.diagram.read(a[0].id))')
      assert.equal(next.nodes.length, 3)
      assert.equal(next.edges.length, 2)
      assert.ok(!next.nodes.some((n) => n.link))
      await visible(child, '[data-diagram="' + next.id + '"]')
    }
    await click(child, '[data-dg-ai]')
    await click(child, '[data-gen=compose]')
    await click(child, '[data-run-gen]')
    await until(() => js(child, 'document.querySelector(".dg-host")?.textContent.includes("depends_on")'), 'Compose generation')
    const latest = await read()
    const other = await openWindow(win, { tabs: [{ type: 'diagram', title: latest.title, params: { path: 'test-design' } }] })
    try {
      await visible(other, '.dg-host .x6-node')
      await js(child, 'window.api.diagram.save(' + JSON.stringify({ ...latest, title: 'Concurrent edit' }) + ')')
      await click(other, '[data-shape=database]')
      await click(other, '[data-dg-save]')
      await click(other, '[data-recover]')
      await until(
        async () =>
          await js(
            other,
            'document.querySelector(".dg")?.dataset.diagram!=="test-design"&&document.querySelectorAll(".dg-host .x6-node").length===9'
          ),
        'save conflicted edits as copy'
      )
      assert.equal((await read()).title, 'Concurrent edit')
    } finally {
      other.destroy()
    }
    console.log('Electron passed: diagram tools, anchor drag, history restore, conflict recovery, Mermaid, ER metadata and file formats')
  } catch (e) {
    console.log(await js(child, 'document.body.innerText.slice(-900)'))
    await preview(child, 'diagram-fail')
    throw e
  } finally {
    child.destroy()
  }
}

async function verifyRemoteNginx(win, id) {
  const child = await openWindow(win, {tabs:[{type:'studio',title:'Nginx',params:{path:'nginx',title:id}}]})
  const {dialog} = require('electron')
  const original = dialog.showMessageBox
  let checked = false
  try {
    dialog.showMessageBox = async (parent, opts) => {
      checked = parent === child && opts?.detail?.split('\n').at(-1) === 'nginx -T'
      return {response: checked ? 1 : 0}
    }
    await click(child, '.studio[data-page=nginx] fieldset .action')
    await until(()=>js(child,'document.querySelector(".service-link")?.innerText.includes("api:8080")'), 'SSH Nginx route')
    assert.ok(checked)
    assert.ok(await js(child,'document.querySelector(".service-link").innerText.includes("app.internal /api")'))
    console.log('Electron passed: approved Nginx read via SSH with proxy and upstream resolution')
  } finally {
    dialog.showMessageBox = original
    child.destroy()
  }
}

async function verifyResources(win) {
  const server = require('node:http').createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fixture' || req.method !== 'GET') return res.writeHead(401).end()
    const params = new URL(req.url, 'http://localhost').searchParams
    const pageItems = ['auth', 'system'].map(name => ({ dataId: name + '.yaml', group: 'DEFAULT_GROUP' }))
    if (params.has('search')) return res.end(JSON.stringify({pageItems}))
    const name = params.get('dataId').split('.')[0]
    res.end('spring:\n  application:\n    name: ' + name + '-service\n  datasource:\n    username: shared\n    password: secret-fixture\n    url: jdbc:mysql://db.internal:3306/' + name)
  })
  server.listen(0,'127.0.0.1')
  await require('node:events').once(server,'listening')
  const base = { id:'', name:'Nacos · Demo', url:'http://127.0.0.1:' + server.address().port + '/nacos', api:'v1', project:'', environmentId:null, namespace:'', sshId:'' }
  const p = await js(win, 'window.api.resources.save(' + JSON.stringify(base) + ',"Bearer fixture",false)')
  const child = await openWindow(win)
  const call = (method, ...args) => js(child, 'window.api.resources.' + method + '(' + args.map(x=>JSON.stringify(x)).join(',') + ')')
  try {
    assert.equal(JSON.stringify(await call('profiles')).includes('Bearer'),false)
    await click(child,'[data-module=studio]')
    await click(child,'[data-studio-page=nacos]')
    await click(child,'.studio[data-page=nacos] fieldset .action')
    await visible(child,'.service-scroll .service-link')
    await js(child,'document.querySelectorAll(".service-link input").forEach(el=>el.click())')
    await click(child,'.studio fieldset .row:nth-child(2) button:last-child')
    await visible(child,'.service-preview')
    assert.deepEqual(await js(child,'[document.querySelectorAll(".service-group").length,document.querySelectorAll(".service-candidate").length]'),[1,2])
    if (process.env.WB_PREVIEW_DIR) {
      await preview(child,'service-import-zh')
      await js(child,"window.api.settings.update({locale:'en-US'})")
      await preview(child,'service-import-en')
      await js(child,"window.api.settings.update({locale:'zh-CN'})")
    }
    await click(child,'.service-preview .action')
    await visible(child,'.studio[data-page=resources] .service-link')
    const links = await call('links')
    assert.equal(links.length,2)
    const id = links[0].connectionId
    assert.equal(links[1].connectionId,id)
    assert.equal(JSON.stringify(links).includes('secret-fixture'),false)
    const batch={project:'',environmentId:null,groups:[{existingId:id,resources:links}]}
    assert.deepEqual(await call('import',batch),{ids:[id],created:0,added:0})
    const count=await js(child,'window.api.connections.list().then(x=>x.length)')
    await assert.rejects(call('import',{...batch,groups:[{resources:[{...links[0],username:'other'}]},{resources:[{...links[1],username:''}]}]}))
    assert.equal(await js(child,'window.api.connections.list().then(x=>x.length)'),count)
    await click(child,'.studio[data-page=resources] > .row button:nth-of-type(2)')
    await until(()=>js(child,'window.api.diagram.list().then(items=>items.length>0)'), 'dependency diagram')
    const graph = await js(child,'window.api.diagram.list().then(items=>window.api.diagram.read(items[0].id))')
    assert.equal(graph.nodes.length,5)
    assert.equal(graph.edges.length,4)
    assert.deepEqual(graph.nodes.filter(n=>n.link?.database).map(n=>n.link.database).sort(),['auth','system'])
    await js(child,'window.api.diagram.remove('+JSON.stringify(graph.id)+','+graph.revision+')')
    await call('unlink',links[0].id)
    assert.equal((await call('links')).length,1)
    await js(child,'window.api.connections.remove('+JSON.stringify(id)+')')
    assert.equal((await call('links')).length,0)
    console.log('Electron passed: Nacos group scan, shared instance, idempotent import, rollback and unlink')
  } catch (err) {
    console.error(await js(child,'document.body.innerText.slice(-850)'))
    throw err
  } finally {
    child.destroy()
    await js(win,'window.api.resources.remove('+JSON.stringify(p.id)+')')
    server.close()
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
  assert.equal(await js(empty, 'document.querySelector(".top-bar .ai-switch")'), null)
  await click(empty,'.app-rail [data-ai-toggle][data-configured=false]')
  await visible(empty,'.assistant-pane')
  await visible(empty,'[data-ai-toggle][aria-pressed=true]')
  await preview(empty,'ai-sidebar')
  assert.equal(await js(empty, '!!document.querySelector("[data-ai-json]")'), false)
  const composerHeight = () => js(empty, 'document.querySelector(".assistant-composer").offsetHeight')
  const initialHeight = await composerHeight()
  await js(empty, `(() => {
    const input = document.querySelector('.assistant-composer textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '{"example":42}')
    input.dispatchEvent(new Event('input', {bubbles:true}))
  })()`)
  await visible(empty, '[data-ai-json]')
  assert.equal(await composerHeight(), initialHeight)
  await preview(empty, 'ai-json')
  await click(empty, '[data-ai-json]')
  await until(() => js(empty, `document.querySelector('.studio textarea')?.value === '{"example":42}'`), 'open AI input in JSON tool')
  await js(empty,"window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))")
  await visible(empty,'[data-ai-toggle][aria-pressed=false]')
  assert.equal(await js(empty,'!!document.querySelector(".assistant-pane")'),false)
  await click(empty, '.search-launcher')
  await click(empty, '[data-command="a:ai"]')
  await visible(empty, '.assistant-pane')
  await click(empty, '[data-module=dashboard]')
  await click(empty, '.home .ai-action')
  await visible(empty, '[data-ai-toggle][aria-pressed=false]')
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
  await verifyResources(win)
  await verifyDiagrams(win,connectionId)
  await verifyShortEdges(win)
  await verifyCancelledEdge(win)
  await verifyPersonal(win)
  await verifySplitSql(win,connectionId)
  await verifyDbStudio(win, connectionId)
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
  await click(win, '[data-module=connections]')
  await js(win, "window.api.settings.update({locale:'zh-TW'})")
  await until(() => js(win, "document.querySelector('.management-bar')?.innerText.includes('新建連線')"), 'Traditional Chinese UI')
  assert.equal(await js(win, 'document.documentElement.lang'), 'zh-TW')
  await js(win, "window.api.settings.update({locale:'ja-JP'})")
  await until(() => js(win, "document.querySelector('.management-bar')?.innerText.includes('新しい接続')"), 'Japanese UI')
  assert.equal(await js(win, 'document.documentElement.lang'), 'ja-JP')
  await js(win, "window.api.settings.update({locale:'zh-CN'})")
  console.log('Electron passed: lazy loading, demo query, session ownership, 5000 rows, table cache and language switch')
}

const timer = setTimeout(() => app.exit(2), 95000)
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
