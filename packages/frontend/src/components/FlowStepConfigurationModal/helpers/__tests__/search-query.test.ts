import { describe, expect, it } from 'vitest'

import { getReportableSearchQuery } from '../search-query'

describe('getReportableSearchQuery', () => {
  it('keeps an ordinary step search', () => {
    expect(getReportableSearchQuery('  send whatsapp ')).toBe('send whatsapp')
  })

  it('caps the length at 50 characters', () => {
    expect(getReportableSearchQuery('a'.repeat(80))).toHaveLength(50)
  })

  it.each([
    ['an email', 'jane.tan@example.com'],
    ['an NRIC', 'S1234567D'],
    ['a phone number', 'call 91234567'],
    ['only spaces', '   '],
  ])('drops %s', (_label, query) => {
    expect(getReportableSearchQuery(query)).toBeUndefined()
  })
})
