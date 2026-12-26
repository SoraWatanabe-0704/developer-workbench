// Page keys also appear in saved tabs, search results and cross-module deep links.
export type Label = [string, string]
export const pages: Record<string, Label> = {
  tools: ['格式与转换', 'Converters'],
  compare: ['数据对比', 'Compare'],
  projects: ['我的项目', 'Projects'],
  clips: ['片段库', 'Snippets'],
  notes: ['开发笔记', 'Notes'],
  mock: ['Mock 服务', 'Mock server'],
  proxy: ['HTTP 调试代理', 'HTTP proxy'],
  scenarios: ['场景测试', 'Scenarios'],
  openapi: ['接口文档', 'OpenAPI'],
  es: ['ES 日志', 'ES logs'],
  redis: ['Redis 工具', 'Redis tools'],
  rabbit: ['RabbitMQ', 'RabbitMQ'],
  rocket: ['RocketMQ', 'RocketMQ'],
  logs: ['实时日志', 'Live logs'],
  monitor: ['服务器监控', 'Monitoring'],
  batch: ['批量 SSH', 'Batch SSH'],
  docker: ['Docker', 'Docker'],
  service: ['本地服务', 'Local services'],
  nginx: ['远程 Nginx', 'Remote Nginx'],
  resources: ['服务关联', 'Service links'],
  nacos: ['Nacos', 'Nacos'],
  git: ['本地 Git', 'Local Git'],
  tasks: ['后台任务', 'Tasks'],
  schedule: ['定时任务', 'Schedules'],
  backup: ['备份与更新', 'Recovery'],
  ai: ['模型与预算', 'AI routing'],
  diagram: ['绘图设计', 'Diagrams']
}

export const sections: { label: Label; ids: string[] }[] = [
  { label: ['工作空间', 'Workspace'], ids: ['tools', 'clips', 'projects', 'git'] },
  { label: ['调试与数据', 'Debug & data'], ids: ['mock', 'redis', 'rabbit'] },
  { label: ['服务与运维', 'Services & operations'], ids: ['logs', 'docker', 'nginx', 'nacos', 'resources', 'tasks'] }
]

const combined: Record<string, { label: Label; modes: string[] }> = {
  tools: { label: ['开发工具箱', 'Toolbox'], modes: ['tools', 'compare'] },
  clips: { label: ['片段与笔记', 'Snippets & notes'], modes: ['clips', 'notes'] },
  mock: { label: ['接口调试', 'API debugging'], modes: ['mock', 'proxy', 'scenarios', 'openapi'] },
  redis: { label: ['数据诊断', 'Data diagnostics'], modes: ['redis', 'es'] },
  rabbit: { label: ['消息队列', 'Message queues'], modes: ['rabbit', 'rocket'] },
  logs: { label: ['服务器运维', 'Server tools'], modes: ['logs', 'monitor', 'batch'] },
  docker: { label: ['容器与进程', 'Containers & processes'], modes: ['docker', 'service'] },
  tasks: { label: ['任务中心', 'Task center'], modes: ['tasks', 'schedule'] }
}
export const destinations: Record<string, string> = { ai: 'ai', backup: 'backup' }
export const roots = sections.flatMap((section) => section.ids)
const parents = new Map(roots.flatMap((id) => (combined[id]?.modes ?? [id]).map((page) => [page, id] as const)))
export const rootOf = (page: string) => parents.get(page) ?? page
export const modesFor = (page: string) => combined[rootOf(page)]?.modes ?? [page]
export const rootLabel = (page: string) => combined[rootOf(page)]?.label ?? pages[page] ?? pages.tools

const aliases: Record<string, string> = {
  diagram: 'visio draw.io',
  compare: 'diff 对比 差异',
  notes: 'markdown',
  ai: 'token 预算 budget',
  backup: 'update snapshot 快照',
  es: 'elasticsearch',
  logs: 'ssh tail',
  monitor: 'ssh',
  resources: '依赖 拓扑 topology',
  service: 'process',
  mock: 'http',
  scenarios: 'http',
  openapi: 'swagger'
}

export function searchStudio(query: string, translate: (...label: Label) => string) {
  const q = query.trim().toLowerCase()
  const matches = (...values: string[]) => values.join(' ').toLowerCase().includes(q)
  return Object.keys(pages).filter((key) => {
    const label = pages[key]
    const group = rootLabel(key)
    return (
      matches(key, ...label, translate(...label), aliases[key] || '') || (rootOf(key) === key && matches(...group, translate(...group)))
    )
  })
}
