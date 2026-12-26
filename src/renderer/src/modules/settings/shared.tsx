import { cn } from '../../lib/utils'

export function SectionTitle({ title, desc }: { title: string; desc?: string }): React.JSX.Element {
  return (
    <div className="mb-4">
      <h2 className="text-[17px] font-semibold">{title}</h2>
      {desc && <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{desc}</p>}
    </div>
  )
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }): React.JSX.Element {
  return <div className={cn('rounded-xl border border-border bg-card p-4', className)}>{children}</div>
}
