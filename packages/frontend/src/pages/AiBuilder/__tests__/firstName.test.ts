import { describe, expect, it } from 'vitest'

import { getFirstNameFromEmail } from '../helpers'

describe('getFirstNameFromEmail', () => {
  it.each([
    ['jerol@open.gov.sg', 'Jerol'],
    ['jerol.yeo@open.gov.sg', 'Jerol'],
    ['mei_ling+test@agency.gov.sg', 'Mei'],
    ['alex99@agency.gov.sg', 'Alex'],
  ])('uses the first word of %s', (email, expected) => {
    expect(getFirstNameFromEmail(email)).toBe(expected)
  })

  it.each(['support@agency.gov.sg', 'a@agency.gov.sg', '', null, undefined])(
    'gives no name for %s',
    (email) => {
      expect(getFirstNameFromEmail(email)).toBeNull()
    },
  )
})
