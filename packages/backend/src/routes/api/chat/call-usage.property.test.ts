import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { callInputUsage, summarizeCallUsage } from './call-usage'

const countArbitrary = fc.option(fc.nat({ max: 1_000_000 }), {
  nil: undefined,
})

const stepArbitrary = fc.record({
  finishReason: fc.constantFrom('stop', 'tool-calls', 'length'),
  inputTokens: countArbitrary,
  cachedInputTokens: countArbitrary,
  cacheWrites: countArbitrary,
})

type GeneratedStep =
  typeof stepArbitrary extends fc.Arbitrary<infer T> ? T : never

const toStep = ({
  finishReason,
  inputTokens,
  cachedInputTokens,
  cacheWrites,
}: GeneratedStep) => ({
  finishReason,
  usage: { inputTokens, cachedInputTokens },
  ...(cacheWrites !== undefined && {
    providerMetadata: { anthropic: { cacheCreationInputTokens: cacheWrites } },
  }),
})

const expectedSize = ({
  inputTokens,
  cachedInputTokens,
  cacheWrites,
}: GeneratedStep) =>
  inputTokens === undefined &&
  cachedInputTokens === undefined &&
  cacheWrites === undefined
    ? undefined
    : (inputTokens ?? 0) + (cachedInputTokens ?? 0) + (cacheWrites ?? 0)

describe(callInputUsage, () => {
  it('sums the reported counters and is unknown when none is reported', () => {
    fc.assert(
      fc.property(stepArbitrary, (step) => {
        expect(callInputUsage(toStep(step))).toBe(expectedSize(step))
      }),
    )
  })
})

describe(summarizeCallUsage, () => {
  it('reports the peak of known calls, and the last call only when the turn ended on it', () => {
    fc.assert(
      fc.property(
        fc.array(stepArbitrary, { maxLength: 20 }),
        fc.boolean(),
        (steps, turnEndedOnLastCall) => {
          const lastStep = steps.at(-1)

          const turnFinishReason = turnEndedOnLastCall
            ? lastStep?.finishReason
            : 'unknown'

          const knownSizes = steps
            .map(expectedSize)
            .filter((size) => size !== undefined)

          const lastSize =
            lastStep && turnEndedOnLastCall ? expectedSize(lastStep) : undefined

          expect(
            summarizeCallUsage(steps.map(toStep), turnFinishReason),
          ).toStrictEqual({
            ...(lastSize !== undefined && { lastCallInputUsage: lastSize }),
            ...(knownSizes.length > 0 && {
              peakCallInputUsage: Math.max(...knownSizes),
            }),
          })
        },
      ),
    )
  })
})
