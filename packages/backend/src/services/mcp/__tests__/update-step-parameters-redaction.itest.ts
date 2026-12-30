import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createMcpBridgeTools } from '@/helpers/mcp-bridge-tools'
import Step from '@/models/step'
import User from '@/models/user'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { getFlowService, REDACTED_VALUE } from '../get-flow'
import { MAX_MODEL_PARAMETER_BYTES } from '../model-parameters'

const STORED_SECRET = 'Bearer sk-live-secret'
const LARGE_VALUE_LENGTH = 600 * 1024

// Covers the result's ids, statuses and keys beyond the parameter budget.
const RESULT_OVERHEAD_BYTES = 8 * 1024

const createCustomApiPipe = async (user: User, actionCount = 1) =>
  await createFlowWithStepsService({
    user,
    name: 'Custom API Pipe',
    steps: [
      { appKey: 'formsg', key: 'newSubmission', type: 'trigger', position: 1 },
      ...Array.from({ length: actionCount }, (_, index) => ({
        appKey: 'custom-api',
        key: 'httpRequest',
        type: 'action' as const,
        position: index + 2,
      })),
    ],
    traceId: 'trace-update-step-redact',
  })

describe('update_step_parameters on a step with stored credentials', () => {
  it('returns the step to the model with its credentials redacted', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-step-redact-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Custom API Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'custom-api',
          key: 'httpRequest',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-update-step-redact',
    })

    const actionStep = await Step.query()
      .findOne({ flow_id: flow.id, position: 2 })
      .throwIfNotFound()

    await actionStep.$query().patch({
      parameters: {
        method: 'GET',
        url: 'https://example.com/api',
        customHeaders: [{ key: 'Authorization', value: STORED_SECRET }],
      },
    })

    const tools = createMcpBridgeTools(user, 'trace-update-step-redact')

    const result = await tools.update_step_parameters.execute!(
      {
        pipe_id: flow.id,
        step_id: actionStep.id,
        parameters: { url: 'https://example.com/v2' },
      },
      { toolCallId: 'update_step_parameters', messages: [] },
    )

    expect(JSON.stringify(result)).not.toContain(STORED_SECRET)
    expect(result).toMatchObject({
      step: {
        parameters: {
          url: 'https://example.com/v2',
          customHeaders: [{ key: 'Authorization', value: REDACTED_VALUE }],
        },
      },
    })

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters.customHeaders).toStrictEqual([
      { key: 'Authorization', value: STORED_SECRET },
    ])
  })

  it('rejects a [REDACTED] value sent back and keeps the stored secret', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-step-redact-${randomUUID()}@example.com`,
    })

    const flow = await createCustomApiPipe(user)

    const actionStep = await Step.query()
      .findOne({ flow_id: flow.id, position: 2 })
      .throwIfNotFound()

    await actionStep.$query().patch({
      parameters: {
        url: 'https://example.com/api',
        customHeaders: [{ key: 'Authorization', value: STORED_SECRET }],
      },
    })
    const tools = createMcpBridgeTools(user, 'trace-update-step-redact')

    await expect(
      tools.update_step_parameters.execute!(
        {
          pipe_id: flow.id,
          step_id: actionStep.id,
          parameters: {
            customHeaders: [{ key: 'Authorization', value: REDACTED_VALUE }],
          },
        },
        { toolCallId: 'update_step_parameters', messages: [] },
      ),
    ).rejects.toThrow('[REDACTED] or cut value')

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters.customHeaders).toStrictEqual([
      { key: 'Authorization', value: STORED_SECRET },
    ])
  })

  it('rejects a [REDACTED] header that moved after an earlier header was removed', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-step-redact-${randomUUID()}@example.com`,
    })

    const flow = await createCustomApiPipe(user)

    const actionStep = await Step.query()
      .findOne({ flow_id: flow.id, position: 2 })
      .throwIfNotFound()

    const storedHeaders = [
      { key: 'X-Trace', value: 'abc' },
      { key: 'Authorization', value: STORED_SECRET },
    ]

    await actionStep.$query().patch({
      parameters: {
        url: 'https://example.com/api',
        customHeaders: storedHeaders,
      },
    })
    const tools = createMcpBridgeTools(user, 'trace-update-step-redact')

    await expect(
      tools.update_step_parameters.execute!(
        {
          pipe_id: flow.id,
          step_id: actionStep.id,
          parameters: {
            customHeaders: [{ key: 'Authorization', value: REDACTED_VALUE }],
          },
        },
        { toolCallId: 'update_step_parameters', messages: [] },
      ),
    ).rejects.toThrow('[REDACTED] or cut value')

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters.customHeaders).toStrictEqual(storedHeaders)
  })

  it('saves literal [REDACTED] text the user asked for in an unredacted field', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-step-redact-${randomUUID()}@example.com`,
    })

    const flow = await createCustomApiPipe(user)

    const actionStep = await Step.query()
      .findOne({ flow_id: flow.id, position: 2 })
      .throwIfNotFound()

    await actionStep.$query().patch({
      parameters: { url: 'https://example.com/api', data: 'Hello' },
    })
    const tools = createMcpBridgeTools(user, 'trace-update-step-redact')

    await tools.update_step_parameters.execute!(
      {
        pipe_id: flow.id,
        step_id: actionStep.id,
        parameters: { data: REDACTED_VALUE },
      },
      { toolCallId: 'update_step_parameters', messages: [] },
    )

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters.data).toBe(REDACTED_VALUE)
  })
})

describe('update_step_parameters on a parameter that get_flow cut', () => {
  const LONG_BODY = `<p>Hello there.</p>${'<p>Answer row</p>'.repeat(1200)}<p>Sign-off</p>`

  const createLongBodyStep = async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-step-cut-${randomUUID()}@example.com`,
    })

    const flow = await createCustomApiPipe(user)

    const actionStep = await Step.query()
      .findOne({ flow_id: flow.id, position: 2 })
      .throwIfNotFound()

    await actionStep.$query().patch({
      parameters: { url: 'https://example.com/api', data: LONG_BODY },
    })

    return {
      user,
      flow,
      actionStep,
      tools: createMcpBridgeTools(user, 'trace-update-step-cut'),
    }
  }

  it('rejects an edit of the cut text and keeps the full stored value', async () => {
    const { user, flow, actionStep, tools } = await createLongBodyStep()

    const read = await getFlowService({ user, pipeId: flow.id })

    const seenBody = read.steps.find((step) => step.id === actionStep.id)
      ?.parameters.data as string

    const editedBody = seenBody
      .replace(/\[TRUNCATED: \d+ characters\]$/u, '')
      .replace('Hello there.', 'Hi friend.')

    await expect(
      tools.update_step_parameters.execute!(
        {
          pipe_id: flow.id,
          step_id: actionStep.id,
          parameters: { data: editedBody },
        },
        { toolCallId: 'update_step_parameters', messages: [] },
      ),
    ).rejects.toThrow('too long to edit here')

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters.data).toBe(LONG_BODY)
  })

  it('still saves other parameters on the same step', async () => {
    const { flow, actionStep, tools } = await createLongBodyStep()

    await tools.update_step_parameters.execute!(
      {
        pipe_id: flow.id,
        step_id: actionStep.id,
        parameters: { url: 'https://example.com/v2' },
      },
      { toolCallId: 'update_step_parameters', messages: [] },
    )

    const storedStep = await Step.query()
      .findById(actionStep.id)
      .throwIfNotFound()

    expect(storedStep.parameters).toMatchObject({
      url: 'https://example.com/v2',
      data: LONG_BODY,
    })
  })
})

describe('get_flow on a pipe with large parameters', () => {
  it('keeps the result within the budget when two steps hold 600 KiB each', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `get-flow-large-${randomUUID()}@example.com`,
    })

    const flow = await createCustomApiPipe(user, 2)

    const actionSteps = await Step.query()
      .where({ flow_id: flow.id, type: 'action' })
      .orderBy('position')

    for (const [index, step] of actionSteps.entries()) {
      await step.$query().patch({
        parameters: {
          url: 'https://example.com/api',
          data: `${index}`.repeat(LARGE_VALUE_LENGTH),
        },
      })
    }

    const result = await getFlowService({ user, pipeId: flow.id })

    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(
      MAX_MODEL_PARAMETER_BYTES + RESULT_OVERHEAD_BYTES,
    )
    expect(
      result.steps
        .filter((step) => step.type === 'action')
        .map((step) => step.parameters.url),
    ).toStrictEqual(['https://example.com/api', 'https://example.com/api'])
  })
})
