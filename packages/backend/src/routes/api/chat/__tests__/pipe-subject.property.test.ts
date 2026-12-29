import {
  buildPipeSubjectSentence,
  parsePipeId,
  readLastPipeSubject,
} from '@plumber/shared'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

const pipeIdArbitrary = fc.uuid().map((value) => {
  const pipeId = parsePipeId(value)

  if (!pipeId) {
    throw new Error(`fc.uuid gave a value that is not a pipe id: ${value}`)
  }

  return pipeId
})

const placeArbitrary = fc.constantFrom('opening' as const, 'later' as const)

describe('pipe subject sentence', () => {
  it('reads back the id of the last pipe the user selected', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(pipeIdArbitrary, placeArbitrary), { minLength: 1 }),
        fc.string(),
        (selections, filler) => {
          const entries = selections.map(([pipeId, place]) => ({
            author: 'user' as const,
            text: `${filler} ${buildPipeSubjectSentence({ pipeId, place })}`,
          }))

          expect(readLastPipeSubject(entries)).toStrictEqual({
            pipeId: selections.at(-1)?.[0],
          })
        },
      ),
    )
  })

  it('ignores selection sentences the assistant wrote', () => {
    fc.assert(
      fc.property(pipeIdArbitrary, placeArbitrary, (pipeId, place) => {
        const text = buildPipeSubjectSentence({ pipeId, place })

        expect(readLastPipeSubject([{ author: 'assistant', text }])).toBeNull()
      }),
    )
  })

  it('never carries text beyond the pipe id', () => {
    fc.assert(
      fc.property(pipeIdArbitrary, fc.string(), (pipeId, name) => {
        const text = `I've selected my pipe "${name}" (id: ${pipeId}).`

        expect(readLastPipeSubject([{ author: 'user', text }])).toBeNull()
      }),
    )
  })
})
