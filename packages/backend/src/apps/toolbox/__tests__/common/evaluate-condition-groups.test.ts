import type { IConditionRow, IMultiRowGroup } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import StepError from '@/errors/step'

import { evaluateConditionGroups } from '../../common/evaluate-condition-groups'

const row = (overrides: Partial<IConditionRow>): IConditionRow => ({
  field: 'a',
  is: 'is',
  condition: 'equals',
  text: 'a',
  ...overrides,
})

const group = (...rows: IConditionRow[]): IMultiRowGroup<IConditionRow> => ({
  rows,
})

describe(evaluateConditionGroups, () => {
  it('returns false for an empty group array', () => {
    expect(evaluateConditionGroups([])).toBe(false)
  })

  it('passes a single group with a single satisfied row', () => {
    expect(
      evaluateConditionGroups([group(row({ field: 'a', text: 'a' }))]),
    ).toBeTruthy()
  })

  it('AND-s rows within a group (all must pass)', () => {
    const bothTrue = group(
      row({ field: 'a', text: 'a' }),
      row({ field: 'b', text: 'b' }),
    )

    const oneFalse = group(
      row({ field: 'a', text: 'a' }),
      row({ field: 'b', text: 'c' }),
    )

    expect(evaluateConditionGroups([bothTrue])).toBeTruthy()
    expect(evaluateConditionGroups([oneFalse])).toBe(false)
  })

  it('OR-s across groups (any group passing is enough)', () => {
    const failingGroup = group(row({ field: 'a', text: 'mismatch' }))
    const passingGroup = group(row({ field: 'b', text: 'b' }))
    expect(evaluateConditionGroups([failingGroup, passingGroup])).toBeTruthy()
  })

  it('returns false when no group passes', () => {
    const groups = [
      group(row({ field: 'a', text: 'x' })),
      group(row({ field: 'b', text: 'y' })),
    ]

    expect(evaluateConditionGroups(groups)).toBe(false)
  })

  it('short-circuits: a malformed group after a matching one never throws', () => {
    const matching = group(row({ field: 'a', text: 'a' }))
    const malformed = group(row({ condition: 'not-a-real-operator' }))
    expect(evaluateConditionGroups([matching, malformed])).toBeTruthy()
  })

  it('fail-fast: throws a StepError naming the offending group index', () => {
    const failingGroup = group(row({ field: 'a', text: 'mismatch' }))
    const malformedGroup = group(row({ condition: 'not-a-real-operator' }))

    expect(() =>
      evaluateConditionGroups([failingGroup, malformedGroup]),
    ).toThrow(StepError)
    // The malformed group is the 2nd one (1-indexed) in the array.
    expect(() =>
      evaluateConditionGroups([failingGroup, malformedGroup]),
    ).toThrow(/condition group 2/)
  })

  const catchStepError = (
    groups: IMultiRowGroup<IConditionRow>[],
  ): StepError => {
    try {
      evaluateConditionGroups(groups)
    } catch (error) {
      if (error instanceof StepError) {
        return error
      }

      throw error
    }

    throw new Error('Expected a StepError')
  }

  it('rethrows an inner StepError unchanged, keeping its kind and name', () => {
    const err = catchStepError([
      group(
        row({ field: 'a', text: 'a' }),
        row({ condition: 'gt', text: '1' }),
      ),
    ])

    expect(err.kind).toBe('config')
    expect(JSON.parse(err.message)).toStrictEqual({
      name: 'Error in condition group 1: Non-number used in field for comparison',
      solution: 'Check that the condition has been configured properly.',
      kind: 'config',
    })
  })

  it('wraps a non-StepError inner throw as internal', () => {
    const err = catchStepError([
      group(row({ field: 'a', text: 'mismatch' })),
      group(row({ field: undefined, condition: 'contains', text: 'a' })),
    ])

    expect(err.kind).toBe('internal')
    expect(JSON.parse(err.message)).toStrictEqual({
      name: "Error in condition group 2: Cannot read properties of undefined (reading 'toString')",
      solution: 'Check that the condition has been configured properly.',
      kind: 'internal',
    })
  })
})
