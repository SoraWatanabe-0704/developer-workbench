import type { RedactionRule, RedactionSettings } from './types'

export interface SensitiveMatch {
  ruleId: string
  ruleName: string
  start: number
  end: number
  text: string
  replacement: string
}

function compileRule(rule: RedactionRule): RegExp | null {
  if (!rule.enabled || !rule.pattern) return null
  try {
    return new RegExp(rule.pattern, 'g')
  } catch {
    return null
  }
}

/** 在文本中查找敏感信息匹配（按规则顺序优先，跳过重叠区域） */
export function findSensitive(text: string, rules: RedactionRule[]): SensitiveMatch[] {
  if (!text) return []
  const all: SensitiveMatch[] = []
  for (const rule of rules) {
    const re = compileRule(rule)
    if (!re) continue
    let m: RegExpExecArray | null
    let guard = 0
    while ((m = re.exec(text)) !== null) {
      if (++guard > 50000) {
        // Never send an unscanned suffix when a rule exceeds the match budget.
        return [{ ruleId: rule.id, ruleName: rule.name, start: 0, end: text.length, text, replacement: '[已遮盖]' }]
      }
      if (m[0].length === 0) {
        re.lastIndex++
        continue
      }
      all.push({
        ruleId: rule.id,
        ruleName: rule.name,
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        replacement: rule.replacement || `[${rule.name}]`
      })
    }
  }
  // 按起始位置排序；同位置时更长匹配优先
  all.sort((a, b) => a.start - b.start || b.end - a.end)
  const chosen: SensitiveMatch[] = []
  let lastEnd = -1
  for (const m of all) {
    if (m.start >= lastEnd) {
      chosen.push(m)
      lastEnd = m.end
    } else if (m.end > lastEnd) {
      // Overlapping rules can cover different parts of the same credential.
      const previous = chosen[chosen.length - 1]
      previous.end = m.end
      previous.text = text.slice(previous.start, m.end)
      lastEnd = m.end
    }
  }
  return chosen
}

export interface RedactResult {
  text: string
  matches: SensitiveMatch[]
  count: number
}

/** 对文本应用启用的脱敏规则 */
export function redactText(text: string, settings: RedactionSettings | undefined): RedactResult {
  if (!text || !settings?.enabled) return { text, matches: [], count: 0 }
  const matches = findSensitive(text, settings.rules ?? [])
  if (matches.length === 0) return { text, matches: [], count: 0 }
  let out = ''
  let cur = 0
  for (const m of matches) {
    out += text.slice(cur, m.start) + m.replacement
    cur = m.end
  }
  out += text.slice(cur)
  return { text: out, matches, count: matches.length }
}

/** 批量脱敏（逐条返回统计） */
export function redactMany(texts: string[], settings: RedactionSettings | undefined): { texts: string[]; count: number } {
  let count = 0
  const out = texts.map((t) => {
    const r = redactText(t, settings)
    count += r.count
    return r.text
  })
  return { texts: out, count }
}
