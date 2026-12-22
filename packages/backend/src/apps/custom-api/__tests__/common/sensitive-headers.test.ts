import { describe, expect, it } from 'vitest'

import {
  getStaticSensitiveHeaderKeys,
  hasStepVariable,
  isSensitiveHeaderName,
} from '../../common/sensitive-headers'

const STEP_TOKEN =
  'Bearer {{step.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.token}}'

describe('sensitive custom API headers', () => {
  it.each([
    'Authorization',
    'authorization',
    'AUTHORIZATION',
    ' Proxy-Authorization ',
    'X-API-Key',
    'api-key',
    'X-Auth-Token',
  ])('treats %s as sensitive', (key) => {
    expect(isSensitiveHeaderName(key)).toBe(true)
  })

  it.each(['Content-Type', 'Accept', 'X-Request-Id', 'Cookie', 'Token'])(
    'does not treat %s as sensitive',
    (key) => {
      expect(isSensitiveHeaderName(key)).toBe(false)
    },
  )

  it('detects step variables in header values', () => {
    expect(hasStepVariable(STEP_TOKEN)).toBe(true)
    expect(hasStepVariable('Bearer sk-live-123')).toBe(false)
    expect(hasStepVariable('{{not-a-step-var}}')).toBe(false)
  })

  // compute-parameters leaves these as literal text, so the header holds a static secret.
  it.each([
    [
      'an uppercase step prefix',
      'Bearer {{STEP.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.token}}',
    ],
    [
      'an uppercase step id',
      'Bearer {{step.AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE.data.token}}',
    ],
    [
      'a long s in the step prefix',
      'Bearer {{ſtep.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.token}}',
    ],
    [
      'a Kelvin sign in the key path',
      'Bearer {{step.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.Key}}',
    ],
  ])('treats a value with %s as static', (_label, value) => {
    expect(hasStepVariable(value)).toBe(false)
    expect(
      getStaticSensitiveHeaderKeys([{ key: 'Authorization', value }]),
    ).toStrictEqual(['Authorization'])
  })

  it('returns static sensitive keys from row arrays', () => {
    expect(
      getStaticSensitiveHeaderKeys([
        { key: 'Content-Type', value: 'application/json' },
        { key: 'Authorization', value: 'Bearer secret' },
        { key: 'X-API-Key', value: 'abc' },
      ]),
    ).toStrictEqual(['Authorization', 'X-API-Key'])
  })

  it('allows sensitive keys when the value contains a step variable', () => {
    expect(
      getStaticSensitiveHeaderKeys([
        { key: 'Authorization', value: STEP_TOKEN },
      ]),
    ).toStrictEqual([])
  })

  it('returns nothing when there are no headers', () => {
    expect(getStaticSensitiveHeaderKeys(undefined)).toStrictEqual([])
    expect(getStaticSensitiveHeaderKeys(null)).toStrictEqual([])
    expect(getStaticSensitiveHeaderKeys([])).toStrictEqual([])
  })
})
