import { describe, expect, it } from 'vitest'

import {
  buildExistingPipeMessage,
  formatUserMessageForDisplay,
} from '../helpers'

describe('buildExistingPipeMessage', () => {
  it('carries the pipe id for the model', () => {
    expect(buildExistingPipeMessage('Claim receipt', 'abc-123')).toBe(
      'I want to work on my existing pipe "Claim receipt" (id: abc-123).',
    )
  })

  it('hides the pipe id from the chat display', () => {
    const message = buildExistingPipeMessage('Claim receipt', 'abc-123')
    expect(formatUserMessageForDisplay(message)).toBe(
      'I want to work on my existing pipe "Claim receipt".',
    )
  })
})
