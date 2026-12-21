const fs = require('fs')
const path = require('path')

/**
 * electron-builder afterPack hook.
 * node-pty 的 macOS 预编译二进制依赖 spawn-helper 可执行权限；
 * 跨平台打包时该文件在 Linux 上可能丢失 +x，导致 PTY 初始化失败并回退到无交互终端。
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const productName = context.packager.appInfo.productFilename
  const unpacked = path.join(context.appOutDir, `${productName}.app`, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules')
  const nodePty = path.join(unpacked, 'node-pty')
  if (!fs.existsSync(nodePty)) return

  // macOS 使用 prebuilds/darwin-*，移除非目标平台的 build/Release，避免加载失败产生额外报错
  const buildDir = path.join(nodePty, 'build')
  if (fs.existsSync(buildDir)) fs.rmSync(buildDir, { recursive: true, force: true })

  for (const arch of ['arm64', 'x64']) {
    const helper = path.join(nodePty, 'prebuilds', `darwin-${arch}`, 'spawn-helper')
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755)
  }
}