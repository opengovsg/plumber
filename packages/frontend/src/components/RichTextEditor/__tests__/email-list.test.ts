import { describe, expect, it } from 'vitest'

import { separatePastedEmails } from '../utils'

describe('separatePastedEmails', () => {
  it('joins emails split by spaces, semicolons, commas and newlines', () => {
    expect(separatePastedEmails('a@b.com c@d.com;e@f.com,\ng@h.com')).toBe(
      'a@b.com, c@d.com, e@f.com, g@h.com',
    )
  })

  it('drops empty entries and surrounding whitespace', () => {
    expect(separatePastedEmails('  a@b.com ,, c@d.com ; ')).toBe(
      'a@b.com, c@d.com',
    )
  })
})
