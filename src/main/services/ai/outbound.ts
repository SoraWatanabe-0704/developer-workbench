import { redactText } from '../../../shared/redaction'
import { DEFAULT_SETTINGS, type RedactionSettings } from '../../../shared/types'

function contentRedactor(settings: RedactionSettings) {
  const secretRule = settings.rules?.find(r => r.enabled && r.id === 'secret')
  const mask = secretRule?.replacement || '[密钥]'
  const clean = (text: string): string => {
    const safe = secretRule ? text
      .replace(/((?:password|passwd|token|secret|api[_-]?key|authorization)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|(?:(?:Bearer|Basic)\s+)?[^\s,;}"']+)/gi, (_, prefix) => prefix + JSON.stringify(mask))
      .replace(/(:\/\/[^/\s:@]+:)[^@\s/]+@/g, (_, prefix) => prefix + mask + '@') : text
    return redactText(safe, settings).text
  }
  const visit = (value: unknown, depth = 0): unknown => {
    if (depth > 40) return '[嵌套过深]'
    if (typeof value === 'string') return clean(value)
    if (typeof value === 'number') {
      const masked = clean(String(value))
      return masked === String(value) ? value : masked
    }
    if (Array.isArray(value)) return value.map(v => visit(v, depth + 1))
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [
        key, secretRule && /(?:password|passwd|token|secret|api[_-]?key|authorization)$/i.test(key) ? mask : visit(v, depth + 1)
      ]))
    }
    return value
  }
  const content = (input: unknown): unknown => {
    if (typeof input !== 'string') return visit(input)
    if (/^\s*[\[{]/.test(input)) {
      let parsed: unknown
      try { parsed = JSON.parse(input) } catch { return clean(input) }
      return JSON.stringify(visit(parsed))
    }
    return clean(input)
  }
  return content
}

// Only sanitize a copy for the model. Never rewrite local tool arguments or authentication headers.
export function outboundMessages<T extends { role: string } | Record<string, unknown>>(
  messages: T[], settings: RedactionSettings = DEFAULT_SETTINGS.aiRedaction
): T[] {
  if (!settings.enabled) return messages
  const content = contentRedactor(settings)
  return messages.map(message => {
    const copy: Record<string, unknown> = { ...message }
    if ('content' in copy) copy.content = content(copy.content)
    if (Array.isArray(copy.tool_calls)) {
      copy.tool_calls = copy.tool_calls.map(call => ({
        ...call,
        function: { ...call.function, arguments: content(call.function.arguments) }
      }))
    }
    return copy as T
  })
}

// MCP tool documentation can include real example values. Preserve schema and tool identifiers.
export function outboundTools(tools: Record<string, unknown>[], settings: RedactionSettings = DEFAULT_SETTINGS.aiRedaction) {
  if (!settings.enabled) return tools
  const clean = contentRedactor(settings)
  const visit = (value: unknown, parent = ''): unknown => {
    if (Array.isArray(value)) return value.map(item => visit(item))
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      const documentation = parent !== 'properties' && ['description', 'title', 'example', 'examples', 'default'].includes(key)
      return [key, documentation ? clean(child) : visit(child, key)]
    }))
  }
  return tools.map(tool => visit(tool) as Record<string, unknown>)
}
