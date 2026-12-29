import type { IJSONObject } from '@plumber/types'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import {
  createModelParameterBudget,
  isTruncatedValue,
  MAX_MODEL_PARAMETER_BYTES,
  MAX_MODEL_STRING_LENGTH,
  someString,
} from '../model-parameters'

const TRUNCATION_SUFFIX_MAX_LENGTH = '[TRUNCATED: 9999999 characters]'.length

const parameterValue = fc.oneof(
  fc.string({ maxLength: 50 }),
  fc
    .integer({ min: 1, max: MAX_MODEL_STRING_LENGTH * 3 })
    .map((length) => 'x'.repeat(length)),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
)

const stepParameters: fc.Arbitrary<IJSONObject> = fc.dictionary(
  fc.string({ minLength: 1, maxLength: 10 }),
  fc.oneof(parameterValue, fc.array(parameterValue, { maxLength: 4 })),
  { maxKeys: 8 },
)

const allStrings = (value: unknown): string[] => {
  const found: string[] = []
  someString(value, (text) => {
    found.push(text)

    return false
  })

  return found
}

describe('model parameter budget', () => {
  it('keeps one tool result within the byte budget', () => {
    fc.assert(
      fc.property(fc.array(stepParameters, { maxLength: 40 }), (steps) => {
        const fit = createModelParameterBudget()

        const totalBytes = steps
          .map((parameters) => fit(parameters).parameters)
          .reduce(
            (sum, parameters) =>
              sum + Buffer.byteLength(JSON.stringify(parameters)),
            0,
          )

        expect(totalBytes).toBeLessThanOrEqual(
          MAX_MODEL_PARAMETER_BYTES + steps.length * 2,
        )
      }),
    )
  })

  it('cuts long text with a marker and leaves short text alone', () => {
    fc.assert(
      fc.property(stepParameters, (parameters) => {
        const result = createModelParameterBudget()(parameters)
        const keptStrings = allStrings(result.parameters)

        const shortOriginals = allStrings(parameters).filter(
          (text) => text.length <= MAX_MODEL_STRING_LENGTH,
        )

        const isOmitted = result.parametersOmitted === true

        expect(!isOmitted || Object.keys(result.parameters).length === 0).toBe(
          true,
        )
        expect(
          keptStrings.every(
            (text) =>
              text.length <=
                MAX_MODEL_STRING_LENGTH + TRUNCATION_SUFFIX_MAX_LENGTH &&
              isTruncatedValue(text) === text.length > MAX_MODEL_STRING_LENGTH,
          ),
        ).toBe(true)
        expect(
          isOmitted ||
            shortOriginals.every((text) => keptStrings.includes(text)),
        ).toBe(true)
      }),
    )
  })
})
