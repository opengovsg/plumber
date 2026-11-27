import { describe, expect, it } from 'vitest'

import { buildStartCopy, START_PIPES_LIMIT } from '../helpers'

describe('buildStartCopy', () => {
  it('greets a new user and offers a form or the input', () => {
    expect(
      buildStartCopy({ firstName: 'Jerol', pipeCount: 0, draftCount: 0 }),
    ).toEqual({
      greeting: 'Hey Jerol,',
      question: 'what would you like to automate?',
      subtitle: 'Link a form to start, or describe what you need.',
    })
  })

  it('greets a returning user by name and asks what they are working on', () => {
    const copy = buildStartCopy({
      firstName: 'Jerol',
      pipeCount: 4,
      draftCount: 2,
    })
    expect(copy.greeting).toBe('Hey Jerol,')
    expect(copy.question).toBe('what are we working on today?')
  })

  it('has no greeting without a name', () => {
    expect(
      buildStartCopy({ firstName: null, pipeCount: 2, draftCount: 1 }).greeting,
    ).toBeNull()
    expect(
      buildStartCopy({ firstName: null, pipeCount: 0, draftCount: 0 }).greeting,
    ).toBeNull()
  })

  it('names a single draft pipe', () => {
    expect(
      buildStartCopy({ firstName: null, pipeCount: 3, draftCount: 1 }).subtitle,
    ).toBe(
      'Continue your draft pipe, link a new form, or describe something new.',
    )
  })

  it('counts several draft pipes', () => {
    expect(
      buildStartCopy({ firstName: null, pipeCount: 4, draftCount: 2 }).subtitle,
    ).toBe(
      'Continue one of your 2 draft pipes, link a new form, or describe something new.',
    )
  })

  it('does not state a count when every pipe is published', () => {
    expect(
      buildStartCopy({ firstName: null, pipeCount: 3, draftCount: 0 }).subtitle,
    ).toBe('Continue a pipe, link a new form, or describe something new.')
  })

  it('does not state a count when the list may be cut off', () => {
    expect(
      buildStartCopy({
        firstName: null,
        pipeCount: START_PIPES_LIMIT,
        draftCount: 6,
      }).subtitle,
    ).toBe('Continue a pipe, link a new form, or describe something new.')
  })
})
