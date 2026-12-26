// ----------------------------------- MCP ------------------------------------

export interface McpServerConfig {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface McpServerInput {
  id?: string
  name: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  enabled?: boolean
}

export interface McpToolInfo {
  serverId: string
  serverName: string
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpCallResult {
  ok: boolean
  content?: unknown
  error?: string
  durationMs?: number
}

// ---------------------------------- MCP -------------------------------------

export interface McpToolCallRequest {
  serverId: string
  name: string
  args: Record<string, unknown>
}
