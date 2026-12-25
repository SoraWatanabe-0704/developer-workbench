import type { AppSettings, Environment } from './types'
export const themes = {
  auto: [],
  WorkbenchDark: ['#12141b', '#e2e8f0', '#f87171', '#4ade80', '#fbbf24', '#60a5fa', '#c084fc', '#22d3ee'],
  WorkbenchLight: ['#ffffff', '#162037', '#bf2532', '#157341', '#935600', '#2853bf', '#803fbc', '#087284'],
  Dracula: ['#282a36', '#f8f8f2', '#ff5555', '#50fa7b', '#f1fa8c', '#829aff', '#ff79c6', '#8be9fd'],
  OneDark: ['#282c34', '#abb2bf', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2'],
  SolarizedDark: ['#002b36', '#93a1a1', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198'],
  Nord: ['#2e3440', '#eceff4', '#ea8191', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0'],
  TokyoNight: ['#1a1b26', '#c0caf5', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff'],
  Monokai: ['#272822', '#f8f8f2', '#ff6188', '#a9dc76', '#ffd866', '#78dce8', '#ab9df2', '#66d9ef'],
  Classic: ['#060c07', '#81ee8a', '#ff7777', '#68ff76', '#dfed7a', '#71baf9', '#da91fe', '#59eee1']
} as const
export const fileKinds = ['directory', 'file', 'executable', 'link', 'broken', 'archive', 'media', 'hidden', 'config', 'restricted'] as const
export type FileKind = (typeof fileKinds)[number]
export interface TerminalProfile {
  mode: 'native' | 'standard' | 'deep'
  theme: keyof typeof themes
  cursor: 'block' | 'underline' | 'bar'
  scrollback: number
  colors: Partial<Record<FileKind, string>>
  rules: { pattern: string; color: string }[]
  logs: boolean
  links: boolean
  autoCopy: boolean
  autoReconnect: boolean
  prompt: 'original' | 'single' | 'double'
  suggestions: boolean
  paths: boolean
  showStatus: boolean
  notifySeconds: number
}
export const defaults: TerminalProfile = {
  mode: 'standard',
  theme: 'auto',
  cursor: 'block',
  scrollback: 5000,
  colors: {},
  rules: [],
  logs: true,
  links: true,
  autoCopy: false,
  autoReconnect: false,
  prompt: 'original',
  suggestions: true,
  paths: true,
  showStatus: true,
  notifySeconds: 30
}
export interface TerminalOptions {
  shell?: string
  cwd?: string
  profiles?: Record<string, TerminalProfile>
  projects?: Record<string, { shell: string; cwd: string }>
}
export function profile(settings: Pick<AppSettings, 'terminalOptions'>, id?: string): TerminalProfile {
  const p = settings.terminalOptions?.profiles
  const resolved = { ...defaults, ...((id && p?.[id]) || p?.[id ? 'ssh' : 'local']) }
  resolved.scrollback = Math.max(500, Math.min(50000, Math.trunc(resolved.scrollback) || 5000))
  return resolved
}
export function palette(p: TerminalProfile, dark: boolean) {
  const name = p.mode === 'native' ? 'auto' : p.theme
  const [background, foreground, red, green, yellow, blue, magenta, cyan] =
    (name !== 'auto' && themes[name]) || themes[dark ? 'WorkbenchDark' : 'WorkbenchLight']
  const light = background === '#ffffff'
  const muted = light ? '#667085' : '#8993a6'
  const files: Record<FileKind, string> = {
    directory: blue,
    file: foreground,
    executable: green,
    link: cyan,
    broken: red,
    archive: yellow,
    media: magenta,
    hidden: muted,
    config: yellow,
    restricted: muted,
    ...(p.mode === 'native' ? {} : p.colors)
  }
  return {
    files,
    muted,
    theme: {
      background,
      foreground,
      cursor: blue,
      selectionBackground: blue + '52',
      black: light ? '#101828' : '#172033',
      white: light ? '#566070' : '#e2e8f0',
      red,
      green,
      blue,
      yellow,
      magenta,
      cyan,
      brightBlack: muted,
      brightRed: red,
      brightGreen: green,
      brightBlue: blue,
      brightYellow: yellow,
      brightMagenta: magenta,
      brightCyan: cyan,
      brightWhite: light ? '#101828' : '#ffffff'
    }
  }
}
export function environmentBadge(env?: Environment) {
  const prod = !!env && (env.isProduction || env.type === 'production')
  const [code, color] = prod
    ? ['PROD', '#ef4444']
    : env?.type === 'development'
      ? ['DEV', '#16a34a']
      : env?.type === 'testing'
        ? ['TEST', '#3b82f6']
        : env?.type === 'staging'
          ? ['UAT', '#f97316']
          : [env?.name || '', env?.color || '#8993a6']
  return { prod, code, color }
}
export function fileKind(name: string, mode?: string, broken = false): FileKind {
  if (broken) return 'broken'
  if (mode?.startsWith('l') || name.endsWith('@')) return 'link'
  if (mode && /^.[-]{9}/.test(mode)) return 'restricted'
  if (mode?.startsWith('d') || name.endsWith('/')) return 'directory'
  if ((mode && /[xst]/.test(mode.slice(1))) || name.endsWith('*')) return 'executable'
  if (name.startsWith('.')) return 'hidden'
  if (/\.(?:tar|gz|xz|bz2|jar|7z|zip|rar|tgz)$/i.test(name)) return 'archive'
  if (/\.(?:webp|png|jpg|jpeg|gif|svg|mp[34]|mov|wav)$/i.test(name)) return 'media'
  if (/\.(?:conf|json|ini|env|toml|xml|properties|ya?ml)$/i.test(name)) return 'config'
  return 'file'
}
export const quoteSh = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
export function safePath(s: string) {
  return !!s && s.length <= 4096 && !/[\x00-\x1f\x7f-\x9f]/.test(s)
}
export function oscPath(value: string) {
  try {
    if (!/^file:\/\/[^/]*\//i.test(value)) return ''
    const path = decodeURIComponent(value.replace(/^file:\/\/[^/]*/i, ''))
    return safePath(path) ? path.replace(/^\/([a-zA-Z]:\/)/, '$1') : ''
  } catch {
    return ''
  }
}
export function cleanOutput(s: string) {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
}
export function sensitive(line: string) {
  return /password|passwd|passphrase|authorization|private.key|token|cookie|api[-_]?key|secret|(?:^|\s)-p\S+|:\/\/\S+:\S+@|密[码钥]/i.test(line)
}
export function cleanRecord(s: string) {
  return cleanOutput(s)
    .split('\n')
    .map((l) => (sensitive(l) ? '[redacted]' : l))
    .join('\n')
}
export const defaultInspection = 'uptime; free -m; df -h /; systemctl --failed --no-pager'
export const monitorCommand = 'LC_ALL=C; export LC_ALL; top -bn1 | head -5; free -m; df -h /; cat /proc/net/dev'
export function sampleMetrics(text: string) {
  const mem = text.match(/Mem:\s+(\d+)\s+(\d+)/)
  const idle = text.match(/([\d.]+)\s*id\b/)
  const disk = text.match(/(\d+)%\s+\/\s*$/m)
  let rx = 0,
    tx = 0
  for (const m of text.matchAll(/^\s*(?!lo:)[\w.-]+:\s*(\d+)(?:\s+\d+){7}\s+(\d+)/gm)) {
    rx += +m[1]
    tx += +m[2]
  }
  return {
    cpu: idle ? Math.round(100 - Number(idle[1])) : null,
    ram: mem && +mem[1] ? Math.round((+mem[2] * 100) / +mem[1]) : null,
    disk: disk ? +disk[1] : null,
    rx,
    tx
  }
}
