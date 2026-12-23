import fc from 'fast-check'
import jwt from 'jsonwebtoken'
import { describe, expect, it } from 'vitest'

import appConfig from '@/config/app'
import { parseAdminToken } from '@/helpers/auth'

const signAdminToken = (payload: Record<string, unknown>): string =>
  jwt.sign(payload, appConfig.adminJwtSecretKey, { expiresIn: 60 })

const emailArb = fc
  .tuple(
    fc.stringMatching(/^[a-z0-9]{1,20}$/),
    fc.constantFrom('open.gov.sg', 'tech.gov.sg', 'plumber.local'),
  )
  .map(([local, domain]) => `${local}@${domain}`)

const targetUserEmailArb = fc.oneof(
  emailArb,
  fc.constant(null),
  fc.constant(undefined),
)

describe(parseAdminToken, () => {
  it('returns the signed acting admin, whoever the target user is', () => {
    fc.assert(
      fc.property(emailArb, targetUserEmailArb, (adminEmail, userEmail) => {
        const result = parseAdminToken(
          signAdminToken({ userEmail, adminEmail }),
        )

        expect(result).toStrictEqual({ userEmail, adminEmail })
      }),
    )
  })

  it('returns a null acting admin for a token without one', () => {
    fc.assert(
      fc.property(targetUserEmailArb, (userEmail) => {
        const result = parseAdminToken(signAdminToken({ userEmail }))

        expect(result).toStrictEqual({ userEmail, adminEmail: null })
      }),
    )
  })

  it('rejects a token whose acting admin is not an email', () => {
    const invalidAdminEmailArb = fc.oneof(
      fc.constant(''),
      fc.constant(null),
      fc.integer(),
      fc.boolean(),
      fc.string().filter((value) => !value.includes('@')),
    )

    fc.assert(
      fc.property(
        invalidAdminEmailArb,
        targetUserEmailArb,
        (adminEmail, userEmail) => {
          expect(
            parseAdminToken(signAdminToken({ userEmail, adminEmail })),
          ).toBeNull()
        },
      ),
    )
  })
})
