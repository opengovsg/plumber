import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createMcpBridgeTools } from '@/helpers/mcp-bridge-tools'
import Step from '@/models/step'
import User from '@/models/user'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { REDACTED_VALUE } from '../get-flow'

const STORED_SECRET = 'Bearer sk-live-secret'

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
})
