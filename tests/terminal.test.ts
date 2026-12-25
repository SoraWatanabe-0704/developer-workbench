import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cleanRecord, defaults, fileKind, oscPath, palette, profile, quoteSh, sampleMetrics } from '../src/shared/terminal'
import { classifyShellCommand } from '../src/shared/shellRisk'
import { integrationLine } from '../src/shared/terminalIntegration'
import { compileRules, highlights, mapCells } from '../src/renderer/src/terminal/highlights'
describe('terminal presentation', () => {
  it('isolates local, shared SSH and server overrides', () => {
    const settings = {
      terminalOptions: {
        profiles: {
          local: { ...defaults, theme: 'Nord' as const },
          ssh: { ...defaults, theme: 'Dracula' as const },
          test: { ...defaults, theme: 'Classic' as const }
        }
      }
    }
    expect(profile(settings).theme).toBe('Nord')
    expect(profile(settings, 'other').theme).toBe('Dracula')
    expect(profile(settings, 'test').theme).toBe('Classic')
    expect(palette({ ...profile(settings), mode: 'native' }, false).theme.background).toBe('#ffffff')
  })
  it('uses explicit metadata for Unix files', () => {
    expect(fileKind('a', 'drwxr-xr-x')).toBe('directory')
    expect(fileKind('a', '-rwxr-x---')).toBe('executable')
    expect(fileKind('.ssh', 'd---------')).toBe('restricted')
    expect(fileKind('a', 'lrwxrwxrwx')).toBe('link')
    expect(fileKind('a', 'lrwxrwxrwx', true)).toBe('broken')
    expect(fileKind('secret', '-rw-------')).toBe('file')
    expect(fileKind('test.zip')).toBe('archive')
    expect(fileKind('icon.svg')).toBe('media')
  })
  it('highlights ls output, status codes and user rules without modifying raw text', () => {
    const p = {
      ...defaults,
      rules: [
        { pattern: '(', color: '#010201' },
        { pattern: 'retry [0-9]+', color: '#abcdef' }
      ]
    }
    const c = palette(p, true),
      rules = compileRules(p)
    expect(rules).toHaveLength(1)
    const row = 'drwxr-xr-x@  2 user staff  64 Apr  1 12:28 中文 folder'
    const match = highlights(row, p, c, rules)[0]
    expect(row.slice(match.start, match.end)).toBe('中文 folder')
    expect(match.color).toBe(c.files.directory)
    expect(highlights(row, { ...p, paths: false, logs: false }, c, rules)).toEqual([])
    expect(highlights('ERROR HTTP/1.1 500 RETRY 2', p, c, rules).map((s) => s.color)).toEqual([c.theme.red, c.theme.red, '#abcdef'])
  })
  it('maps wide and surrogate characters to xterm cells', () => {
    const chars = ['中', '', '😎', '', 'a']
    expect(mapCells({ length: 5, getCell: (i: number) => ({ getWidth: () => (chars[i] ? 1 : 0), getChars: () => chars[i] }) } as never)).toEqual(
      { text: '中😎a', cells: [0, 2, 2, 4, 5] }
    )
  })
})
describe('shell integration', () => {
  it('accepts valid OSC paths, rejects controls and malformed escapes', () => {
    expect(oscPath('file://server/a%20b')).toBe('/a b')
    expect(oscPath('file:///a%0Ab')).toBe('')
    expect(oscPath('file:///a%')).toBe('')
    expect(oscPath('https://host')).toBe('')
    expect(quoteSh("a'b")).toBe("'a'\\''b'")
  })
  it('redacts common secrets and removes ANSI in the transcript', () => {
    expect(cleanRecord('\x1b[31mERROR\x1b[0m\nAPI_KEY=123\nfoo')).toBe('ERROR\n[redacted]\nfoo')
  })
  it('honors production policy and custom rules', () => {
    expect(classifyShellCommand('rm -rf /', { isProduction: true, denyHighRiskInProduction: true }).blocked).toBe(true)
    expect(classifyShellCommand('kill -9 15').requiresConfirm).toBe(true)
    expect(classifyShellCommand('deploy', { rules: [{ enabled: true, name: 'Deploy', id: '1', pattern: 'deploy' }] }).requiresConfirm).toBe(true)
  })
  it('parses metrics and ignores loopback', () => {
    expect(
      sampleMetrics('%Cpu(s):  4.0 us, 96.0 id\nMem:  8192 2048\nsda1 10G 3G 7G 30% /\n lo: 123 0 0 0 0 0 0 0 456\n eth0: 600 1 2 3 4 5 6 7 800')
    ).toEqual({ cpu: 4, ram: 25, disk: 30, rx: 600, tx: 800 })
  })
  for (const shell of ['/bin/bash', '/bin/zsh'])
    it.skipIf(!existsSync(shell))(shell + ' preserves exit status, reports cwd and installs hooks once', () => {
      for (const style of ['original', 'single', 'double'] as const) {
        const line = integrationLine(style, 'PROD')
        expect(line).not.toContain('\n')
        const prompt = shell.endsWith('zsh') ? 'print -P "$PROMPT"' : 'echo "$PS1"'
        const args = shell.endsWith('zsh') ? ['-f'] : ['--norc', '--noprofile']
        const text = execFileSync(shell, [...args, '-c', line + '; ' + line + '; false; __wb_prompt; ' + prompt], {
          encoding: 'utf8',
          env: { PATH: '/usr/bin:/bin', HOME: '/tmp' },
          cwd: '/tmp'
        })
        expect(text).toContain('\x1b]133;D;1\x07\x1b]7;file:///')
        expect(text.match(/133;B/g)).toHaveLength(1)
        if (style !== 'original') expect(text).toContain('[PROD]')
      }
    })
})
