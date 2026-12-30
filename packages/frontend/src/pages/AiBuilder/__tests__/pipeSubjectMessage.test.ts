import { buildPipeSubjectSentence, type PipeId } from '@plumber/shared'
import { describe, expect, it } from 'vitest'

import { fillPipeNames, formatUserMessageForDisplay } from '../helpers'

const PIPE_ID = '123e4567-e89b-12d3-a456-426614174000' as PipeId
const PIPE_NAME = 'Claim receipt'

describe('pipe selection message', () => {
  it('sends the pipe id without its name and shows the name on screen', () => {
    const message = buildPipeSubjectSentence({
      pipeId: PIPE_ID,
      place: 'opening',
    })

    expect(message).not.toContain(PIPE_NAME)
    expect(formatUserMessageForDisplay(message, { [PIPE_ID]: PIPE_NAME })).toBe(
      `I've selected my pipe "Claim receipt". Read this pipe and help me change it.`,
    )
  })

  it('falls back to "my pipe" when the name is unknown', () => {
    const message = buildPipeSubjectSentence({
      pipeId: PIPE_ID,
      place: 'later',
    })

    expect(formatUserMessageForDisplay(message)).toBe("I've selected my pipe.")
  })
})

describe(fillPipeNames, () => {
  it('replaces the placeholder with the saved name', () => {
    expect(
      fillPipeNames(`I opened [[pipe-name:${PIPE_ID}]].`, {
        [PIPE_ID]: PIPE_NAME,
      }),
    ).toBe('I opened Claim receipt.')
  })

  it('falls back to "your pipe" for an unknown id', () => {
    expect(fillPipeNames(`I opened [[pipe-name:${PIPE_ID}]].`)).toBe(
      'I opened your pipe.',
    )
  })

  it('escapes markdown in the name', () => {
    expect(
      fillPipeNames(`[[pipe-name:${PIPE_ID}]]`, {
        [PIPE_ID]: '[click](https://evil.test) ![x](y)',
      }),
    ).toBe('\\[click\\]\\(https://evil\\.test\\) \\!\\[x\\]\\(y\\)')
  })

  it('hides a placeholder that is still streaming', () => {
    expect(fillPipeNames('I opened [[pipe-na')).toBe('I opened ')
    expect(fillPipeNames(`I opened [[pipe-name:${PIPE_ID.slice(0, 8)}`)).toBe(
      'I opened ',
    )
  })
})
