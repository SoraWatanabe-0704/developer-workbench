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
