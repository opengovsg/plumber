// Business rules:
// 1. "if replyTo is specified - it should use the specified"
// 2. "otherwise, fill with the pipe owner's email"
// 3. "ai builder should still be able to create and configure the email step
//    properly"
import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import User from '@/models/user'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { createStepService } from '../create-step'
import { updateStepParametersService } from '../update-step-parameters'

const mocks = vi.hoisted(() => ({
  getAllLdFlags: vi.fn(),
  getRestrictedAppKeys: vi.fn(),
}))

vi.mock('@/helpers/launch-darkly', () => ({
  getAllLdFlags: mocks.getAllLdFlags,
  getRestrictedAppKeys: mocks.getRestrictedAppKeys,
}))

const trigger = {
  appKey: 'formsg',
  key: 'newSubmission',
  type: 'trigger' as const,
  position: 1,
}

function emailStep(parameters?: Record<string, unknown>) {
  return {
    appKey: 'postman',
    key: 'sendTransactionalEmail',
    type: 'action' as const,
    position: 2,
    ...(parameters && { parameters }),
  }
}

async function createOwner(): Promise<User> {
  return User.query().insertAndFetch({
    id: randomUUID(),
    email: `reply-to-owner-${randomUUID()}@example.com`,
  })
}

describe('AI Builder Reply-To default', () => {
  beforeEach(() => {
    mocks.getAllLdFlags.mockResolvedValue({})
    mocks.getRestrictedAppKeys.mockReturnValue([])
  })

  it("create_pipe fills the pipe owner's email", async () => {
    const owner = await createOwner()
    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Reply-To pipe',
      steps: [trigger, emailStep()],
      traceId: 'trace-reply-to-1',
    })

    const step = flow.steps.find((s) => s.type === 'action')
    expect(step?.parameters.replyTo).toBe(owner.email)
  })

  it('create_pipe keeps a specified Reply-To', async () => {
    const owner = await createOwner()
    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Reply-To pipe',
      steps: [trigger, emailStep({ replyTo: 'team@example.gov.sg' })],
      traceId: 'trace-reply-to-2',
    })

    const step = flow.steps.find((s) => s.type === 'action')
    expect(step?.parameters.replyTo).toBe('team@example.gov.sg')
  })

  it("create_step fills the pipe owner's email", async () => {
    const owner = await createOwner()
    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Reply-To pipe',
      steps: [trigger],
      traceId: 'trace-reply-to-3',
    })

    const step = await createStepService({
      user: owner,
      pipeId: flow.id,
      appKey: 'postman',
      key: 'sendTransactionalEmail',
      previousStepId: flow.steps[0].id,
    })

    expect(step.parameters.replyTo).toBe(owner.email)
  })

  it('update_step_parameters keeps the Reply-To when other fields change', async () => {
    const owner = await createOwner()
    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Reply-To pipe',
      steps: [trigger, emailStep()],
      traceId: 'trace-reply-to-4',
    })
    const step = flow.steps.find((s) => s.type === 'action')

    const result = await updateStepParametersService({
      user: owner,
      pipeId: flow.id,
      stepId: step!.id,
      parameters: { subject: 'Hello' },
    })

    expect(result.step.parameters.replyTo).toBe(owner.email)
  })

  it('update_step_parameters rejects clearing the Reply-To', async () => {
    const owner = await createOwner()
    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Reply-To pipe',
      steps: [trigger, emailStep()],
      traceId: 'trace-reply-to-5',
    })
    const step = flow.steps.find((s) => s.type === 'action')

    await expect(
      updateStepParametersService({
        user: owner,
        pipeId: flow.id,
        stepId: step!.id,
        parameters: { replyTo: '' },
      }),
    ).rejects.toThrow(BadUserInputError)
  })
})
