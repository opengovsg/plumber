import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { chatRequestSchema } from '../schema'

const optionalAppField = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.string({ minLength: 1 }),
)

const pipeStateStep = fc.record({
  id: fc.uuid(),
  appKey: optionalAppField,
  key: optionalAppField,
  type: fc.constantFrom('trigger', 'action'),
  position: fc.nat(),
  status: fc.constantFrom('incomplete', 'completed'),
  parameters: fc.constant({}),
  connectionId: fc.constant(null),
})

describe('chat request echoing a pipe preview', () => {
  it('accepts steps that have no app yet, such as a new pipe trigger', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.array(pipeStateStep), (pipeId, steps) => {
        const parsed = chatRequestSchema.safeParse({
          messages: [
            {
              role: 'assistant',
              parts: [{ type: 'data-pipeState', data: { pipeId, steps } }],
            },
            { role: 'user', parts: [{ type: 'text', text: 'Continue' }] },
          ],
        })

        expect(parsed.success).toBe(true)
      }),
    )
  })
})
