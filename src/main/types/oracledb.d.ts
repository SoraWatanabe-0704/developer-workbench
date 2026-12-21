// oracledb 官方不随包提供类型声明（thin 模式仅使用少量 API）；这里提供最小声明
declare module 'oracledb' {
  namespace oracledb {
    interface Pool {
      getConnection(): Promise<Connection>
      close(drain?: boolean): Promise<void>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      [key: string]: any
    }
    interface Connection {
      execute(sql: string, binds?: unknown, opts?: Record<string, unknown>): Promise<{ metaData?: { name: string }[]; rows?: unknown[][] }>
      close(opts?: Record<string, unknown>): Promise<void>
      callTimeout?: number
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      [key: string]: any
    }
    type BindParameters = unknown
    const OUT_FORMAT_OBJECT: number
    const CLOB: number
    function createPool(config: Record<string, unknown>): Promise<Pool>
    function getConnection(config: Record<string, unknown>): Promise<Connection>
    const fetchAsString: unknown
    const thin: boolean
  }
  export default oracledb
}
