import { webcrypto } from 'node:crypto'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  CONTINUE_PIPE_PROMPT,
  createNewChatDraft,
  createNewChatDraftKeepingPipe,
  extractContinuationPrompt,
} from '../new-chat'

// The test environment doesn't expose `crypto` as a global (no jsdom/browser
// shim). Wire it up from Node's built-in webcrypto so the tests can run.
beforeAll(() => {
  vi.stubGlobal('crypto', webcrypto)
})

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

describe(extractContinuationPrompt, () => {
  it('extracts and trims the text inside a <code> block', () => {
    expect(
      extractContinuationPrompt(
        'Sure, try this:\n<code>  Build a form  </code>',
      ),
    ).toBe('Build a form')
  })

  it('returns an empty string when there is no <code> block', () => {
    expect(extractContinuationPrompt('No code here')).toBe('')
  })

  it('returns an empty string for undefined input', () => {
    expect(extractContinuationPrompt(undefined)).toBe('')
  })
})

describe(createNewChatDraft, () => {
  it('mints a valid UUID chatId', () => {
    expect(createNewChatDraft().chatId).toMatch(UUID_REGEX)
  })

  it('mints a new chatId on every call (a new chat is always a new session)', () => {
    const ids = new Set(
      Array.from({ length: 5 }, () => createNewChatDraft().chatId),
    )

    expect(ids.size).toBe(5)
  })

  it('seeds chatInput with the continuation prompt and starts with no messages', () => {
    const draft = createNewChatDraft('<code>Send a Slack message</code>')
    expect(draft.chatInput).toBe('Send a Slack message')
    expect(draft.chatMessages).toStrictEqual([])
  })

  it('called with no argument, produces the default empty draft (used for a fresh mount with nothing persisted)', () => {
    const draft = createNewChatDraft()
    expect(draft.chatInput).toBe('')
    expect(draft.chatMessages).toStrictEqual([])
  })
})

describe('createNewChatDraftKeepingPipe', () => {
  it('keeps the pipe and starts a fresh chat', () => {
    const output = { pipeId: 'pipe-1', steps: [] }
    const draft = createNewChatDraftKeepingPipe({ flowName: 'My pipe', output })

    expect(draft).toMatchObject({
      flowName: 'My pipe',
      output,
      chatInput: CONTINUE_PIPE_PROMPT,
      chatMessages: [],
    })
    expect(draft.chatId).toMatch(UUID_REGEX)
  })

  it('prefills the prompt the 413 rejected, with or without a pipe', () => {
    const output = { pipeId: 'pipe-1', steps: [] }
    expect(
      createNewChatDraftKeepingPipe(
        { flowName: 'My pipe', output },
        'Add Slack',
      ).chatInput,
    ).toBe('Add Slack')
    expect(
      createNewChatDraftKeepingPipe(
        { flowName: 'Build with AI', output: { trigger: '' } },
        'Add Slack',
      ).chatInput,
    ).toBe('Add Slack')
  })

  it('returns the default draft when no pipe exists yet', () => {
    const draft = createNewChatDraftKeepingPipe({
      flowName: 'Build with AI',
      output: { trigger: '' },
    })

    expect(draft.chatInput).toBe('')
    expect(draft.output.pipeId).toBeUndefined()
  })
})
