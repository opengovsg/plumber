import type { IRequest } from '@plumber/types'
import type { Response } from 'express'
import type { QueryResultRow } from 'pg'
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'
import { buildExpressResponse } from '@/test/express-response'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import webhookHandler from '../../webhooks/handler'

const mocks = vi.hoisted(() => ({
  processTrigger:
    vi.fn<(typeof import('@/services/trigger'))['processTrigger']>(),
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

vi.mock(import('@/services/trigger'), () => ({
  processTrigger: mocks.processTrigger,
}))

vi.mock(import('@/queues/action'), () => ({
  enqueueActionJob: mocks.enqueueActionJob,
}))

const FLOW_ID = 'fad50966-f810-43d0-a2c2-20759c611a82'
const OWNER_ID = '6f1c1c43-5d1e-4c55-9a4f-2d0f3b8e7a10'
const TRIGGER_STEP_ID = 'trigger-step-id'

const TRIGGER_STEP_ROW = {
  id: TRIGGER_STEP_ID,
  flow_id: FLOW_ID,
  type: 'trigger',
  app_key: 'webhook',
  key: 'catchRawWebhook',
  position: 1,
  config: {},
}

// Objection reads these to build the flow-with-owner join.
const TABLE_COLUMNS = new Map([
  ['flows', ['id', 'name', 'active', 'config', 'user_id', 'deleted_at']],
  ['users', ['id', 'email']],
])

const QUERY_PARAMS = {
  hello: 'world',
  fish: '123',
  array: ['a', 'b'],
}

const BODY = {
  fish: 'paste',
}

describe('webhook handler', () => {
  let request: IRequest
  let response: Response
  let sendStatus: MockInstance<Response['sendStatus']>
  let consume: MockInstance<RateLimiterRedis['consume']>
  let modelQueries: QueryRecording
  // The pipe row, joined with its owner.
  let flowRow: QueryResultRow
  // The step after the trigger. Undefined when the trigger is the last step.
  let nextStepRow: QueryResultRow | undefined

  beforeEach(() => {
    request = {
      params: {
        flowId: FLOW_ID,
      },
      body: BODY,
      headers: {},
      rawBody: Buffer.from('abc'),
    } as unknown as IRequest
    response = buildExpressResponse()
    sendStatus = vi.spyOn(response, 'sendStatus')
    consume = vi
      .spyOn(RateLimiterRedis.prototype, 'consume')
      .mockResolvedValue(new RateLimiterRes())
    mocks.processTrigger.mockResolvedValue({
      flowId: FLOW_ID,
      stepId: TRIGGER_STEP_ID,
      executionId: 'execution-id',
      executionStep: null,
      shouldExecute: true,
    })

    flowRow = {
      id: FLOW_ID,
      name: 'Test pipe',
      active: false,
      config: {},
      user_id: OWNER_ID,
      'user:id': OWNER_ID,
      'user:email': 'owner@example.com',
    }
    nextStepRow = {
      id: 'next-step-id',
      flow_id: FLOW_ID,
      type: 'action',
      app_key: 'postman',
      key: 'sendTransactionalEmail',
      position: 2,
      config: {},
    }

    modelQueries = recordModelQueries(({ statement, bindings }) => {
      if (statement.startsWith('select * from information_schema.columns')) {
        const columns = TABLE_COLUMNS.get(String(bindings[0])) ?? []

        return { rows: columns.map((column_name) => ({ column_name })) }
      }

      if (statement.includes(' from flows left join ')) {
        return { rows: bindings.includes(FLOW_ID) ? [flowRow] : [] }
      }

      if (statement.startsWith('select flows.* from flows')) {
        return { rows: [flowRow] }
      }

      if (statement.startsWith('select steps.* from steps')) {
        if (bindings.includes('trigger')) {
          return { rows: [TRIGGER_STEP_ROW] }
        }

        if (bindings.includes(TRIGGER_STEP_ROW.position + 1)) {
          return { rows: nextStepRow ? [nextStepRow] : [] }
        }
      }
    })
  })

  afterEach(() => {
    modelQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('webhook body and query param variables', () => {
    it('should support body variables', async () => {
      await webhookHandler(request, response)
      expect(mocks.processTrigger).toHaveBeenCalledWith(
        // PSA from weeloong, expect.objectContaining does not work for nested objects
        expect.objectContaining({
          triggerItem: expect.objectContaining({ raw: BODY }),
        }),
      )
    })

    it('should support query param variables', async () => {
      request.query = QUERY_PARAMS
      delete request.body

      await webhookHandler(request, response)
      expect(mocks.processTrigger).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerItem: expect.objectContaining({
            raw: {
              _query: QUERY_PARAMS,
            },
          }),
        }),
      )
    })

    it('should support both query and body param variables', async () => {
      request.query = QUERY_PARAMS
      await webhookHandler(request, response)
      expect(mocks.processTrigger).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerItem: expect.objectContaining({
            raw: {
              ...BODY,
              _query: QUERY_PARAMS,
            },
          }),
        }),
      )
    })

    it('should support both query and body param variables with body having precedence', async () => {
      request.query = QUERY_PARAMS
      request.body = {
        _query: {
          hello: 'this will override query params',
        },
      }
      await webhookHandler(request, response)
      expect(mocks.processTrigger).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerItem: expect.objectContaining({
            raw: {
              _query: request.body._query,
            },
          }),
        }),
      )
    })
  })

  it('rejects a body with a huge sparse array before storing it', async () => {
    const list: unknown[] = []
    list[2 ** 32 - 2] = 'x'
    request.body = { list }

    await webhookHandler(request, response)

    expect(sendStatus).toHaveBeenCalledWith(400)
    expect(mocks.processTrigger).not.toHaveBeenCalled()
  })

  it('rejects a deeply nested body before storing it', async () => {
    let body: unknown = 'leaf'
    for (let i = 0; i < 5000; i++) {
      body = { child: body }
    }
    request.body = body

    await webhookHandler(request, response)

    expect(sendStatus).toHaveBeenCalledWith(400)
    expect(mocks.processTrigger).not.toHaveBeenCalled()
  })

  describe('trigger execution', () => {
    beforeEach(() => {
      flowRow.active = true
    })

    it.each([
      {
        executionId: null,
        missingNextStep: false,
        message: 'Webhook trigger did not create an execution',
      },
      {
        executionId: 'execution-id',
        missingNextStep: true,
        message: 'Webhook trigger has no next step',
      },
    ])(
      'returns 500: $message',
      async ({ executionId, missingNextStep, message }) => {
        mocks.processTrigger.mockResolvedValueOnce({
          flowId: FLOW_ID,
          stepId: TRIGGER_STEP_ID,
          executionId,
          executionStep: null,
          shouldExecute: true,
        })

        if (missingNextStep) {
          nextStepRow = undefined
        }

        await webhookHandler(request, response)

        expect(sendStatus).toHaveBeenCalledWith(500)
        expect(logger.error).toHaveBeenCalledWith(
          message,
          expect.objectContaining({
            flowId: FLOW_ID,
            stepId: TRIGGER_STEP_ID,
          }),
        )
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
      },
    )
  })

  describe('rate limits', () => {
    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'allows pipes to execute if they are not rate limited',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        await webhookHandler(request, response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()

        if (isActiveFlow) {
          expect(mocks.enqueueActionJob).toHaveBeenCalledOnce()
        }

        expect(sendStatus).toHaveBeenCalledWith(200)
      },
    )

    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'does not execute pipes if they are rate limited',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        consume.mockRejectedValue(new RateLimiterRes())
        await webhookHandler(request, response)
        expect(mocks.processTrigger).not.toHaveBeenCalled()
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
        expect(sendStatus).toHaveBeenCalledWith(429)
      },
    )

    it('logs the pipe name, owner email and max QPS when a pipe is rate limited', async () => {
      flowRow.config = { maxQps: 5 }
      consume.mockRejectedValue(new RateLimiterRes())

      await webhookHandler(request, response)

      expect(logger.warn).toHaveBeenCalledWith(`Rate limited flow ${FLOW_ID}`, {
        event: 'webhook-rate-limited',
        flowId: FLOW_ID,
        flowName: 'Test pipe',
        ownerEmail: 'owner@example.com',
        maxQps: 5,
        fromFormSg: false,
      })
    })

    it('flags rate-limited requests that carry a FormSG signature header', async () => {
      request.headers = { 'x-formsg-signature': 't=1,s=abc,f=form,v1=sig' }
      consume.mockRejectedValue(new RateLimiterRes())

      await webhookHandler(request, response)

      expect(logger.warn).toHaveBeenCalledWith(
        `Rate limited flow ${FLOW_ID}`,
        expect.objectContaining({ fromFormSg: true }),
      )
    })

    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'still executes rate-limited pipes if rejectIfOverMaxQps is false',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        flowRow.config = { rejectIfOverMaxQps: false }
        consume.mockRejectedValue(new RateLimiterRes())
        await webhookHandler(request, response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()

        if (isActiveFlow) {
          expect(mocks.enqueueActionJob).toHaveBeenCalledOnce()
        }

        expect(sendStatus).toHaveBeenCalledWith(200)
      },
    )

    it('should not enqueue job when processTrigger returns shouldExecute: false', async () => {
      flowRow.active = true
      mocks.processTrigger.mockResolvedValueOnce({
        flowId: FLOW_ID,
        stepId: TRIGGER_STEP_ID,
        executionId: null,
        executionStep: null,
        shouldExecute: false,
      })

      await webhookHandler(request, response)

      expect(mocks.processTrigger).toHaveBeenCalledOnce()
      expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
      expect(sendStatus).toHaveBeenCalledWith(200)
    })
  })

  describe('pipe force clog', () => {
    beforeEach(() => {
      flowRow.config = {}
    })

    it('returns 423 and does not process the trigger or enqueue a job', async () => {
      flowRow.config = { isForceClogged: true }

      await webhookHandler(request, response)

      expect(sendStatus).toHaveBeenCalledWith(423)
      expect(mocks.processTrigger).not.toHaveBeenCalled()
      expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
    })
  })
})
