import type { DbDialect } from './connections'

export interface SchemaContext {
  text: string
  dialect: DbDialect
  tableCount: number
  semanticTableCount: number
  relationCount: number
  evidence?: { table: string; matches: string[]; rules: string[] }[]
  version?: number
}

export interface SemanticEnumValue {
  value: string
  label: string
}

export interface SemanticColumn {
  name: string
  /** 实时类型（只读展示，由元数据刷新） */
  dataType?: string
  /** 实时库注释（只读展示） */
  comment?: string
  businessName?: string
  description?: string
  synonyms?: string[]
  enums?: SemanticEnumValue[]
  unit?: string
  enabled?: boolean
}

export interface SemanticIndex {
  name: string
  columns: string[]
  unique?: boolean
  note?: string
  enabled?: boolean
}

export interface SemanticTable {
  name: string
  businessName?: string
  description?: string
  synonyms?: string[]
  grain?: string
  filters?: string
  comment?: string
  columns: SemanticColumn[]
  indexes: SemanticIndex[]
  enabled?: boolean
}

export interface SemanticRelation {
  id: string
  leftTable: string
  leftColumns: string[]
  rightTable: string
  rightColumns: string[]
  cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M'
  description?: string
  condition?: string
  enabled?: boolean
}

export interface SemanticGlossaryItem {
  term: string
  synonyms?: string[]
  table?: string
  column?: string
  definition: string
  enabled?: boolean
}

export interface SemanticModel {
  connectionId: string
  database?: string
  tables: SemanticTable[]
  relations: SemanticRelation[]
  glossary: SemanticGlossaryItem[]
  rules?: SemanticRule[]
  apiLinks?: SemanticApiLink[]
  updatedAt?: number
}

export interface SemanticRule {
  id: string
  table: string
  column: string
  kind: 'equals' | 'parameter' | 'null' | 'notNull'
  value: string
  label: string
  enabled?: boolean
}

export interface SemanticApiLink {
  requestId: string
  path: string
  table: string
  column: string
}

export interface SemanticRevision {
  version: number
  tables: number
  rules: number
  relations: number
}
