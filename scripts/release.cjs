const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { build, Platform } = require('electron-builder')
const { notarize, validateAuthorizationArgs } = require('@electron/notarize')
const { cachedMacRuntime } = require('./package.cjs')

function releaseOptions(target, env) {
  const common = { forceCodeSigning: true, directories: { output: 'release/signed' } }
  if (target === 'mac') {
    if (!/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID || ''))
      throw Error('Set APPLE_TEAM_ID for the Developer ID Application certificate.')
    // Match the authentication method electron-builder uses to notarize the app.
    const credentials =
      env.APPLE_ID || env.APPLE_APP_SPECIFIC_PASSWORD
        ? { appleId: env.APPLE_ID, appleIdPassword: env.APPLE_APP_SPECIFIC_PASSWORD, teamId: env.APPLE_TEAM_ID }
        : env.APPLE_API_KEY || env.APPLE_API_KEY_ID || env.APPLE_API_ISSUER
          ? { appleApiKey: env.APPLE_API_KEY, appleApiKeyId: env.APPLE_API_KEY_ID, appleApiIssuer: env.APPLE_API_ISSUER }
          : { keychainProfile: env.APPLE_KEYCHAIN_PROFILE, keychain: env.APPLE_KEYCHAIN }
    if (!Object.values(credentials).some(Boolean))
      throw Error('Configure APPLE_KEYCHAIN_PROFILE or Apple notarization credentials.')
    validateAuthorizationArgs(credentials)
    return {
      credentials,
      config: {
        ...common,
        mac: {
          identity: env.APPLE_TEAM_ID,
          entitlements: 'build/distribution-mac.plist',
          entitlementsInherit: 'build/distribution-mac.plist',
          notarize: true
        },
        // Stapling changes DMG bytes. Keep the notarized app ZIP as the update artifact.
        dmg: { sign: true, writeUpdateInfo: false }
      }
    }
  }
  if (target !== 'win') throw Error('Expected mac or win')
  if (env.ELECTRON_BUILDER_OFFLINE === 'true') throw Error('A timestamp server is required for Windows releases.')
  const subject = env.WIN_CSC_SUBJECT_NAME?.trim()
  if (!subject && !env.WIN_CSC_LINK && !env.CSC_LINK)
    throw Error('Configure WIN_CSC_SUBJECT_NAME or WIN_CSC_LINK for Authenticode.')
  return { config: { ...common, win: { signtoolOptions: subject ? { certificateSubjectName: subject } : {} } } }
}

function verifyWindows(file) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$signature = Get-AuthenticodeSignature -LiteralPath $env:WB_VERIFY_FILE',
    "if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate) { throw 'Missing or invalid Authenticode signature or timestamp' }",
    '$signature.SignerCertificate.Thumbprint'
  ].join('\n')
  const thumbprint = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, WB_VERIFY_FILE: path.resolve(file) }
  }).trim()
  if (!thumbprint) throw Error('No Windows signer found')
  return thumbprint
}

async function release(target) {
  const mac = target === 'mac'
  if (process.platform !== (mac ? 'darwin' : 'win32')) throw Error('Run this command on ' + (mac ? 'macOS' : 'Windows') + '.')
  const { config, credentials } = releaseOptions(target, process.env)
  let signer
  if (mac) {
    if (!process.env.CSC_LINK) {
      const identities = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
      if (
        !identities
          .split('\n')
          .some((line) => line.includes('"Developer ID Application:') && line.includes('(' + config.mac.identity + ')'))
      ) {
        throw Error(
          'No Developer ID Application certificate and private key for APPLE_TEAM_ID. Install them in Keychain or supply CSC_LINK.'
        )
      }
    }
    const zip = cachedMacRuntime(process.arch)
    if (zip) config.electronDist = zip
  } else {
    config.afterSign = ({ appOutDir, packager }) => {
      signer = verifyWindows(path.join(appOutDir, packager.appInfo.productFilename + '.exe'))
    }
  }
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { stdio: 'inherit' })
  const targets = mac ? Platform.MAC.createTarget(['dmg', 'zip']) : Platform.WINDOWS.createTarget('nsis')
  const artifacts = await build({ targets, config, publish: 'never' })
  if (mac) {
    const disk = artifacts.find((file) => file.endsWith('.dmg'))
    if (!disk || !artifacts.some((file) => file.endsWith('.zip'))) throw Error('Missing DMG or ZIP')
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', disk], { stdio: 'inherit' })
    await notarize({ appPath: path.resolve(disk), ...credentials })
    execFileSync('/usr/bin/xcrun', ['stapler', 'validate', disk], { stdio: 'inherit' })
  } else {
    const installer = artifacts.find((file) => file.endsWith('-setup.exe'))
    if (!installer || !signer || verifyWindows(installer) !== signer)
      throw Error('Installer and application signatures do not match.')
  }
  console.log('Verified release in release/signed/')
}

if (require.main === module) {
  release(process.argv[2]).catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
module.exports = { releaseOptions, verifyWindows }
