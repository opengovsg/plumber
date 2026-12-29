import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { chatRequestSchema } from '../schema'

const MAX_PREVIEW_PIPE_ID_LENGTH = 64

const userTurn = {
  messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hello' }] }],
}

const malformedPreviewPipeId = fc.oneof(
  fc.constant(null),
  fc.integer(),
  fc.boolean(),
  fc.object(),
  fc.array(fc.string()),
  fc.string({
    minLength: MAX_PREVIEW_PIPE_ID_LENGTH + 1,
    maxLength: MAX_PREVIEW_PIPE_ID_LENGTH * 4,
  }),
)

describe('chat request previewPipeId', () => {
  it('drops a malformed preview id instead of failing the turn', () => {
    fc.assert(
      fc.property(malformedPreviewPipeId, (previewPipeId) => {
        const parsed = chatRequestSchema.safeParse({
          ...userTurn,
          previewPipeId,
        })

        expect(parsed.success).toBe(true)
        expect(parsed.data?.previewPipeId).toBeUndefined()
      }),
    )
  })

  it('keeps a preview id that fits', () => {
    fc.assert(
      fc.property(fc.uuid(), (previewPipeId) => {
        const parsed = chatRequestSchema.safeParse({
          ...userTurn,
          previewPipeId,
        })

        expect(parsed.data?.previewPipeId).toBe(previewPipeId)
      }),
    )
  })
})
