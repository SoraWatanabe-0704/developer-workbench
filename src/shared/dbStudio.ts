import type { DbDialect, TableStructure } from './types'
import { dtoClass, generateDto, javaType } from './javaDto'
import { ident, literal, reference } from './sqlTools'

export const monitoring: Record<DbDialect, Record<string, string>> = {
  mysql: {
    sessionCount: 'SELECT COUNT(*) AS total FROM information_schema.processlist',
    sessions: 'SHOW FULL PROCESSLIST',
    locks: 'SELECT * FROM performance_schema.data_lock_waits',
    deadlocks: 'SHOW ENGINE INNODB STATUS',
    metrics:
      "SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Queries','Slow_queries','Uptime','Innodb_buffer_pool_reads','Innodb_row_lock_waits')",
    slow: 'SELECT DIGEST_TEXT, COUNT_STAR, AVG_TIMER_WAIT / 1000000000 AS avg_ms FROM performance_schema.events_statements_summary_by_digest ORDER BY AVG_TIMER_WAIT DESC LIMIT 100'
  },
  postgres: {
    sessionCount: 'SELECT COUNT(*) AS total FROM pg_stat_activity',
    sessions: 'SELECT pid, usename, datname, state, query_start, wait_event, query FROM pg_stat_activity',
    locks: 'SELECT pid, pg_blocking_pids(pid) AS blockers, query, wait_event FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0',
    deadlocks: 'SELECT datname, deadlocks, stats_reset FROM pg_stat_database ORDER BY deadlocks DESC',
    metrics: 'SELECT datname,numbackends,xact_commit,xact_rollback,blks_read,blks_hit,temp_bytes,deadlocks FROM pg_stat_database',
    slow: 'SELECT query, calls,mean_exec_time,total_exec_time FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 100'
  },
  sqlserver: {
    sessionCount: 'SELECT COUNT(*) AS total FROM sys.dm_exec_sessions',
    sessions: 'SELECT session_id,login_name,host_name,status,cpu_time,memory_usage FROM sys.dm_exec_sessions',
    locks: 'SELECT session_id,blocking_session_id,wait_type,wait_time,wait_resource FROM sys.dm_exec_requests WHERE blocking_session_id<>0',
    deadlocks: "SELECT instance_name,cntr_value FROM sys.dm_os_performance_counters WHERE counter_name LIKE 'Number of Deadlocks%'",
    metrics: 'SELECT * FROM sys.dm_os_sys_info',
    slow: 'SELECT TOP 100 t.text, s.execution_count, s.total_elapsed_time / 1000.0 / s.execution_count AS avg_ms FROM sys.dm_exec_query_stats s CROSS APPLY sys.dm_exec_sql_text(s.sql_handle) t ORDER BY avg_ms DESC'
  },
  oracle: {
    sessionCount: 'SELECT COUNT(*) AS total FROM v$session',
    sessions: 'SELECT sid,serial#,username,status,machine,sql_id FROM v$session',
    locks: 'SELECT sid,blocking_session,event,seconds_in_wait FROM v$session WHERE blocking_session IS NOT NULL',
    deadlocks: "SELECT name,value FROM v$sysstat WHERE LOWER(name) LIKE '%deadlock%'",
    metrics: 'SELECT metric_name,value,metric_unit FROM v$sysmetric',
    slow: 'SELECT sql_text,elapsed_time,executions FROM v$sql ORDER BY elapsed_time DESC FETCH FIRST 100 ROWS ONLY'
  },
  sqlite: {
    metrics:
      'SELECT (SELECT page_count FROM pragma_page_count) AS pages,(SELECT page_size FROM pragma_page_size) AS bytes_per_page,(SELECT freelist_count FROM pragma_freelist_count) AS free_pages',
    locks: 'SELECT * FROM pragma_busy_timeout'
  }
}
export function endSession(d: DbDialect, id: string) {
  if (!/^\d+$/.test(id)) throw Error('Invalid session ID')
  return d === 'mysql'
    ? 'KILL CONNECTION ' + id
    : d === 'postgres'
      ? 'SELECT pg_terminate_backend(' + id + ')'
      : d === 'sqlserver'
        ? 'KILL ' + id
        : ''
}

export function generate(st: TableStructure, mode: string, d: DbDialect, pack: string, template: string) {
  const name = dtoClass(st.table).slice(0, -3)
  const fields = st.columns.map((f) => {
    const j = javaType(f.dataType)
    const numeric = ['Integer', 'Long', 'Double', 'BigInteger', 'BigDecimal'].includes(j)
    return {
      ...f,
      goName: dtoClass(f.name).slice(0, -3),
      types: numeric
        ? [
            'number',
            j === 'Integer' || j === 'Long' ? 'int64' : 'float64',
            j === 'Integer' || j === 'Long' ? 'int' : 'float',
            j === 'Integer' ? 'Int' : j === 'Long' ? 'Long' : 'Double'
          ]
        : j === 'Boolean'
          ? ['boolean', 'bool', 'bool', 'Boolean']
          : ['string', 'string', 'str', 'String']
    }
  })
  const pkg = pack ? 'package ' + pack + ';\n\n' : ''
  const table = reference({ schema: st.schema, table: st.table }, d)
  const columns = fields.map((f) => ident(f.name, d)).join(', ')
  if (mode === 'TypeScript')
    return (
      'export interface ' +
      name +
      ' {\n' +
      fields.map((f) => '  ' + JSON.stringify(f.name) + ': ' + f.types[0] + (f.nullable ? ' | null' : '')).join('\n') +
      '\n}'
    )
  if (mode === 'Go')
    return (
      'type ' +
      name +
      ' struct {\n' +
      fields.map((f) => '  ' + f.goName + ' ' + (f.nullable ? '*' : '') + f.types[1] + ' `json:' + JSON.stringify(f.name) + '`').join('\n') +
      '\n}'
    )
  if (mode === 'Python')
    return (
      'from pydantic import BaseModel, Field\n\nclass ' +
      name +
      '(BaseModel):\n' +
      fields
        .map(
          (f) =>
            '    ' +
            f.goName.toLowerCase() +
            ': ' +
            f.types[2] +
            (f.nullable ? ' | None' : '') +
            ' = Field(alias=' +
            JSON.stringify(f.name) +
            ')'
        )
        .join('\n')
    )
  if (mode === 'Kotlin')
    return (
      'data class ' + name + '(\n' + fields.map((f) => '    val `' + f.name + '`: ' + f.types[3] + (f.nullable ? '?' : '')).join(',\n') + '\n)'
    )
  const full = (pack ? pack + '.' : '') + name
  if (mode === 'Mapper XML') {
    const xml = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
    return (
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE mapper PUBLIC "-//mybatis.org//DTD Mapper 3.0//EN" "https://mybatis.org/dtd/mybatis-3-mapper.dtd">\n<mapper namespace="' +
      xml(full) +
      'Mapper">\n  <select id="findAll" resultType="' +
      xml(full) +
      '">\n    SELECT ' +
      xml(columns) +
      ' FROM ' +
      xml(table) +
      '\n  </select>\n</mapper>'
    )
  }
  if (mode === 'Service')
    return (
      pkg +
      'import java.util.List;\nimport org.springframework.stereotype.Service;\n\n@Service\npublic class ' +
      name +
      'Service {\n    private final ' +
      name +
      'Mapper mapper;\n    public ' +
      name +
      'Service(' +
      name +
      'Mapper mapper) { this.mapper = mapper; }\n    public List<' +
      name +
      '> list() { return mapper.findAll(); }\n}'
    )
  if (mode === 'Plus Service')
    return (
      pkg +
      'import org.springframework.stereotype.Service;\nimport com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;\n\n@Service\npublic class ' +
      name +
      'Service extends ServiceImpl<' +
      name +
      'Mapper, ' +
      name +
      '> {}'
    )
  if (mode === 'Entity' || mode === 'Swagger VO' || mode === 'Plus Entity') {
    let n = 0
    const entity = mode === 'Entity',
      plus = mode === 'Plus Entity'
    const annotation = entity
      ? '@Entity\n@Table(name = ' + JSON.stringify(st.table) + ')\n'
      : plus
        ? '@TableName(' + JSON.stringify(st.table) + ')\n'
        : ''
    const imports = entity
      ? 'jakarta.persistence.*'
      : plus
        ? 'com.baomidou.mybatisplus.annotation.*'
        : 'io.swagger.v3.oas.annotations.media.Schema'
    return (
      pkg +
      'import ' +
      imports +
      ';\n' +
      generateDto(st, name + (mode === 'Swagger VO' ? 'VO' : ''), 'Lombok')
        .replace('public class ', annotation + 'public class ')
        .replace(/^    private .+;$/gm, (line) => {
          const col = fields[n++]
          const tag = entity
            ? (col.primaryKey ? '@Id\n    ' : '') + '@Column(name = ' + JSON.stringify(col.name) + ')'
            : plus
              ? (col.primaryKey ? '@TableId(' : '@TableField(') + JSON.stringify(col.name) + ')'
              : '@Schema(description = ' + JSON.stringify(col.comment || col.name) + ')'
          return '    ' + tag + '\n' + line
        })
    )
  }
  if (mode === 'MyBatis')
    return (
      pkg +
      'import org.apache.ibatis.annotations.Mapper;\nimport org.apache.ibatis.annotations.Select;\nimport java.util.List;\n\n@Mapper\npublic interface ' +
      name +
      'Mapper {\n    @Select(' +
      JSON.stringify('SELECT ' + columns + ' FROM ' + table) +
      ')\n    List<' +
      name +
      '> findAll();\n}'
    )
  if (mode === 'MyBatis-Plus')
    return (
      pkg +
      'import com.baomidou.mybatisplus.core.mapper.BaseMapper;\nimport org.apache.ibatis.annotations.Mapper;\n\n@Mapper\npublic interface ' +
      name +
      'Mapper extends BaseMapper<' +
      name +
      '> {}'
    )
  if (mode === 'Spring Boot')
    return (
      pkg +
      'import org.springframework.web.bind.annotation.*;\nimport java.util.List;\n\n@RestController\n@RequestMapping("/' +
      st.table +
      '")\npublic class ' +
      name +
      'Controller {\n    private final ' +
      name +
      'Mapper mapper;\n    public ' +
      name +
      'Controller(' +
      name +
      'Mapper mapper) { this.mapper = mapper; }\n    @GetMapping public List<' +
      name +
      '> list() { return mapper.findAll(); }\n}'
    )
  if (mode === 'Custom')
    return template
      .replaceAll('{table}', () => st.table)
      .replaceAll('{class}', () => name)
      .replaceAll('{columns}', () => columns)
      .replaceAll('{fields}', () => fields.map((f) => f.name + ': ' + f.types[0]).join('\n'))
  if (mode === 'SQL') {
    const pk = fields.filter((f) => f.primaryKey)
    const where = pk.map((f) => ident(f.name, d) + ' = :' + f.name).join(' AND ')
    const update = fields.filter((f) => !f.primaryKey).map((f) => ident(f.name, d) + ' = :' + f.name)
    return [
      'SELECT ' + columns + ' FROM ' + table + ';',
      'INSERT INTO ' + table + ' (' + columns + ') VALUES (' + fields.map((f) => ':' + f.name).join(', ') + ');',
      ...(where
        ? [
            ...(update.length ? ['UPDATE ' + table + ' SET ' + update.join(', ') + ' WHERE ' + where + ';'] : []),
            'DELETE FROM ' + table + ' WHERE ' + where + ';'
          ]
        : [])
    ].join('\n\n')
  }
  return pkg + generateDto(st, name + (mode === 'Lombok' ? 'DTO' : ''), mode === 'Lombok' ? 'Lombok' : mode === 'Record' ? 'Record' : 'JavaBean')
}
export function mock(st: TableStructure, d: DbDialect, count: number) {
  const fields = st.columns.filter((c) => !c.autoIncrement)
  if (!fields.length) throw Error('No writable columns')
  return Array.from({ length: Math.min(500, Math.max(1, count)) }, (_, i) => {
    const values = fields.map((f) => {
      const type = f.dataType.toLowerCase()
      if (/bool|bit/.test(type)) return i % 2 === 0
      if (/int|number|double|float|serial|numeric|decimal|real/.test(type)) return i + 1
      if (/date|time/.test(type)) return '2026-01-' + String(1 + (i % 28)).padStart(2, '0')
      if (/email/i.test(f.name)) return 'user' + (i + 1) + '@example.test'
      if (/uuid/.test(type)) return crypto.randomUUID()
      if (/json/.test(type)) return '{}'
      return ('test_' + (i + 1)).slice(0, Number(/\((\d+)\)/.exec(type)?.[1] || 50))
    })
    return (
      'INSERT INTO ' +
      reference({ schema: st.schema, table: st.table }, d) +
      ' (' +
      fields.map((f) => ident(f.name, d)).join(', ') +
      ') VALUES (' +
      values.map((v) => literal(v, d)).join(', ') +
      ');'
    )
  }).join('\n')
}

export function dictionary(tables: TableStructure[], format: string) {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const rows = dictionaryRows(tables)
  if (format === 'Markdown')
    return [rows[0], rows[0].map(() => '---'), ...rows.slice(1)]
      .map((r) => '| ' + r.map((s) => escape(s).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ') + ' |')
      .join('\n')
  return (
    '<!doctype html><html><meta charset="utf-8"><title>Data dictionary</title><style>body{font:14px sans-serif;margin:40px}td{border:1px solid #ccc;padding:6px}tr:first-child{background:#eceeff;font-weight:bold}</style><h1>Data dictionary</h1><table>' +
    rows.map((row) => '<tr>' + row.map((s) => '<td>' + escape(s) + '</td>').join('') + '</tr>').join('') +
    '</table></html>'
  )
}

export function dictionaryRows(tables: TableStructure[]) {
  const rows = [
    ['Table', 'Column', 'Type', 'Key', 'Nullable', 'Default', 'Comment', 'References'],
    ...tables.flatMap((t) =>
      t.columns.map((f) => [
        t.table,
        f.name,
        f.dataType,
        f.primaryKey ? 'PK' : '',
        String(f.nullable),
        f.defaultValue ?? '',
        f.comment || '',
        t.foreignKeys
          .filter((k) => k.columns.includes(f.name))
          .map((k) => k.refTable + '.' + k.refColumns.join(','))
          .join(', ')
      ])
    )
  ]
  return rows
}
