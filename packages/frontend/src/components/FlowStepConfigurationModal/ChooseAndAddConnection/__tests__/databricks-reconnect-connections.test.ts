import { describe, expect, it } from 'vitest'

import {
  databricksGeneration,
  databricksReconnectConnections,
  databricksReconnectDropdownConnections,
  pickDatabricksConnection,
} from '../databricks-reconnect-connections'

const legacy = { id: 'legacy-id', generation: 'legacy' as const }
const created = { id: 'new-id', generation: 'new' as const }

describe('databricksReconnectConnections', () => {
  it('returns the stored row when that id is in the list', () => {
    expect(
      databricksReconnectConnections([legacy, created], 'legacy-id'),
    ).toStrictEqual([legacy])
  })

  it('returns the new row when the stored id is absent', () => {
    expect(
      databricksReconnectConnections([legacy, created], 'transferred-id'),
    ).toStrictEqual([created])
  })

  it('returns the legacy row when the stored id is absent and no new row is listed', () => {
    expect(
      databricksReconnectConnections([legacy], 'transferred-id'),
    ).toStrictEqual([legacy])
  })

  it('returns nothing for an empty list', () => {
    expect(databricksReconnectConnections([], 'transferred-id')).toStrictEqual(
      [],
    )
  })
})

describe('pickDatabricksConnection', () => {
  it('prefers the new row over the legacy row', () => {
    expect(pickDatabricksConnection([legacy, created])).toStrictEqual(created)
  })

  it('falls back to the legacy row', () => {
    expect(pickDatabricksConnection([legacy])).toStrictEqual(legacy)
  })

  it('skips a row without an id', () => {
    const missingId = { id: null, generation: 'new' as const }

    expect(pickDatabricksConnection([missingId, legacy])).toStrictEqual(legacy)
    expect(pickDatabricksConnection([missingId])).toBeUndefined()
  })

  it('skips a row with an invalid generation', () => {
    const invalid = { id: 'invalid-id', generation: null }

    expect(pickDatabricksConnection([invalid, legacy])).toStrictEqual(legacy)
    expect(pickDatabricksConnection([invalid])).toBeUndefined()
  })

  it('returns nothing for an empty list', () => {
    expect(pickDatabricksConnection([])).toBeUndefined()
  })
})

describe('databricksGeneration', () => {
  it('accepts only legacy and new', () => {
    expect(databricksGeneration(created)).toBe('new')
    expect(databricksGeneration(legacy)).toBe('legacy')
    expect(databricksGeneration({ id: 'x', generation: null })).toBeNull()
    expect(databricksGeneration({ id: 'x', generation: 'v3' })).toBeNull()
  })
})

describe('databricksReconnectDropdownConnections', () => {
  it('lists the legacy row and the new row while the step is still on the legacy row', () => {
    expect(
      databricksReconnectDropdownConnections([legacy, created], 'legacy-id'),
    ).toStrictEqual([legacy, created])
  })

  it('omits the legacy row once the step is on the new row', () => {
    const missingGeneration = { id: 'old-id' }

    expect(
      databricksReconnectDropdownConnections([legacy, created], 'new-id'),
    ).toStrictEqual([created])
    expect(
      databricksReconnectDropdownConnections(
        [missingGeneration, created],
        'new-id',
      ),
    ).toStrictEqual([created])
  })

  it('returns one row when the stored id is absent', () => {
    expect(
      databricksReconnectDropdownConnections(
        [legacy, created],
        'transferred-id',
      ),
    ).toStrictEqual([created])
  })
})
