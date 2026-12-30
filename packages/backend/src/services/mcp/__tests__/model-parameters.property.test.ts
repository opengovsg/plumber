import type { IJSONObject } from '@plumber/types'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { REDACTED_VALUE } from '../get-flow'
import {
  createModelParameterBudget,
  cutLongParameterText,
  MAX_MODEL_PARAMETER_BYTES,
  MAX_MODEL_STRING_LENGTH,
  parametersHoldingCutText,
  sendsBackProjectedValue,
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

const TRUNCATED_SUFFIX = /\[TRUNCATED: \d+ characters\]$/u

const allStrings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value]
  }

  if (value === null || typeof value !== 'object') {
    return []
  }

  return Object.values(value).flatMap(allStrings)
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
              TRUNCATED_SUFFIX.test(text) ===
                text.length > MAX_MODEL_STRING_LENGTH,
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

describe(sendsBackProjectedValue, () => {
  it('flags cut text sent back only where get_flow cut it', () => {
    fc.assert(
      fc.property(stepParameters, (stored) => {
        const projected = cutLongParameterText(stored)

        const wasCut = allStrings(stored).some(
          (text) => text.length > MAX_MODEL_STRING_LENGTH,
        )

        expect(sendsBackProjectedValue(projected, projected, stored)).toBe(
          wasCut,
        )
        expect(sendsBackProjectedValue(stored, projected, stored)).toBe(false)
      }),
    )
  })

  it('flags cut text that moved to another list position', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ maxLength: 20 }), { maxLength: 5 }),
        fc.nat(),
        (shortTexts, seed) => {
          const longText = 'y'.repeat(MAX_MODEL_STRING_LENGTH + 1)

          const stored = {
            items: [...shortTexts, longText].map((text) => ({ text })),
          }

          const projected = cutLongParameterText(stored)
          const cutItem = projected.items.at(-1)

          const incoming = {
            items: [
              cutItem,
              ...shortTexts.slice(seed % (shortTexts.length + 1)),
            ],
          }

          expect(sendsBackProjectedValue(incoming, projected, stored)).toBe(
            true,
          )
        },
      ),
    )
  })

  it('saves literal placeholder text the user asked for', () => {
    fc.assert(
      fc.property(
        stepParameters,
        fc.string({ minLength: 1 }),
        (stored, key) => {
          const incoming = { [key]: REDACTED_VALUE }

          expect(
            sendsBackProjectedValue(
              incoming,
              cutLongParameterText(stored),
              stored,
            ),
          ).toBe(false)
        },
      ),
    )
  })
})

describe(parametersHoldingCutText, () => {
  it('blocks exactly the sent parameters whose stored value holds cut text', () => {
    fc.assert(
      fc.property(stepParameters, stepParameters, (stored, incoming) => {
        const blocked = parametersHoldingCutText(incoming, stored)

        const expected = Object.keys(incoming).filter((key) =>
          allStrings(stored[key]).some(
            (text) => text.length > MAX_MODEL_STRING_LENGTH,
          ),
        )

        expect(blocked).toStrictEqual(expected)
      }),
    )
  })
})
