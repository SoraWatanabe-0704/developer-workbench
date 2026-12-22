import { expect, it } from 'vitest'
import { dtoClass, dtoMetadata, generateDto, javaType, validClass } from '../src/shared/javaDto'
import type { TableStructure } from '../src/shared/types'

const table: TableStructure = {
  table: 'ORDER_ITEMS', database: 'private', indexes: [], foreignKeys: [], ddl: 'sensitive', comment: 'internal',
  columns: [
    ['item_id', 'bigint unsigned'], ['itemId', 'UUID'], ['class', 'varchar(20)'], ['total', 'decimal(20,4)'],
    ['created_at', 'timestamp with time zone'], ['3rd', 'tinyint(1)'], ['标签', 'text'], ['备注', 'text']
  ].map(([name, dataType], ordinal) => ({
    name, dataType, nullable: ordinal > 0, defaultValue: 'sensitive', primaryKey: !ordinal, autoIncrement: false, ordinal
  }))
}

it('generates JavaBean accessors with legal, unique names and precise types', () => {
  expect(dtoClass(table.table)).toBe('OrderItemsDTO')
  const java = generateDto(table, 'OrderItemsDTO', 'JavaBean')
  for (const field of ['BigInteger itemId', 'UUID itemId2', 'String classValue', 'BigDecimal total',
    'OffsetDateTime createdAt', 'Boolean field3rd', 'String 标签', 'String 备注']) {
    expect(java).toContain('private ' + field + ';')
  }
  expect(java).toContain('import java.time.OffsetDateTime;')
  expect(java).toContain('public UUID getItemId2()')
  expect(java).toContain('public void setClassValue(String classValue)')
  expect(dtoClass('订单明细')).toBe('订单明细DTO')
  expect(validClass('订单明细DTO')).toBe(true)
  expect(validClass('class')).toBe(false)
  expect(() => generateDto(table, 'Bad name', 'JavaBean')).toThrow()
})

it('supports records, Lombok, common database types and arrays', () => {
  const record = generateDto(table, 'OrderDTO', 'Record')
  expect(record).toContain('public record OrderDTO(')
  expect(record).not.toContain('private ')
  const lombok = generateDto(table, 'OrderDTO', 'Lombok')
  expect(lombok).toContain('import lombok.Data;')
  expect(lombok).toContain('@Data')
  expect(lombok).not.toContain('getItemId')
  expect(['int8[]', 'bytea', 'number(20,3)', 'datetime2', 'date', 'jsonb'].map(javaType))
    .toEqual(['Long[]', 'byte[]', 'BigDecimal', 'LocalDateTime', 'LocalDate', 'String'])
})

it('excludes DDL, defaults, database names and comments from the model input', () => {
  expect(dtoMetadata(table, 'ItemDTO', 'Record')).toEqual({
    table: table.table, className: 'ItemDTO', style: 'Record',
    columns: table.columns.map(c => ({ name: c.name, dataType: c.dataType, nullable: c.nullable }))
  })
})
