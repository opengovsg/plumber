import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { callInputUsage, summarizeCallUsage } from './call-usage'

const countArbitrary = fc.option(fc.nat({ max: 1_000_000 }), {
  nil: undefined,
})

const stepArbitrary = fc.record({
  finishReason: fc.constantFrom('stop', 'tool-calls', 'length', 'unknown'),
  inputTokens: countArbitrary,
  cachedInputTokens: countArbitrary,
  cacheWrites: fc.oneof(countArbitrary, fc.constant(null)),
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
  typeof cacheWrites !== 'number'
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

  it('treats a call that reports zero as known', () => {
    expect(
      callInputUsage({ usage: { inputTokens: 0, cachedInputTokens: 0 } }),
    ).toBe(0)
  })

  it('treats empty usage and null cache writes as unknown', () => {
    expect(
      callInputUsage({
        usage: {},
        providerMetadata: { anthropic: { cacheCreationInputTokens: null } },
      }),
    ).toBeUndefined()
  })
})

describe(summarizeCallUsage, () => {
  it('reports the peak of known calls, and the last call only when the turn ended on it', () => {
    fc.assert(
      fc.property(
        fc.array(stepArbitrary, { maxLength: 20 }),
        fc.boolean(),
        (steps, finalRequestFailed) => {
          const lastStep = steps.at(-1)

          // A failed final request records no call and ends the turn as 'unknown'.
          const turnFinishReason = finalRequestFailed
            ? 'unknown'
            : lastStep?.finishReason

          const knownSizes = steps
            .map(expectedSize)
            .filter((size) => size !== undefined)

          const lastSize =
            lastStep !== undefined && turnFinishReason !== 'unknown'
              ? expectedSize(lastStep)
              : undefined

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

  it('omits the last call when an unknown tool call is followed by a failed request', () => {
    expect(
      summarizeCallUsage(
        [{ finishReason: 'unknown', usage: { inputTokens: 123 } }],
        'unknown',
      ),
    ).toStrictEqual({ peakCallInputUsage: 123 })
  })
})
