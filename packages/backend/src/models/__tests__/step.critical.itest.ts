/**
 * Business rule:
 *
 * "Block the `step_id`-only call. Make the options a union, either
 * `sameExecution` or a trigger test run, and throw otherwise."
 *
 * A read filtered on step_id alone walked execution_steps_created_at_index
 * across the whole table and took prod down.
 */
import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import Step, { type LastExecutionStepOptions } from '@/models/step'

import Flow from '../flow'
import User from '../user'

describe('getLastExecutionStep call shapes', () => {
  let trigger: Step
  let action: Step

  beforeEach(async () => {
    const user = await User.query().insert({
      id: randomUUID(),
      email: 'test@example.com',
    })
    const flow = await Flow.query().insert({
      id: randomUUID(),
      name: 'test flow',
      userId: user.id,
    })
    trigger = await Step.query()
      .insert({
        flowId: flow.id,
        key: 'catchRawWebhook',
        appKey: 'webhook',
        type: 'trigger',
        position: 1,
        parameters: {},
      })
      .returning('*')
    action = await Step.query()
      .insert({
        flowId: flow.id,
        key: 'delayUntil',
        appKey: 'delay',
        type: 'action',
        position: 2,
        parameters: {},
      })
      .returning('*')
  })

  it.each([
    ['no options', undefined],
    ['empty options', {}],
    ['an undefined execution ID', { executionId: undefined }],
    ['an empty execution ID', { executionId: '' }],
    ['testRunOnly false', { testRunOnly: false }],
    ['only an additional filter', { additionalFilter: () => undefined }],
    ['only an iteration', { iteration: 1 }],
  ])('throws for %s', async (_name, options) => {
    await expect(
      trigger.getLastExecutionStep(options as LastExecutionStepOptions),
    ).rejects.toThrow(
      'getLastExecutionStep needs an execution ID or a trigger test run',
    )
  })

  it('throws for a test run read on an action', async () => {
    await expect(
      action.getLastExecutionStep({ testRunOnly: true }),
    ).rejects.toThrow('Only a trigger can read its last test run')
  })

  it('allows a trigger test run read', async () => {
    await expect(
      trigger.getLastExecutionStep({ testRunOnly: true }),
    ).resolves.toBeUndefined()
  })

  it('allows a read within an execution', async () => {
    await expect(
      action.getLastExecutionStep({ executionId: randomUUID() }),
    ).resolves.toBeUndefined()
  })
})
