import { describe, expect, it } from 'vitest'

import { getStepIdNDistinct } from '../migrations/20261207120000_add-execution-steps-step-id-created-at-and-brin-indexes'

describe('getStepIdNDistinct', () => {
  it('returns the negative fraction of rows that are distinct steps', () => {
    expect(getStepIdNDistinct(742_769, 475_205_088)).toBe(-0.001563)
  })

  it('caps at -1 when there are more steps than rows', () => {
    expect(getStepIdNDistinct(500, 100)).toBe(-1)
  })

  it('skips a table that has never been analyzed', () => {
    expect(getStepIdNDistinct(500, -1)).toBeNull()
  })

  it('skips a database with no steps', () => {
    expect(getStepIdNDistinct(0, 1000)).toBeNull()
  })
})
