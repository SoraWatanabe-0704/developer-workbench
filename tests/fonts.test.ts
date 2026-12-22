import { describe, expect, it } from 'vitest'
import { adjustFont, FONT_SCOPES, resolveFont } from '../src/shared/fonts'
import { DEFAULT_SETTINGS } from '../src/shared/types'

describe('Workspace fonts', () => {
  it('keeps an existing family and size when upgrading an old profile', () => {
    const old = { ...DEFAULT_SETTINGS, editorFontSize: 19, editorFontFamily: 'Menlo' }
    for (const key of FONT_SCOPES) {
      expect(resolveFont(old, key)).toEqual({ size: 19, family: 'Menlo', lineHeight: 0, weight: 400, ligatures: false })
    }
  })

  it('inherits individual fields, isolates modules and disables ligatures on fixed grids', () => {
    const settings = {
      ...DEFAULT_SETTINGS, editorFontWeight: 500, editorLigatures: true,
      fontProfiles: { sql: { family: 'Fira Code', size: 16, lineHeight: 1.6 }, ssh: { size: 21 }, redis: { ligatures: false } }
    }
    expect(resolveFont(settings, 'sql')).toEqual({ size: 16, family: 'Fira Code', weight: 500, lineHeight: 1.6, ligatures: true })
    expect(resolveFont(settings, 'local')).toMatchObject({ size: 13, ligatures: false })
    expect(resolveFont(settings, 'ssh')).toMatchObject({ size: 21, ligatures: false })
    expect(resolveFont(settings, 'grid').ligatures).toBe(false)
    expect(resolveFont(settings, 'redis').ligatures).toBe(false)
    expect(resolveFont(settings, 'es').ligatures).toBe(true)
    expect(resolveFont(settings, 'file').ligatures).toBe(true)
  })

  it('applies the presentation boost once and keeps the underlying settings intact', () => {
    const settings = { ...DEFAULT_SETTINGS, fontProfiles: { local: { size: 32 }, file: { size: 10 } }, presentationMode: true }
    expect(resolveFont(settings, 'local').size).toBe(36)
    expect(resolveFont(settings, 'file').size).toBe(14)
    expect(adjustFont(settings, 'file', 1).file?.size).toBe(11)
    expect(adjustFont(settings, 'file', -1).file?.size).toBe(10)
    expect(adjustFont(settings, 'local', 1).local?.size).toBe(32)
    expect(resolveFont({ ...settings, presentationMode: false }, 'file').size).toBe(10)
  })

  it('resets only the active size while preserving other customizations', () => {
    const settings = { ...DEFAULT_SETTINGS, fontProfiles: { grid: { size: 17, weight: 600 }, local: { size: 21 } } }
    expect(adjustFont(settings, 'grid', 0)).toEqual({ grid: { weight: 600 }, local: { size: 21 } })
    expect(adjustFont(settings, 'local', 0)).toEqual({ grid: { size: 17, weight: 600 } })
    expect(() => adjustFont(settings, 'unknown' as never, 1)).toThrow()
    expect(() => adjustFont(settings, 'sql', 5 as never)).toThrow()
  })
})
