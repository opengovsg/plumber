import { describe, expect, it } from 'vitest'

import { trustedSiteOwnerEmailsSchema } from '../m365'

describe('trusted site owner emails', () => {
  it('parses a CSV into trimmed, lowercased emails', () => {
    expect(
      trustedSiteOwnerEmailsSchema.parse(' A@open.gov.sg, b@tech.gov.sg ,,'),
    ).toStrictEqual(new Set(['a@open.gov.sg', 'b@tech.gov.sg']))
  })

  it.each([undefined, '', ' , '])(
    'returns no emails for %j, so the app still boots',
    (csv) => {
      expect(trustedSiteOwnerEmailsSchema.parse(csv)).toStrictEqual(new Set())
    },
  )
})
