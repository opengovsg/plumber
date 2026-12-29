// Business rules:
// 1. "if replyTo is specified - it should use the specified"
// 2. "we should not allow new steps or newly modified steps to save when it's
//    empty"
import { describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'

import { validateTransactionalEmailStepParameters } from '../../common/parameters'

describe('Reply-To on save', () => {
  it('accepts a specified Reply-To', () => {
    expect(() =>
      validateTransactionalEmailStepParameters(
        { replyTo: 'team@example.gov.sg' },
        { replyTo: 'owner@example.gov.sg' },
      ),
    ).not.toThrow()
  })

  it('rejects an empty Reply-To on a new step', () => {
    expect(() =>
      validateTransactionalEmailStepParameters({ replyTo: ' ' }),
    ).toThrow(BadUserInputError)
  })

  it('rejects clearing a saved Reply-To', () => {
    expect(() =>
      validateTransactionalEmailStepParameters(
        { replyTo: '' },
        { replyTo: 'owner@example.gov.sg' },
      ),
    ).toThrow('Reply-To email cannot be empty.')
  })

  it.each([
    ['omitted', {}],
    ['null', { replyTo: null }],
  ])('rejects removing a saved Reply-To when it is %s', (_, parameters) => {
    expect(() =>
      validateTransactionalEmailStepParameters(parameters, {
        replyTo: 'team@example.gov.sg',
      }),
    ).toThrow('Reply-To email cannot be empty.')
  })

  it('accepts an older step that still has its saved empty Reply-To', () => {
    expect(() =>
      validateTransactionalEmailStepParameters(
        { replyTo: '', subject: 'Changed' },
        { replyTo: '' },
      ),
    ).not.toThrow()
  })

  it('accepts a step whose action was just chosen', () => {
    expect(() => validateTransactionalEmailStepParameters({}, {})).not.toThrow()
  })
})
