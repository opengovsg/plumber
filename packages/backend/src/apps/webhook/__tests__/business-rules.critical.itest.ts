/**
 * Business-critical rules for Webhook:
 * 3. "An accepted request to an unpublished pipe is stored as a test run and
 *    runs no action. processTrigger receives testRun true, no action job is
 *    enqueued, and the response is 200."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rules 1 and 2 and rule 3's handler tests live in `business-rules.critical.test.ts`.
 */
import type { IRequest } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import webhookHandler from '@/controllers/webhooks/handler'
import {
  generateMockFlow,
  generateMockStep,
} from '@/graphql/__tests__/mutations/flow.mock'
import { generateMockContext } from '@/graphql/__tests__/mutations/tiles/table.mock'
import Execution from '@/models/execution'
import Step from '@/models/step'
import { mainActionQueue } from '@/queues/action'
import { buildExpressResponse } from '@/test/express-response'

const FLOW_ID = '3b8f6c2e-9d4a-4e1b-8c7f-5a2d1e0b9c3f'

// Rule 3
describe('webhook handler - unpublished pipe', () => {
  beforeEach(async () => {
    const context = await generateMockContext()
    await generateMockFlow(context, FLOW_ID)
    await generateMockStep(
      context,
      'catchRawWebhook',
      'webhook',
      'trigger',
      FLOW_ID,
      1,
    )
    await generateMockStep(
      context,
      'dateTime',
      'formatter',
      'action',
      FLOW_ID,
      2,
    )
    await Step.query().where('flow_id', FLOW_ID).patch({ status: 'completed' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('saves a test execution with the payload and enqueues no action', async () => {
    const enqueue = vi.spyOn(mainActionQueue, 'add')
    const response = buildExpressResponse()
    const sendStatus = vi.spyOn(response, 'sendStatus')

    await webhookHandler(
      {
        params: { flowId: FLOW_ID },
        headers: {},
        query: { source: 'crm' },
        body: { fish: 'paste' },
      } as unknown as IRequest,
      response,
    )

    const executions = await Execution.query()
      .where({ flow_id: FLOW_ID })
      .withGraphFetched('executionSteps')

    expect(sendStatus).toHaveBeenCalledWith(200)
    expect(
      executions.map(({ testRun, executionSteps }) => ({
        testRun,
        dataOut: executionSteps.map((executionStep) => executionStep.dataOut),
      })),
    ).toStrictEqual([
      {
        testRun: true,
        dataOut: [{ _query: { source: 'crm' }, fish: 'paste' }],
      },
    ])
    expect(enqueue).not.toHaveBeenCalled()
  })
})
