// ------------------------------- API Client --------------------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export interface KeyValueItem {
  id: string
  key: string
  value: string
  enabled: boolean
  secret?: boolean
  description?: string
}

export type ApiAuthType = 'inherit' | 'none' | 'basic' | 'bearer' | 'apikey' | 'oauth2'

export interface ApiAuth {
  type: ApiAuthType
  username?: string
  password?: string
  token?: string
  apiKeyName?: string
  apiKeyValue?: string
  apiKeyIn?: 'header' | 'query'
  oauth2?: {
    grantType?: 'client_credentials' | 'authorization_code'
    tokenUrl?: string
    clientId?: string
    clientSecret?: string
    scope?: string
    accessToken?: string
  }
}

export type ApiBodyType = 'none' | 'json' | 'raw' | 'form-data' | 'urlencoded' | 'binary'

export interface ApiFormField extends KeyValueItem {
  kind?: 'text' | 'file'
  filePath?: string
}

export interface ApiBody {
  type: ApiBodyType
  raw?: string
  rawContentType?: string
  formData?: ApiFormField[]
  urlencoded?: KeyValueItem[]
  binaryFilePath?: string
}

export interface ApiScripts {
  preRequest?: string
  test?: string
}

export interface ApiRequestConfig {
  method: HttpMethod
  url: string
  params: KeyValueItem[]
  headers: KeyValueItem[]
  auth: ApiAuth
  body: ApiBody
  scripts: ApiScripts
  timeoutMs?: number
  followRedirects?: boolean
}

export interface ApiCollection {
  id: string
  name: string
  description: string
  variables: KeyValueItem[]
  auth: ApiAuth
  createdAt: number
  updatedAt: number
}

export interface ApiFolderData {
  description?: string
  auth?: ApiAuth
}

export interface ApiItem {
  id: string
  collectionId: string
  parentId: string | null
  type: 'folder' | 'request'
  name: string
  sortOrder: number
  data: ApiRequestConfig | ApiFolderData
  createdAt: number
  updatedAt: number
}

export interface ApiVarEnvironment {
  id: string
  name: string
  vars: KeyValueItem[]
  isProduction: boolean
  createdAt: number
  updatedAt: number
}

export interface ApiTestResult {
  name: string
  passed: boolean
  error?: string
  durationMs: number
}

export interface ApiSendResult {
  ok: boolean
  status: number
  statusText: string
  headers: { key: string; value: string }[]
  contentType: string
  bodyText: string
  bodyBase64?: string
  size: number
  durationMs: number
  truncated: boolean
  finalUrl: string
  method: string
  resolvedHeaders: { key: string; value: string }[]
  tests: ApiTestResult[]
  consoleLogs: string[]
  error?: string
  errorStack?: string
  variableChanges?: { scope: 'environment' | 'local' | 'globals'; key: string; value: string | null }[]
}

export interface ApiHistoryEntry {
  id: string
  ts: number
  collectionId: string | null
  requestId: string | null
  name: string
  method: string
  url: string
  status: number | null
  durationMs: number | null
  ok: boolean
  request: ApiRequestConfig
}

export interface ApiSendOptions {
  request: ApiRequestConfig
  /** 父级（Folder/Collection）认证，用于 inherit */
  inheritedAuth?: ApiAuth
  environmentId?: string | null
  collectionId?: string | null
  collectionVariables?: KeyValueItem[]
  requestId?: string | null
  recipeName?: string
}

// ------------------------------ API Runner / WS -----------------------------

export interface CollectionRunOptions {
  collectionId: string
  folderId?: string | null
  environmentId?: string | null
  stopOnFailure?: boolean
  delayMs?: number
  iterations?: number
}

export interface CollectionRunItemResult {
  itemId: string
  name: string
  method: string
  url: string
  status: number | null
  ok: boolean
  durationMs: number
  tests: ApiTestResult[]
  error?: string
}

export interface CollectionRunResult {
  collectionId: string
  total: number
  passed: number
  failed: number
  durationMs: number
  items: CollectionRunItemResult[]
}

export interface ApiStreamRequest {
  streamId: string
  request: ApiRequestConfig
  inheritedAuth?: ApiAuth
  environmentId?: string | null
  collectionVariables?: KeyValueItem[]
}

export interface ApiWsRequest {
  wsId: string
  url: string
  headers?: { key: string; value: string }[]
  protocols?: string[]
  environmentId?: string | null
}

export interface ApiStreamEvent {
  id: string
  type: 'open' | 'message' | 'close' | 'error'
  data?: string
  code?: number
  error?: string
}
