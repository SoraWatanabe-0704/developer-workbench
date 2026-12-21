import { useState } from 'react'
import { ArrowRight, Bot, CheckCircle2, Database, Layers, Rocket, Server, ShieldCheck, Sparkles, SquareTerminal, Upload } from 'lucide-react'
import { useApp } from '../store/appStore'
import { api, errMsg } from '../lib/utils'
import { Badge, Button, Modal, Spinner, cn } from './ui'

/** 首次启动引导：3 步完成从安装到第一条 SQL / API 请求的「啊哈时刻」 */
export function OnboardingWizard(): React.JSX.Element {
  const ready = useApp((s) => s.ready)
  const settings = useApp((s) => s.settings)
  const canPersistSession = useApp((s) => s.canPersistSession)
  const updateSettings = useApp((s) => s.updateSettings)
  const refreshConnections = useApp((s) => s.refreshConnections)
  const openTab = useApp((s) => s.openTab)
  const setActiveModule = useApp((s) => s.setActiveModule)
  const setSettingsPath = useApp((s) => s.setSettingsPath)
  const toast = useApp((s) => s.toast)
  const [dismissed, setDismissed] = useState(false)
  const [step, setStep] = useState(0)
  const [creatingDemo, setCreatingDemo] = useState(false)

  if (!ready || !canPersistSession || dismissed || settings.onboardingDone) return <></>

  const finish = async (): Promise<void> => {
    setDismissed(true)
    await updateSettings({ onboardingDone: true })
  }

  const createDemo = async (): Promise<void> => {
    setCreatingDemo(true)
    try {
      const conn = await api.app.createDemoDb()
      await refreshConnections()
      setDismissed(true)
      await updateSettings({ onboardingDone: true })
      openTab({
        type: 'sql',
        title: `SQL · ${conn.name}`,
        params: { connectionId: conn.id, sql: 'SELECT o.id, u.name AS customer, p.name AS product, o.quantity, o.total_amount, o.status, o.created_at\nFROM orders o\nJOIN users u ON u.id = o.user_id\nJOIN products p ON p.id = o.product_id\nORDER BY o.created_at DESC\nLIMIT 20;' },
        dedupeKey: `sql:${conn.id}:`
      })
      setActiveModule('database')
      toast('success', '示例数据库已创建，按 Ctrl/⌘ + Enter 执行示例 SQL 试试')
    } catch (e) {
      toast('error', '创建示例数据库失败：' + errMsg(e))
    } finally {
      setCreatingDemo(false)
    }
  }

  const features = [
    { icon: <Database size={16} />, title: '数据库管理', desc: 'MySQL / PostgreSQL / SQL Server / Oracle / SQLite，SQL 编辑、表结构、导入导出、ER 图与审计' },
    { icon: <SquareTerminal size={16} />, title: 'SSH / SFTP / 端口转发', desc: '多标签终端、分屏、命令片段、双栏文件管理与本地端口转发' },
    { icon: <Layers size={16} />, title: 'Redis / Elasticsearch', desc: 'Key 可视化、Slowlog / BigKey 分析、ES 索引管理与 DSL 控制台' },
    { icon: <Bot size={16} />, title: 'AI 助手（显式授权）', desc: '只在授权上下文后读取数据；写操作一律确认；发送前自动脱敏并统计 Token 用量' },
    { icon: <Server size={16} />, title: 'API 调试', desc: 'HTTP / WebSocket / SSE、Collection Runner、Cookie、代理、cURL 导入与 OpenAPI 互转' },
    { icon: <ShieldCheck size={16} />, title: '安全与审计', desc: '凭据系统级加密、SSH 指纹 TOFU、SQL / Redis / Shell 风险分级确认、操作日志' }
  ]

  return (
    <Modal
      open
      onClose={() => void finish()}
      title="欢迎使用 Developer Workbench"
      width={720}
      footer={
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-1.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className={cn('h-1.5 w-6 rounded-full', i === step ? 'bg-primary' : 'bg-muted')} />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="md" onClick={() => void finish()}>跳过引导</Button>
            {step > 0 && <Button variant="outline" size="md" onClick={() => setStep(step - 1)}>上一步</Button>}
            {step < 2 && (
              <Button variant="primary" size="md" icon={<ArrowRight size={14} />} onClick={() => setStep(step + 1)}>
                下一步
              </Button>
            )}
            {step === 2 && (
              <Button variant="primary" size="md" icon={<CheckCircle2 size={14} />} onClick={() => void finish()}>
                完成，开始使用
              </Button>
            )}
          </div>
        </div>
      }
    >
      {step === 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-panel p-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Rocket size={22} /></div>
            <div>
              <div className="text-[14px] font-semibold">一个窗口完成开发与运维的日常工具链</div>
              <div className="mt-1 text-[12px] leading-relaxed text-muted-foreground">本地优先、安全可控、AI 按需授权。所有凭据本地加密存储，所有写操作与危险命令经过确认并写入审计日志。</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {features.map((f) => (
              <div key={f.title} className="rounded-lg border border-border bg-card p-3">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                  <span className="text-primary">{f.icon}</span>
                  {f.title}
                </div>
                <div className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{f.desc}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div>
            <div className="text-[13.5px] font-semibold">快速开始：选择一种方式添加你的第一个连接</div>
            <div className="mt-1 text-[12px] text-muted-foreground">还没有数据库或服务器？可以用内置示例库先体验 SQL 编辑、结果网格与 AI 上下文授权。</div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <button className="flex flex-col items-start gap-2 rounded-xl border border-primary/50 bg-primary/5 p-3.5 text-left transition-colors hover:bg-primary/10 disabled:opacity-60" disabled={creatingDemo} onClick={() => void createDemo()}>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">{creatingDemo ? <Spinner size={14} /> : <Sparkles size={16} />}</span>
              <span className="text-[12.5px] font-semibold">创建示例 SQLite 数据库</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">自动生成 users / products / orders 示例表并打开 SQL 编辑器</span>
              <Badge color="green">推荐</Badge>
            </button>
            <button
              className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50"
              onClick={() => {
                void finish()
                setActiveModule('connections')
              }}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground/80"><Database size={16} /></span>
              <span className="text-[12.5px] font-semibold">新建连接</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite 或 SSH / Redis / ES</span>
            </button>
            <button
              className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/50"
              onClick={() => {
                void finish()
                setActiveModule('connections')
                toast('info', '在「连接管理 → 导出 / 导入」中可从 .env 文件或 JSON 批量导入连接')
              }}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground/80"><Upload size={16} /></span>
              <span className="text-[12.5px] font-semibold">从 .env 导入</span>
              <span className="text-[11.5px] leading-relaxed text-muted-foreground">解析 DATABASE_URL / REDIS_URL / MySQL / PG / ES 等环境变量</span>
            </button>
          </div>
          <div className="rounded-lg border border-dashed border-border p-3 text-[11.5px] leading-relaxed text-muted-foreground">
            提示：也可以随时在「连接管理 → 导出 / 导入」中从 Postman Collection / OpenAPI 导入 API 集合，或从 .env 批量导入连接。
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="text-[13.5px] font-semibold">配置 AI 模型（可选）</div>
          <div className="rounded-xl border border-border bg-panel p-4 text-[12px] leading-relaxed text-muted-foreground">
            <p>支持任意 OpenAI 兼容接口（OpenAI / DeepSeek / 通义千问 / Moonshot / 智谱等）以及本地 Ollama 模型。</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>AI <b className="text-foreground">不会自动读取</b>任何页面或数据库内容，只有你显式授权上下文后才会发送。</li>
              <li>发送前会按规则自动脱敏（手机号 / 邮箱 / 身份证号 / 密钥等），可在设置中自定义规则。</li>
              <li>可设置月度 Token 预算上限并查看用量与费用估算。</li>
              <li>即使不配置 AI，所有数据库 / SSH / Redis / ES / API 功能都可以正常使用。</li>
            </ul>
          </div>
          <div className="flex gap-2">
            <Button
              variant="primary"
              size="md"
              icon={<Bot size={14} />}
              onClick={() => {
                void finish()
                setActiveModule('settings')
                setSettingsPath('ai')
              }}
            >
              去配置 AI 模型
            </Button>
            <Button variant="outline" size="md" onClick={() => void finish()}>稍后再说</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
