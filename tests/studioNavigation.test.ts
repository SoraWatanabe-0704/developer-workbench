import { describe, expect, it } from 'vitest'
import { destinations, modesFor, pages, rootOf, roots, searchStudio } from '../src/renderer/src/studio/navigation'

describe('developer center navigation', () => {
  it('keeps each legacy page reachable through exactly one group or external destination', () => {
    expect(roots).toHaveLength(13)
    const leaves = roots.flatMap(modesFor)
    expect([...leaves, ...Object.keys(destinations), 'diagram'].sort()).toEqual(Object.keys(pages).sort())
    for (const root of roots) {
      expect(modesFor(root)[0]).toBe(root)
      for (const mode of modesFor(root)) {
        expect(rootOf(mode)).toBe(root)
        expect(modesFor(mode)).toEqual(modesFor(root))
      }
    }
    expect(destinations).toEqual({ ai: 'ai', backup: 'backup' })
  })
  it('finds every old label and supported alias, including tools moved to settings', () => {
    const find = (q: string) => searchStudio(q, (cn) => cn)
    for (const [key, labels] of Object.entries(pages)) {
      for (const label of labels) expect(find(label)).toContain(key)
    }
    expect(find('  Diff ')).toEqual(['compare'])
    expect(find('Markdown')).toEqual(['notes'])
    expect(find('快照')).toEqual(['backup'])
    expect(find('Visio')).toEqual(['diagram'])
    expect(find('任务中心')).toEqual(['tasks'])
    expect(find('接口调试')).toEqual(['mock'])
    expect(find('nonexistent tool')).toEqual([])
  })
})
