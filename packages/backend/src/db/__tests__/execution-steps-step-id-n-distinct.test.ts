import { describe, expect, it } from 'vitest'

import { getStepIdNDistinct } from '../migrations/20261207120000_add-execution-steps-step-id-created-at-and-brin-indexes'

describe('getStepIdNDistinct', () => {
  it('returns the step count', () => {
    expect(getStepIdNDistinct(742_769, 475_205_088)).toBe(742_769)
  })

  it('keeps the step count when archival shrinks the table', () => {
    expect(getStepIdNDistinct(742_769, 47_520_508)).toBe(742_769)
  })

  it('caps at the row count when there are more steps than rows', () => {
    expect(getStepIdNDistinct(500, 100.4)).toBe(100)
  })

  it('skips a table that has never been analyzed', () => {
    expect(getStepIdNDistinct(500, -1)).toBeNull()
  })

  it('skips a database with no steps', () => {
    expect(getStepIdNDistinct(0, 1000)).toBeNull()
  })
})
