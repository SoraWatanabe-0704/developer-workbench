import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'

const { releaseOptions, verifyWindows } = require('../scripts/release.cjs')
const { Packager, Platform } = require('electron-builder')
const defaults = parse(readFileSync('electron-builder.yml', 'utf8'))

describe('desktop signing profiles', () => {
  it.each(['mac', 'win'])('validates the merged %s release configuration without signing or uploading', async (target) => {
    const { config } = releaseOptions(target, {
      APPLE_TEAM_ID: 'ABCDE12345',
      APPLE_KEYCHAIN_PROFILE: 'fixture',
      WIN_CSC_SUBJECT_NAME: 'Fixture Publisher'
    })
    const platform = target === 'mac' ? Platform.MAC : Platform.WINDOWS
    const packager = new Packager({ targets: platform.createTarget(), config, publish: 'never' })
    await packager.validateConfig()
    expect(packager.config.forceCodeSigning).toBe(true)
    expect(packager.config.directories.output).toBe('release/signed')
    if (target === 'mac') {
      expect(packager.config.mac).toMatchObject({ identity: 'ABCDE12345', notarize: true, hardenedRuntime: true })
    } else {
      expect(packager.config.win.signtoolOptions).toMatchObject({
        certificateSubjectName: 'Fixture Publisher',
        signingHashAlgorithms: ['sha256']
      })
    }
  })

  it('signs local macOS bundles and reserves notarization for Developer ID builds', () => {
    expect(defaults.mac).toMatchObject({ identity: '-', hardenedRuntime: true, strictVerify: true, notarize: false })
    const { config, credentials } = releaseOptions('mac', { APPLE_TEAM_ID: 'ABCDE12345', APPLE_KEYCHAIN_PROFILE: 'workbench' })
    expect(config.forceCodeSigning).toBe(true)
    expect(config.mac).toMatchObject({ identity: 'ABCDE12345', notarize: true })
    expect(config.dmg).toEqual({ sign: true, writeUpdateInfo: false })
    expect(credentials.keychainProfile).toBe('workbench')
    expect(config.mac.entitlements).toBe(config.mac.entitlementsInherit)
    const plist = readFileSync(config.mac.entitlements, 'utf8')
    expect(plist).toContain('com.apple.security.cs.allow-jit')
    expect(plist).not.toMatch(/disable-library-validation|allow-unsigned-executable-memory|get-task-allow/)
  })

  it('refuses missing, partial and ad-hoc release credentials', () => {
    expect(() => releaseOptions('mac', {})).toThrow('APPLE_TEAM_ID')
    expect(() => releaseOptions('mac', { APPLE_TEAM_ID: '-' })).toThrow('APPLE_TEAM_ID')
    expect(() => releaseOptions('mac', { APPLE_TEAM_ID: 'ABCDE12345' })).toThrow('APPLE_KEYCHAIN_PROFILE')
    expect(() => releaseOptions('mac', { APPLE_TEAM_ID: 'ABCDE12345', APPLE_API_KEY: 'missing.p8' })).toThrow()
    expect(() => releaseOptions('win', {})).toThrow('WIN_CSC')
    expect(() => releaseOptions('win', { WIN_CSC_LINK: 'test.pfx', ELECTRON_BUILDER_OFFLINE: 'true' })).toThrow('timestamp')
  })

  it('keeps private credentials out of serialized build configuration', () => {
    const { config } = releaseOptions('mac', {
      APPLE_TEAM_ID: 'ABCDE12345',
      APPLE_ID: 'test@example.invalid',
      APPLE_APP_SPECIFIC_PASSWORD: 'fixture-password'
    })
    expect(JSON.stringify(config)).not.toContain('fixture-password')
    expect(defaults.win.signtoolOptions.signingHashAlgorithms).toEqual(['sha256'])
    expect(defaults.win.signtoolOptions.rfc3161TimeStampServer).toBeTruthy()
    const store = releaseOptions('win', { WIN_CSC_SUBJECT_NAME: 'Fixture Publisher' })
    expect(store.config.win.signtoolOptions.certificateSubjectName).toBe('Fixture Publisher')
    const pfx = releaseOptions('win', { WIN_CSC_LINK: 'test.pfx', WIN_CSC_KEY_PASSWORD: 'fixture-secret' })
    expect(pfx.config.forceCodeSigning).toBe(true)
    expect(JSON.stringify(pfx)).not.toContain('fixture-secret')
  })

  it.runIf(process.platform === 'win32')('rejects unsigned files through Windows Authenticode', () => {
    expect(() => verifyWindows('scripts/release.cjs')).toThrow(/Missing or invalid Authenticode/)
  })
})
