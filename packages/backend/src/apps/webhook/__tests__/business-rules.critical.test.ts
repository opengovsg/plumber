/**
 * Business-critical rules for Webhook:
 * 1. "The webhook trigger output is `{ _query, ...body }`. `_query` is omitted
 *    when the query is empty. A body key `_query` overrides the query."
 * 2. "A force-clogged pipe returns 423. A pipe over maxQps returns 429 when
 *    rejectIfOverMaxQps is true (the default)."
 * 3. "An accepted request to an unpublished pipe is stored as a test run and
 *    runs no action. processTrigger receives testRun true, no action job is enqueued,
 *    and the response is 200."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rule 3's database test lives in `business-rules.critical.itest.ts`.
 */
import type { IRequest } from '@plumber/types'
import type { Response } from 'express'
import fc from 'fast-check'
import type { QueryResultRow } from 'pg'
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import webhookHandler from '@/controllers/webhooks/handler'
import { buildExpressResponse } from '@/test/express-response'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

const mocks = vi.hoisted(() => ({
  processTrigger:
    vi.fn<(typeof import('@/services/trigger'))['processTrigger']>(),
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

vi.mock('@/services/trigger', () => ({
  processTrigger: mocks.processTrigger,
}))

vi.mock('@/queues/action', () => ({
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

const DEFAULT_MAX_QPS = 10

const PIPE_STATES = [
  { isActiveFlow: true, state: 'published' },
  { isActiveFlow: false, state: 'unpublished' },
]

const buildRequest = (): IRequest =>
  ({
    params: {
      flowId: FLOW_ID,
    },
    body: BODY,
    headers: {},
    rawBody: Buffer.from('abc'),
  }) as unknown as IRequest

// The pipe row, joined with its owner.
const buildFlowRow = (isActiveFlow = false): QueryResultRow => ({
  id: FLOW_ID,
  name: 'Test pipe',
  active: isActiveFlow,
  config: {},
  user_id: OWNER_ID,
  'user:id': OWNER_ID,
  'user:email': 'owner@example.com',
})

describe('webhook handler', () => {
  let request: IRequest
  let response: Response
  let sendStatus: MockInstance<Response['sendStatus']>
  let consume: MockInstance<RateLimiterRedis['consume']>
  let modelQueries: QueryRecording
  let flowRow: QueryResultRow
  // The step after the trigger. Undefined when the trigger is the last step.
  let nextStepRow: QueryResultRow | undefined

  beforeEach(() => {
    request = buildRequest()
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

    flowRow = buildFlowRow()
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

  // Rule 1
  describe.each(PIPE_STATES)(
    'webhook body and query param variables ($state pipe)',
    ({ isActiveFlow }) => {
      beforeEach(() => {
        flowRow.active = isActiveFlow
      })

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

      // Express sets an empty object, not undefined, when the URL has no query.
      it('omits _query when the query is empty', async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.dictionary(fc.stringMatching(/^[a-z]{1,8}$/), fc.string(), {
              noNullPrototype: true,
            }),
            async (body) => {
              mocks.processTrigger.mockClear()
              mocks.enqueueActionJob.mockClear()
              flowRow = buildFlowRow(isActiveFlow)
              const caseRequest = buildRequest()
              caseRequest.query = {}
              caseRequest.body = body

              await webhookHandler(caseRequest, buildExpressResponse())

              expect(
                mocks.processTrigger.mock.lastCall?.[0].triggerItem?.raw,
              ).toStrictEqual(body)
            },
          ),
        )
      })
    },
  )

  // Rule 2
  describe('rate limits', () => {
    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'allows pipes to execute if they are not rate limited',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        await webhookHandler(request, response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()
        expect(mocks.enqueueActionJob).toHaveBeenCalledTimes(
          isActiveFlow ? 1 : 0,
        )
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

    it.each(PIPE_STATES)(
      'returns 429 for a rate-limited $state pipe with rejectIfOverMaxQps true',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        flowRow.config = { rejectIfOverMaxQps: true }
        consume.mockRejectedValue(new RateLimiterRes())

        await webhookHandler(request, response)

        expect(sendStatus).toHaveBeenCalledWith(429)
        expect(mocks.processTrigger).not.toHaveBeenCalled()
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
      },
    )

    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'still executes rate-limited pipes if rejectIfOverMaxQps is false',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        flowRow.config = { rejectIfOverMaxQps: false }
        consume.mockRejectedValue(new RateLimiterRes())
        await webhookHandler(request, response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()
        expect(mocks.enqueueActionJob).toHaveBeenCalledTimes(
          isActiveFlow ? 1 : 0,
        )
        expect(sendStatus).toHaveBeenCalledWith(200)
      },
    )

    // A shared key or a longer window would still pass a points-only check.
    const readLimits = () =>
      (consume.mock.contexts as RateLimiterRedis[]).map((limiter, index) => ({
        points: limiter.points,
        duration: limiter.duration,
        key: consume.mock.calls[index][0],
      }))

    it('limits a pipe to its own maxQps per second', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc
            .integer({ min: 1, max: 1000 })
            .filter((maxQps) => maxQps !== DEFAULT_MAX_QPS),
          async (maxQps) => {
            consume.mockClear()
            flowRow = buildFlowRow()
            flowRow.config = { maxQps }

            await webhookHandler(buildRequest(), buildExpressResponse())

            expect(readLimits()).toStrictEqual([
              { points: maxQps, duration: 1, key: FLOW_ID },
            ])
          },
        ),
      )
    })

    it('limits a pipe without maxQps to the default per second', async () => {
      await webhookHandler(request, response)

      expect(readLimits()).toStrictEqual([
        { points: DEFAULT_MAX_QPS, duration: 1, key: FLOW_ID },
      ])
    })
  })

  // Rule 2
  describe('pipe force clog', () => {
    it.each(PIPE_STATES)(
      'returns 423 for a $state pipe and does not process the trigger or enqueue a job',
      async ({ isActiveFlow }) => {
        flowRow.active = isActiveFlow
        flowRow.config = { isForceClogged: true }

        await webhookHandler(request, response)

        expect(sendStatus).toHaveBeenCalledWith(423)
        expect(mocks.processTrigger).not.toHaveBeenCalled()
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
      },
    )
  })

  // Rule 3
  describe('unpublished pipe', () => {
    it.each([{ shouldExecute: true }, { shouldExecute: false }])(
      'stores the request as a test run and enqueues no action when shouldExecute is $shouldExecute',
      async ({ shouldExecute }) => {
        mocks.processTrigger.mockResolvedValueOnce({
          flowId: FLOW_ID,
          stepId: TRIGGER_STEP_ID,
          executionId: 'execution-id',
          executionStep: null,
          shouldExecute,
        })

        await webhookHandler(request, response)

        expect(mocks.processTrigger).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ testRun: true }),
        )
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
        expect(sendStatus).toHaveBeenCalledWith(200)
      },
    )
  })
})
