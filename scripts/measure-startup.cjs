// Run the built application with a disposable profile and real IPC, SQLite and Monaco.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app } = require('electron')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-measure-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const js = (win, source) => win.webContents.executeJavaScript(source)
async function until(check, name) {
  for (let n = 0; n < 1200; n++) {
    if (await check()) return
    await sleep(10)
  }
  throw new Error('Timed out waiting for ' + name)
}
const visible = (win, selector) =>
  until(() => js(win, '!!document.querySelector(' + JSON.stringify(selector) + ')'), selector)
async function click(win, selector) {
  await visible(win, selector)
  await js(win, 'document.querySelector(' + JSON.stringify(selector) + ').click()')
}

const resources = new Set()
app.on('session-created', (session) =>
  session.webRequest.onCompleted(({ url }) => {
    if (url.startsWith('file:') && url.endsWith('.js')) resources.add(url)
  })
)
const start = performance.now()
async function verify(win) {
  const metrics = {}
  async function sample(key) {
    // Allow dynamic imports to settle outside the timing window.
    await sleep(200)
    const files = [...resources]
    metrics[key + 'JsBytes'] = files.reduce((v, f) => v + fs.statSync(new URL(f)).size, 0)
    metrics[key + 'JsFiles'] = files.length
  }
  await visible(win, '.home-start')
  metrics.homeMs = Math.round(performance.now() - start)
  await sample('home')
  await click(win, '.dialog-surface button[title="关闭"]')
  const sqlStart = performance.now()
  await click(win, '.home-start button:first-child')
  await visible(win, '.monaco-editor .view-line')
  await click(win, '.sql-toolbar [data-variant="primary"]')
  await until(() => js(win, "document.querySelectorAll('.data-grid tbody tr').length===20"), 'query')
  metrics.queryMs = Math.round(performance.now() - sqlStart)
  await sample('sql')
  console.log(JSON.stringify(metrics))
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
app.once('quit', () => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 }))
require('../out/main/index.js')
