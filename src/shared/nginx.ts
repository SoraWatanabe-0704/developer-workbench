export type Route = { file: string; domain: string; location: string; target: string }
export function nginxOverview(input: string) {
  const files: string[] = []
  const routes: Route[] = []
  const pools = new Map<string, string[]>()
  const logs = new Set<string>()
  const parts = input.split(/^# configuration file (\/[^\r\n]+):\r?$/gm)
  for (let i = 1; i < parts.length; i += 2) {
    const file = parts[i]
    files.push(file)
    const stack: { type: string; name: string; domains: string[]; routes: Route[] }[] = []
    const tokens = parts[i + 1].match(/#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{};]|[^\s{};#"']+/g) || []
    let args: string[] = []
    for (const token of tokens) {
      if (token.startsWith('#')) continue
      if (token === '{') {
        const [type, ...names] = args
        const name = names.join(' ')
        stack.push({ type, name, domains: [], routes: [] })
        if (type === 'upstream') pools.set(name, [])
      } else if (token === '}') {
        const block = stack.pop()
        if (block?.type === 'server') for (const r of block.routes) r.domain = block.domains.join(' ') || '_'
      } else if (token === ';') {
        const [key, ...values] = args
        const val = values[0] || ''
        const server = stack.findLast((b) => b.type === 'server')
        const up = stack.findLast((b) => b.type === 'upstream')
        if (key === 'server_name' && server) server.domains.push(...values)
        if (key === 'server' && up) pools.get(up.name)?.push(val)
        if ((key === 'error_log' || key === 'access_log') && val.startsWith('/')) logs.add(val)
        if (['proxy_pass', 'grpc_pass', 'fastcgi_pass', 'uwsgi_pass'].includes(key)) {
          const route = {
            file,
            domain: '—',
            location: stack.findLast((b) => b.type === 'location')?.name || '/',
            target: val.replace(/\/\/[^/]+@/, '//•••@').split('?')[0]
          }
          routes.push(route)
          server?.routes.push(route)
        }
      } else {
        args.push(token.replace(/^["']|["']$/g, ''))
        continue
      }
      args = []
    }
  }
  return { files, routes, pools, logs: [...logs] }
}
export function remotePath(path: string) {
  if (!/^\/[A-Za-z0-9_.+/-]+$/.test(path) || path.split('/').includes('..')) throw Error('请使用不含特殊字符的绝对路径')
  return "'" + path + "'"
}
export function nginxCommand(binary: string, action: 'detect' | 'inspect' | 'check' | 'reload', config = '') {
  const cmd = (binary === 'nginx' ? 'nginx' : remotePath(binary)) + (config ? ' -c ' + remotePath(config) : '')
  switch (action) {
    case 'detect':
      return cmd + ' -V'
    case 'inspect':
      return cmd + ' -T'
    case 'check':
      return cmd + ' -t'
    case 'reload':
      return cmd + ' -t && ' + cmd + ' -s reload'
  }
}
