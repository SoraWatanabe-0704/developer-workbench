import { describe, expect, it } from 'vitest'
import { notesForDraft, sqlDraft } from '../src/renderer/src/lib/aiReview'

describe('AI review', () => {
  it('keeps SQL outside the selection, including repeated statements and whitespace', () => {
    const sql = 'SELECT 1;\n  SELECT 1;\nSELECT 3;'
    expect(sqlDraft(sql, 'SELECT 1;', 'SELECT 2;', { start: 10, end: 22 })).toBe('SELECT 1;\n  SELECT 2;\nSELECT 3;')
    expect(sqlDraft(sql, 'SELECT 3;', 'SELECT 4;')).toBe('SELECT 1;\n  SELECT 1;\nSELECT 4;')
  })
  it('never replaces an entire editor when the target is ambiguous or no longer present', () => {
    expect(sqlDraft('a; a;', 'a;', 'b;')).toBeNull()
    expect(sqlDraft('a;', 'b;', 'c;')).toBeNull()
    expect(sqlDraft('a;', 'a;', '')).toBeNull()
  })
  it('does not repeat the draft or strip unrelated examples', () => {
    const example = '```sql\nSELECT 2\n```'
    expect(notesForDraft('```sql\nSELECT 1\n```\nNotes\n' + example, 'SELECT 1')).toBe('Notes\n' + example)
    expect(notesForDraft(example)).toBe(example)
  })
})
