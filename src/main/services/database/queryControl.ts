/** One execution may own multiple statements, but only one checked-out handle at a time. */
export class QueryControl {
  cancelled = false
  interruptFailed = false
  private interrupt?: () => Promise<void>
  private pending?: Promise<void>

  check(): void {
    if (this.cancelled) throw new Error('查询已取消')
  }

  attach(interrupt: () => Promise<void>): void {
    this.check()
    this.interrupt = interrupt
  }

  async cancel(): Promise<void> {
    this.cancelled = true
    if (this.interrupt && !this.pending) {
      this.pending = this.interrupt().catch(error => {
        this.interruptFailed = true
        throw error
      })
    }
    await this.pending
  }

  // A late KILL must never reach the next borrower of the same pooled connection.
  async detach(): Promise<void> {
    this.interrupt = undefined
    await this.pending?.catch(() => undefined)
  }
}

export class QueryRegistry {
  private running = new Map<string, QueryControl>()

  async run<T>(owner: number, id: string, execute: (control: QueryControl) => Promise<T>): Promise<T> {
    const key = owner + ':' + id
    if (this.running.has(key)) throw new Error('查询标识重复')
    const control = new QueryControl()
    this.running.set(key, control)
    try {
      return await execute(control)
    } finally {
      this.running.delete(key)
    }
  }

  async cancel(owner: number, id: string): Promise<boolean> {
    const control = this.running.get(owner + ':' + id)
    if (!control) return false
    await control.cancel()
    return true
  }
}
