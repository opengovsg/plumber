import { describe, expect, it } from 'vitest'

import { getFailedPrompt } from './getFailedPrompt'

const message = (text: string, isUser: boolean) => ({
  id: text,
  text,
  isUser,
  isChatReady: false,
})

const failed = {
  error: 'Something went wrong',
  isStreaming: false,
  lastMessage: message('Add a step', true),
  typedPrompt: 'Add a step',
}

describe(getFailedPrompt, () => {
  it('returns a typed message that got no reply', () => {
    expect(getFailedPrompt(failed)).toBe('Add a step')
  })

  it.each([
    ['the send did not fail', { error: null }],
    ['a request is running', { isStreaming: true }],
    ['the reply started', { lastMessage: message('Sure', false) }],
    ['the chat was reset', { lastMessage: undefined }],
    [
      'the message came from a picker',
      { lastMessage: message('Q: Which form?\nA: Feedback (id: 1)', true) },
    ],
  ])('returns null when %s', (_case, override) => {
    expect(getFailedPrompt({ ...failed, ...override })).toBeNull()
  })
})
