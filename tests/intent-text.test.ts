import { describe, expect, test } from 'bun:test'
import { HEADLINE_MAX, intentHeadline } from '../src/web/intent-text'

describe('intentHeadline', () => {
  test('keeps a short intent as written', () => {
    expect(intentHeadline('Add a dark theme')).toBe('Add a dark theme')
    expect(intentHeadline('')).toBe('')
  })
  test('is the title of a ticket, with or without its line breaks', () => {
    expect(intentHeadline('Make "Create an account" visible **Problem** Every call to action…')).toBe('Make "Create an account" visible')
    expect(intentHeadline('\n# Show the **total** first\n\n## Problem\nIt is last.')).toBe('Show the total first')
    expect(intentHeadline('Show the total ## Problem It is last.')).toBe('Show the total')
  })
  test('keeps bold words inside a title', () => {
    expect(intentHeadline('Make the **total** bold')).toBe('Make the total bold')
  })
  test('cuts a long one at a word', () => {
    const line = intentHeadline('word '.repeat(200))
    expect(line.length).toBeLessThanOrEqual(HEADLINE_MAX + 1)
    expect(line).toEndWith('word…')
    expect(intentHeadline('x'.repeat(500)).length).toBeLessThanOrEqual(HEADLINE_MAX + 1)
  })
})
