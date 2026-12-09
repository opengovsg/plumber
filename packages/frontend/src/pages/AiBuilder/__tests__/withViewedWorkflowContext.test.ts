import { describe, expect, it } from 'vitest'

import type { CustomUIMessage } from '@/hooks/useChatStream'

import { withViewedWorkflowContext } from '../helpers'

const userMessage = (id: string, text: string): CustomUIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
})

describe('withViewedWorkflowContext', () => {
  it('adds the viewed workflow to the last user message only', () => {
    const messages = [userMessage('1', 'hi'), userMessage('2', 'change it')]
    const result = withViewedWorkflowContext(messages, {
      position: 2,
      total: 3,
      name: 'Weekly digest',
      pipeId: 'pipe-2',
    })
    expect(result[0].parts).toHaveLength(1)
    expect(result[1].parts).toHaveLength(2)
    const note = result[1].parts[1] as { text: string }
    expect(note.text).toContain('Workflow 2 of 3')
    expect(note.text).toContain('pipe-2')
  })

  it('leaves a single workflow chat untouched', () => {
    const messages = [userMessage('1', 'hi')]
    expect(withViewedWorkflowContext(messages, { position: 1, total: 1 })).toBe(
      messages,
    )
  })

  it('does not mutate the input messages', () => {
    const messages = [userMessage('1', 'hi')]
    withViewedWorkflowContext(messages, { position: 1, total: 2 })
    expect(messages[0].parts).toHaveLength(1)
  })
})

describe('withViewedWorkflowContext unfinished workflows', () => {
  it('lists the unfinished workflows in the note', () => {
    const result = withViewedWorkflowContext([userMessage('1', 'build next')], {
      position: 2,
      total: 2,
      unfinishedPositions: [1],
    })
    const note = result[0].parts[1] as { text: string }
    expect(note.text).toContain('Unfinished workflows: Workflow 1.')
  })
})
