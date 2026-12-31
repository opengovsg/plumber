import { describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'

import { validateConditionGroupParameters } from '../../common/condition-group-limits'

describe(validateConditionGroupParameters, () => {
  it('accepts parameters without conditions (unconfigured / incomplete)', () => {
    expect(() => validateConditionGroupParameters({})).not.toThrow()
    // Legacy onlyContinueIf root shape passes through untouched (transform runs later).
    expect(() =>
      validateConditionGroupParameters({
        field: '1',
        is: 'is',
        condition: 'equals',
        text: '1',
      }),
    ).not.toThrow()
  })

  it('rejects a malformed conditions value (not an array of groups)', () => {
    expect(() =>
      validateConditionGroupParameters({ conditions: 'nope' }),
    ).toThrow(BadUserInputError)
    expect(() =>
      validateConditionGroupParameters({ conditions: [{ notRows: [] }] }),
    ).toThrow(BadUserInputError)
  })
})
