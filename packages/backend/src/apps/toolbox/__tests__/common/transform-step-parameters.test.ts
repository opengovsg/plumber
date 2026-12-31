import type { IJSONObject } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import {
  stepTransformer,
  transformIfThenConditions,
  transformOnlyContinueIfConditions,
} from '../../common/transform-step-parameters'

const { getLatestStepVersion } = stepTransformer

describe(transformIfThenConditions, () => {
  it('is idempotent: already-migrated grouped conditions are unchanged', () => {
    const migrated = {
      branchName: 'Branch 2',
      depth: 0,
      conditions: [
        { rows: [{ field: 'a', is: 'is', condition: 'equals', text: 'a' }] },
      ],
    }

    expect(transformIfThenConditions(migrated)).toStrictEqual(migrated)
  })

  it('leaves parameters untouched when conditions is not an array', () => {
    const params = { branchName: 'Branch 2', depth: 0 }
    expect(transformIfThenConditions(params)).toBe(params)
  })

  it('treats an empty conditions array as already-migrated (no wrapping)', () => {
    const params: IJSONObject = {
      branchName: 'Branch 2',
      depth: 0,
      conditions: [],
    }

    expect(transformIfThenConditions(params)).toStrictEqual(params)
  })
})

describe(transformOnlyContinueIfConditions, () => {
  it('preserves unrelated root keys (e.g. depth) while wrapping', () => {
    const result = transformOnlyContinueIfConditions({
      depth: 2,
      field: '1',
      is: 'is',
      condition: 'equals',
      text: '1',
    })

    expect(result.depth).toBe(2)
    expect(result.conditions).toStrictEqual([
      { rows: [{ field: '1', is: 'is', condition: 'equals', text: '1' }] },
    ])
  })

  it('is idempotent: parameters with a conditions array are unchanged', () => {
    const migrated = {
      conditions: [
        { rows: [{ field: '1', is: 'is', condition: 'equals', text: '1' }] },
      ],
    }

    expect(transformOnlyContinueIfConditions(migrated)).toBe(migrated)
  })

  it('leaves unconfigured parameters (no field, no condition) untouched', () => {
    const params = { depth: 0 }
    expect(transformOnlyContinueIfConditions(params)).toBe(params)
  })
})

describe('stepTransformer wiring', () => {
  it('reports latest version 2 for both toolbox condition actions', () => {
    expect(getLatestStepVersion('ifThen')).toBe(2)
    expect(getLatestStepVersion('onlyContinueIf')).toBe(2)
  })

  it('defaults to version 1 for actions without a transformer', () => {
    expect(getLatestStepVersion('forEach')).toBe(1)
  })
})
