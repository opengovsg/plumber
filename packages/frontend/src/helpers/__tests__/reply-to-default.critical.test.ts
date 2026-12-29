// Business rule: "if the user already has a saved value, it should use the
// saved value"
import type { IStep, ISubstep } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import { withDefaultParameters } from '../editor'

const substeps = [
  {
    key: 'chooseAction',
    name: 'Set up action',
    arguments: [
      {
        key: 'replyTo',
        label: 'Reply-To email',
        type: 'string',
        defaultsToFlowOwnerEmail: true,
      },
    ],
  },
] as unknown as ISubstep[]

const prefill = (replyTo: unknown): unknown => {
  const step = { id: 'step-1', parameters: { replyTo } } as unknown as IStep

  return withDefaultParameters(
    step,
    substeps,
    'sendTransactionalEmail',
    () => false,
    'owner@example.gov.sg',
  ).parameters.replyTo
}

describe('Reply-To default', () => {
  it('keeps a saved value', () => {
    expect(prefill('team@example.gov.sg')).toBe('team@example.gov.sg')
  })

  it("prefills the pipe owner's email when the field is empty", () => {
    expect(prefill(undefined)).toBe('owner@example.gov.sg')
    expect(prefill('')).toBe('owner@example.gov.sg')
    expect(prefill('   ')).toBe('owner@example.gov.sg')
  })
})
