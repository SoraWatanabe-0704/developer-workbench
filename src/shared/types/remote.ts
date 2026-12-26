// ---------------------------------- SSH ------------------------------------

export interface SshSessionInfo {
  id: string
  connectionId: string
  host: string
  port: number
  username: string
  connectedAt: number
  status: 'connected' | 'disconnected' | 'error'
}

export interface TerminalCreateRequest {
  color?:boolean
  termId: string
  kind: 'ssh' | 'local'
  connectionId?: string
  shell?: string
  cwd?: string
  cols: number
  rows: number
}

export interface TerminalDataEvent {
  termId: string
  data: string
}

export interface TerminalExitEvent {
  termId: string
  exitCode: number | null
  signal?: string
}

// ---------------------------------- SFTP -----------------------------------

export interface SftpEntry {
  name: string
  path: string
  type: 'file' | 'directory' | 'symlink'
  size: number
  mtime: number | null
  mode: number | null
  permissions: string
}

export interface SftpListResult {
  path: string
  entries: SftpEntry[]
  parent: string | null
}

export interface TransferProgress {
  id: string
  connectionId: string
  direction: 'upload' | 'download'
  fileName: string
  localPath: string
  remotePath: string
  transferred: number
  total: number
  percent: number
  status: 'running' | 'done' | 'error' | 'cancelled'
  error?: string
}

export interface RemoteFileReadResult {
  path: string
  content: string
  size: number
  offset: number
  length: number
  truncated: boolean
  mtime: number | null
  binary: boolean
}

export interface RemoteFileWriteRequest {
  connectionId: string
  path: string
  content: string
  /** 期望的原始 mtime，用于外部变更检测（可选） */
  expectedMtime?: number | null
  force?: boolean
}

// ------------------------------ Port Forwarding -----------------------------

export type ForwardMode = 'local' | 'remote' | 'dynamic'
export interface PortForwardRule {
  mode: ForwardMode
  jumpIds: string[]
  autoStart: boolean
  reconnect: boolean
  notify: boolean
  id: string
  name: string
  connectionId: string
  localHost: string
  localPort: number
  remoteHost: string
  remotePort: number
}

export interface PortForwardStatus extends PortForwardRule {
  status: 'starting' | 'running' | 'stopped' | 'error' | 'retrying'
  uploaded: number
  downloaded: number
  uploadRate: number
  downloadRate: number
  retries: number
  retryAt?: number
  boundPort?: number
  startedAt?: number
  error?: string
  connections: number
}
