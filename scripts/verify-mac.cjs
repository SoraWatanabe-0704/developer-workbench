const { execFileSync, spawnSync } = require('node:child_process')
const path = require('node:path')

module.exports = function verifyMac({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin' || process.platform !== 'darwin') return
  const app = path.join(appOutDir, packager.appInfo.productFilename + '.app')
  const run = (tool, ...args) => execFileSync(tool, [...args, app], { stdio: 'inherit' })
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=1')
  const { identity } = packager.platformSpecificBuildOptions
  if (identity === '-') {
    console.log('Local macOS build. Not for distribution. Use npm run release:mac for Developer ID and notarization.')
    return
  }
  const details = spawnSync('/usr/bin/codesign', ['--display', '--verbose=4', app], { encoding: 'utf8' })
  const fields = details.stderr?.split('\n') || []
  if (
    details.status !== 0 ||
    !fields.includes('TeamIdentifier=' + identity) ||
    !fields.some((field) => field.startsWith('Authority=Developer ID Application:'))
  ) {
    throw Error('Expected a Developer ID Application signature for the configured Apple team.')
  }
  run('/usr/bin/xcrun', 'stapler', 'validate')
  run('/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=2')
}
