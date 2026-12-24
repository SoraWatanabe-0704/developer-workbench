import { app, BrowserWindow, Menu } from 'electron'
import { join } from 'path'
import { writeFileSync, mkdirSync } from 'fs'
import { createAppContext, type AppContext } from './appContext'
import { registerIpc } from './ipc'
import { createAppWindow, focusExistingWindow } from './windowManager'

let ctx: AppContext | null = null

/**
 * 自动化冒烟验证钩子（仅环境变量 WORKBENCH_SMOKE_DIR 触发，正常使用不会进入）：
 * - 截主窗口图 + 基础 DOM 信息写入 smoke.json / smoke.png
 * - WORKBENCH_SMOKE_MULTI=1 时额外通过渲染进程 API 打开第二个窗口（携带标签页载荷），
 *   等待其完成后收集所有窗口信息写入 smoke-multi.json / smoke-multi.png
 */
function attachSmoke(win: BrowserWindow): void {
  if (!process.env.WORKBENCH_SMOKE_DIR) return
  const dir = process.env.WORKBENCH_SMOKE_DIR as string
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        mkdirSync(dir, { recursive: true })
        const image = await win.webContents.capturePage()
        writeFileSync(join(dir, 'smoke.png'), image.toPNG())
        const info = (await win.webContents.executeJavaScript(
          `(() => ({ title: document.title, bodyText: document.body.innerText.slice(0, 600), hasApp: !!document.querySelector('#root')?.children.length }))()`
        )) as { title: string; bodyText: string; hasApp: boolean }
        writeFileSync(join(dir, 'smoke.json'), JSON.stringify({ ok: info.hasApp, ...info, time: Date.now() }, null, 2))

        if (process.env.WORKBENCH_SMOKE_MULTI === '1') {
          const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
          const before = BrowserWindow.getAllWindows().length

          // 路径 A（真实 UI 交互）：右键点击主窗口第一个标签 → 点击菜单「移到新窗口」
          const uiJs = [
            '(async () => {',
            '  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
            "  const tab = document.querySelector('.tab-item');",
            "  if (!tab) return { ok: false, reason: 'no tab' };",
            "  const title = (tab.querySelector('.tab-title')?.textContent || '').trim();",
            '  const r = tab.getBoundingClientRect();',
            "  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom - 4 }));",
            '  await sleep(300);',
            "  const item = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('移到新窗口'));",
            "  if (!item) return { ok: false, reason: 'menu item not found' };",
            '  item.click();',
            '  await sleep(500);',
            "  return { ok: true, movedTitle: title };",
            '})()'
          ].join('\n')
          const uiRes = (await win.webContents.executeJavaScript(uiJs)) as { ok: boolean; movedTitle?: string; reason?: string }

          // 路径 B（API）：渲染进程直接调用 window.api.win.newWindow，携带「设置」标签页载荷
          const SECOND_TAB = { type: 'settings', title: '设置', params: { path: 'ai' } }
          await sleep(1200)
          await win.webContents.executeJavaScript('window.api.win.newWindow(' + JSON.stringify({ tabs: [SECOND_TAB], activeIndex: 0 }) + ')')

          // 等待两个新窗口出现并完成首屏渲染
          const waitUntil = Date.now() + 8000
          while (Date.now() < waitUntil && BrowserWindow.getAllWindows().length < before + 2) await sleep(100)
          await sleep(2600)

          const all = BrowserWindow.getAllWindows()
          const windows: { id: number; isPrimary: boolean; title: string; tabs: string[]; bodyText: string; hasApp: boolean }[] = []
          for (const w of all) {
            try {
              const js = [
                '(() => ({',
                '  title: document.title,',
                "  hasApp: !!document.querySelector('#root')?.children.length,",
                "  tabs: Array.from(document.querySelectorAll('.tab-item .tab-title')).map((el) => (el.textContent || '').trim()),",
                '  bodyText: document.body.innerText.slice(0, 600)',
                '}))()'
              ].join('\n')
              const r = (await w.webContents.executeJavaScript(js)) as { title: string; hasApp: boolean; tabs: string[]; bodyText: string }
              windows.push({ id: w.id, isPrimary: w.id === win.id, ...r })
            } catch (e) {
              windows.push({ id: w.id, isPrimary: w.id === win.id, title: 'ERR', hasApp: false, tabs: [], bodyText: String(e) })
            }
          }
          // 截一张“移到新窗口”后的窗口图（优先截非主窗口、非设置页的窗口）
          const movedWin = all.find((w) => w.id !== win.id && !w.webContents.getURL().includes('%22settings%22'))
          if (movedWin) {
            try {
              writeFileSync(join(dir, 'smoke-multi.png'), (await movedWin.webContents.capturePage()).toPNG())
            } catch {
              /* ignore */
            }
          }
          const primaryInfo = windows.find((x) => x.isPrimary)
          const movedInfo = windows.find((x) => !x.isPrimary && x.tabs.includes(uiRes.movedTitle || '__NO_TAB__'))
          const settingsInfo = windows.find((x) => !x.isPrimary && x.tabs.includes('设置'))
          const multi = {
            ok:
              uiRes.ok &&
              windows.length === before + 2 &&
              !!primaryInfo &&
              primaryInfo.hasApp &&
              (primaryInfo.tabs.length === 0 || !primaryInfo.tabs.includes(uiRes.movedTitle || '__NO_TAB__')) &&
              !!movedInfo &&
              movedInfo.hasApp &&
              movedInfo.bodyText.length > 0 &&
              !!settingsInfo &&
              settingsInfo.hasApp &&
              settingsInfo.bodyText.includes('AI 模型'),
            windowCount: windows.length,
            uiMoveResult: uiRes,
            primaryTabsAfterMove: primaryInfo?.tabs ?? [],
            movedWindowTabs: movedInfo?.tabs ?? [],
            settingsWindowTabs: settingsInfo?.tabs ?? [],
            windows,
            time: Date.now()
          }
          writeFileSync(join(dir, 'smoke-multi.json'), JSON.stringify(multi, null, 2))
        }
      } catch (e) {
        try {
          writeFileSync(join(process.env.WORKBENCH_SMOKE_DIR as string, 'smoke-error.txt'), String(e))
        } catch {
          /* ignore */
        }
      } finally {
        setTimeout(() => app.quit(), 300)
      }
    }, Number(process.env.WORKBENCH_SMOKE_WAIT || 3500))
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    focusExistingWindow()
  })

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    const userData = app.getPath('userData')
    ctx = createAppContext(userData)
    registerIpc(ctx)
    const mainWindow = createAppWindow(ctx, { primary: true })
    mainWindow.webContents.once('did-finish-load', () => ctx?.portForward.startSaved())
    attachSmoke(mainWindow)

    app.on('activate', () => {
      if (!ctx) return
      if (BrowserWindow.getAllWindows().length === 0) {
        // macOS 点击 Dock 重新打开：创建窗口后不要立刻 show()，
        // 等渲染进程首屏就绪（window:rendererReady）后由 windowManager 显示，避免先闪空白/加载页
        createAppWindow(ctx, { primary: true })
      } else {
        focusExistingWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    void ctx?.dispose()
  })
}