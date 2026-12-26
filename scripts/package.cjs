const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')

// npm's Electron install and electron-builder can use different mirrors/cache keys.
function cachedMacRuntime(arch) {
  const folder = path.join(os.homedir(), 'Library', 'Caches', 'electron')
  const filename = 'electron-v' + require('electron/package.json').version + '-darwin-' + arch + '.zip'
  const expected = require('electron/checksums.json')[filename]
  if (!expected || !fs.existsSync(folder)) return
  for (const dir of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const zip = path.join(folder, dir.name, filename)
    if (!fs.existsSync(zip)) continue
    if (createHash('sha256').update(fs.readFileSync(zip)).digest('hex') === expected) return zip
  }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  if (process.platform === 'darwin' && !args.some((a) => ['--linux', '-l', '--win', '-w'].includes(a))) {
    const architectures = args.filter((a) => ['--arm64', '--x64', '--universal'].includes(a))
    if (architectures.length < 2 && !args.includes('--universal') && !args.some((a) => a.includes('electronDist'))) {
      const zip = cachedMacRuntime(architectures[0]?.slice(2) || process.arch)
      if (zip) args.push('--config.electronDist=' + zip)
    }
    if (!args.some((a) => a.includes('directories.output'))) args.push('--config.directories.output=release/local')
    args.push('--publish', 'never')
  }
  execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), ...args], { stdio: 'inherit' })
}

module.exports = { cachedMacRuntime }
