import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname } from 'path'

/**
 * 本地配置库（SQLite / better-sqlite3）
 * 保存：设置、连接（密文分离）、环境、AI 提供商、API 集合/环境、各类历史、操作日志、工作区布局。
 */
export class LocalDatabase {
  readonly db: Database.Database

  constructor(filePath: string) {
    if (filePath !== ':memory:') {
      mkdirSync(dirname(filePath), { recursive: true })
    }
    this.db = new Database(filePath)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS environments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        color TEXT NOT NULL,
        is_production INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '',
        environment_id TEXT,
        favorite INTEGER NOT NULL DEFAULT 0,
        remark TEXT NOT NULL DEFAULT '',
        config TEXT NOT NULL,
        secrets TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nacos_profiles (
        id TEXT PRIMARY KEY,
        profile TEXT NOT NULL,
        auth TEXT
      );

      CREATE TABLE IF NOT EXISTS resource_links (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        resource TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS resource_connection ON resource_links(connection_id);

      CREATE TABLE IF NOT EXISTS ssh_forwards (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        local_port INTEGER NOT NULL,
        remote_host TEXT NOT NULL,
        remote_port INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        temperature REAL NOT NULL DEFAULT 0.2,
        max_tokens INTEGER NOT NULL DEFAULT 4096,
        timeout_ms INTEGER NOT NULL DEFAULT 60000,
        secrets TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        variables TEXT NOT NULL DEFAULT '[]',
        auth TEXT NOT NULL DEFAULT '{"type":"none"}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_items (
        id TEXT PRIMARY KEY,
        collection_id TEXT NOT NULL,
        parent_id TEXT,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_api_items_collection ON api_items(collection_id);

      CREATE TABLE IF NOT EXISTS api_environments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        vars TEXT NOT NULL DEFAULT '[]',
        is_production INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_history (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        collection_id TEXT,
        request_id TEXT,
        name TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        status INTEGER,
        duration_ms INTEGER,
        ok INTEGER NOT NULL DEFAULT 0,
        request TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_api_history_ts ON api_history(ts DESC);

      CREATE TABLE IF NOT EXISTS semantic_models (
        connection_id TEXT NOT NULL,
        database_name TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, database_name)
      );

      CREATE TABLE IF NOT EXISTS semantic_revisions (
        connection_id TEXT NOT NULL,
        database_name TEXT NOT NULL,
        version INTEGER NOT NULL,
        model TEXT NOT NULL,
        PRIMARY KEY (connection_id, database_name, version)
      );

      CREATE TABLE IF NOT EXISTS sql_history (
        id TEXT PRIMARY KEY,
        connection_id TEXT,
        connection_name TEXT,
        sql TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'success',
        duration_ms INTEGER,
        rows_affected INTEGER,
        error TEXT,
        ai_generated INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sql_history_ts ON sql_history(created_at DESC);

      CREATE TABLE IF NOT EXISTS command_history (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        connection_id TEXT,
        command TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_command_history_ts ON command_history(created_at DESC);

      CREATE TABLE IF NOT EXISTS es_history (
        id TEXT PRIMARY KEY,
        connection_id TEXT,
        index_name TEXT,
        dsl TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS operation_logs (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        module TEXT NOT NULL,
        connection_id TEXT,
        connection_name TEXT,
        environment TEXT,
        action TEXT NOT NULL,
        target TEXT,
        result TEXT NOT NULL,
        detail TEXT,
        ai_generated INTEGER NOT NULL DEFAULT 0,
        user_confirmed INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_operation_logs_ts ON operation_logs(ts DESC);

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        layout TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS favorites (
        id TEXT PRIMARY KEY,
        module TEXT NOT NULL,
        connection_id TEXT,
        name TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_favorites_module ON favorites(module, created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_usage (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        provider_id TEXT,
        provider_name TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'chat',
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_ai_usage_ts ON ai_usage(ts DESC);

      CREATE TABLE IF NOT EXISTS ai_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        messages TEXT NOT NULL DEFAULT '[]',
        context TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_conversations_ts ON ai_conversations(updated_at DESC);

      CREATE TABLE IF NOT EXISTS prompt_templates (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        builtin INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL,
        input_hint TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'stdio',
        command TEXT NOT NULL DEFAULT '',
        args TEXT NOT NULL DEFAULT '[]',
        env TEXT NOT NULL DEFAULT '{}',
        url TEXT NOT NULL DEFAULT '',
        headers TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    this.ensureColumn('ssh_forwards', 'options', "TEXT NOT NULL DEFAULT '{}'")
    this.ensureColumn('ai_providers', 'input_price_per_1m', 'REAL NOT NULL DEFAULT 0')
    this.ensureColumn('ai_providers', 'output_price_per_1m', 'REAL NOT NULL DEFAULT 0')
  }

  /** 轻量迁移：给旧表补充新增列（已存在则跳过） */
  private ensureColumn(table: string, column: string, ddl: string): void {
    try {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
      if (!cols.some((c) => c.name === column)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
      }
    } catch {
      /* ignore */
    }
  }

  get<T = unknown>(sql: string, ...params: unknown[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  all<T = unknown>(sql: string, ...params: unknown[]): T[] {
    return this.db.prepare(sql).all(...params) as T[]
  }

  run(sql: string, ...params: unknown[]): Database.RunResult {
    return this.db.prepare(sql).run(...params)
  }

  close(): void {
    this.db.close()
  }
}