import { describe, expect, it } from 'vitest'

import { emailSchema } from '../email-schema'

describe('emailSchema', () => {
  it.each([
    'e&l-bca@smrt.com.sg',
    "o'brien@open.gov.sg",
    "user!#$%&'*+/=?^_`{|}~name@example.com",
    'user+tag@example.com',
    `${'a'.repeat(100)}@example.com`,
  ])('accepts %s', (email) => {
    expect(emailSchema.safeParse(email).success).toBe(true)
  })

  it.each([
    'not-an-email',
    'user@localhost',
    'a..b@example.com',
    '.a@example.com',
    'a.@example.com',
    'a@-example.com',
    'a@example.c',
    ' a@example.com',
    `${'a'.repeat(250)}@example.com`,
  ])('rejects %s', (email) => {
    expect(emailSchema.safeParse(email).success).toBe(false)
  })
})
