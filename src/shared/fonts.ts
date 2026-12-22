import { DEFAULT_SETTINGS, type AppSettings } from './types'

export const FONT_SCOPES = ['sql', 'redis', 'es', 'ssh', 'local', 'file', 'kafka', 'grid'] as const
export type FontScope = typeof FONT_SCOPES[number]
export interface FontProfile {
  size: number
  family: string
  weight: number
  /** Zero uses the renderer's natural line spacing. */
  lineHeight: number
  ligatures: boolean
}
export type FontProfiles = Partial<Record<FontScope, Partial<FontProfile>>>
export type FontSettings = Pick<AppSettings, 'editorFontFamily' | 'editorFontSize' | 'editorFontWeight' |
  'editorLineHeight' | 'editorLigatures' | 'fontProfiles' | 'presentationMode'>

export const MIN_SIZE = 10
export const MAX_SIZE = 32
export const PRESENTATION_BOOST = 4

export function clampFontSize(size: number): number {
  return Number.isFinite(size) ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size))) : DEFAULT_SETTINGS.editorFontSize
}

export function resolveFont(settings: FontSettings, scope?: FontScope): FontProfile {
  const override = scope ? settings.fontProfiles?.[scope] : undefined
  const weight = override?.weight ?? settings.editorFontWeight
  const height = override?.lineHeight ?? settings.editorLineHeight
  const family = override?.family || settings.editorFontFamily
  return {
    size: clampFontSize(override?.size ?? settings.editorFontSize) + (settings.presentationMode ? PRESENTATION_BOOST : 0),
    family: typeof family === 'string' && family.trim() ? family.trim() : DEFAULT_SETTINGS.editorFontFamily,
    weight: [300, 400, 500, 600, 700].includes(weight) ? weight : 400,
    lineHeight: Number.isFinite(height) && height >= 1 && height <= 2 ? height : 0,
    ligatures: scope !== 'ssh' && scope !== 'local' && scope !== 'grid' && (override?.ligatures ?? settings.editorLigatures) === true
  }
}

// Read and update the base size in the main process so consecutive shortcuts and windows compose.
export function adjustFont(settings: FontSettings, scope: FontScope, delta: -1 | 0 | 1): FontProfiles {
  if (!FONT_SCOPES.includes(scope) || ![-1, 0, 1].includes(delta)) throw new Error('Invalid font adjustment')
  const profiles = { ...settings.fontProfiles }
  const profile = { ...profiles[scope] }
  if (delta === 0) delete profile.size
  else profile.size = clampFontSize(clampFontSize(profile.size ?? settings.editorFontSize) + delta)
  if (Object.keys(profile).length) profiles[scope] = profile
  else delete profiles[scope]
  return profiles
}
