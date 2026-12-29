import type { IExecutionStep, IGlobalVariable } from '@plumber/types'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import action from '../actions/format-text'

const runAction = async (
  parameters: Record<string, unknown>,
): Promise<unknown> => {
  const setActionItem = vi.fn<IGlobalVariable['setActionItem']>()

  await action.run?.({
    step: { parameters },
    setActionItem,
  } as unknown as IGlobalVariable)

  return setActionItem.mock.calls[0][0]?.raw?.result
}

const LOWERCASE_LETTERS = [...'abcdefghijklmnopqrstuvwxyz']

const UPPERCASE_LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']

const characterArbitrary = fc.oneof(
  fc.nat({ max: LOWERCASE_LETTERS.length - 1 }).chain((index) => {
    const lower = LOWERCASE_LETTERS[index]
    const upper = UPPERCASE_LETTERS[index]

    return fc.record({
      input: fc.constantFrom(lower, upper),
      lower: fc.constant(lower),
      upper: fc.constant(upper),
    })
  }),
  fc
    .constantFrom(...'0123456789 @.,-_/+\n', '陈', 'த', '😊')
    .map((character) => ({
      input: character,
      lower: character,
      upper: character,
    })),
)

describe('format text', () => {
  it.each(['lowercase', 'uppercase'] as const)(
    '%s changes every letter and keeps all other characters',
    async (transformId) => {
      await fc.assert(
        fc.asyncProperty(fc.array(characterArbitrary), async (characters) => {
          const result = await runAction({
            transformId,
            valueToTransform: characters.map(({ input }) => input).join(''),
          })

          const expected = characters
            .map(({ lower, upper }) =>
              transformId === 'lowercase' ? lower : upper,
            )
            .join('')

          expect(result).toBe(expected)
        }),
      )
    },
  )

  it.each(['lowercase', 'uppercase'])(
    '%s returns a blank result for a blank optional answer',
    async (transformId) => {
      await expect(
        runAction({ transformId, valueToTransform: '' }),
      ).resolves.toBe('')
    },
  )

  it('labels the result for the variable list', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (result) => {
        const metadata = await action.getDataOutMetadata?.({
          dataOut: { result },
        } as unknown as IExecutionStep)

        expect(metadata).toStrictEqual({ result: { label: 'Formatted text' } })
      }),
    )
  })

  it('returns no labels before the step has run', async () => {
    await expect(
      action.getDataOutMetadata?.({} as unknown as IExecutionStep),
    ).resolves.toBeNull()
  })

  it('marks any unknown or missing option as config', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.option(
          fc.string().filter((id) => !['lowercase', 'uppercase'].includes(id)),
          { nil: undefined },
        ),
        async (transformId) => {
          await expect(
            runAction({ transformId, valueToTransform: 'abc' }),
          ).rejects.toMatchObject({ kind: 'config' })
        },
      ),
    )
  })
})
