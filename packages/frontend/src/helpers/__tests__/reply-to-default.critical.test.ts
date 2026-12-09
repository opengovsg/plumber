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

function prefill(replyTo: unknown): unknown {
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

  it('keeps a saved empty value, so the flow owner fallback still applies', () => {
    expect(prefill('')).toBe('')
  })

  it("prefills the pipe owner's email when the field was never saved", () => {
    expect(prefill(undefined)).toBe('owner@example.gov.sg')
  })
})
