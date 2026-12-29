import { buildPipeSubjectSentence, type PipeId } from '@plumber/shared'
import { describe, expect, it } from 'vitest'

import { formatUserMessageForDisplay } from '../helpers'

const PIPE_ID = '123e4567-e89b-12d3-a456-426614174000' as PipeId

describe('pipe selection message', () => {
  it('hides the pipe id from the chat display', () => {
    const message = buildPipeSubjectSentence({
      displayName: 'Claim receipt',
      pipeId: PIPE_ID,
      place: 'opening',
    })

    expect(formatUserMessageForDisplay(message)).toBe(
      `I've selected my pipe "Claim receipt". Read this pipe and help me change it.`,
    )
  })
})
