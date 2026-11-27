/* oxlint-disable max-classes-per-file -- this test mocks two classes: RateLimiterRes and RateLimiterRedis */
import type { IRequest } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Response } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'

import webhookHandler from '../../webhooks/handler'

const mocks = vi.hoisted(() => {
  const getNextStep = vi.fn<() => { id: string } | undefined>(() => ({
    id: 'next-step-id',
  }))

  return {
    getNextStep,
    rateLimiterRes: class {},
    rateLimiterRedis: {
      consume: vi.fn(),
    },
    response: {
      sendStatus: vi.fn((code) => code),
    } as unknown as Response,
    flow: {
      name: 'Test pipe',
      user: { email: 'owner@example.com' },
      active: false,
      config: {},
      getTriggerStep: vi.fn(() => ({
        id: 'trigger-step-id',
        getNextStep,
        getTriggerCommand: vi.fn<() => { type: string }>(() => ({
          type: 'webhook',
        })),
        getApp: vi.fn<() => { key: string }>(() => ({
          key: 'webhook',
        })),
      })),
    },
    processTrigger: vi.fn<
      () => { executionId: string | null; shouldExecute: boolean }
    >(() => ({ executionId: 'execution-id', shouldExecute: true })),
    enqueueActionJob:
      vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
  }
})

vi.mock(import('@/helpers/tracer'), () => ({
  default: {
    scope: vi.fn(() => ({
      active: vi.fn(),
    })),
  },
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

vi.mock(import('@/models/flow'), () => ({
  default: {
    query: vi.fn(() => ({
      findById: vi.fn(() => ({ withGraphJoined: () => mocks.flow })),
    })),
  },
}))

vi.mock(import('@/services/trigger'), () => ({
  processTrigger: mocks.processTrigger,
}))

vi.mock(import('@/queues/action'), () => ({
  enqueueActionJob: mocks.enqueueActionJob,
}))

vi.mock(import('rate-limiter-flexible'), async () => ({
  RateLimiterRes: mocks.rateLimiterRes,
  // Mocking constructor; cannot use arrow functions
  RateLimiterRedis: class {
    consume = mocks.rateLimiterRedis.consume
  },
}))

const FLOW_ID = 'fad50966-f810-43d0-a2c2-20759c611a82'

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

  beforeEach(() => {
    request = fromPartial<IRequest>({
      params: {
        flowId: FLOW_ID,
      },
      body: BODY,
      headers: {},
      rawBody: Buffer.from('abc'),
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('webhook body and query param variables', () => {
    it('should support body variables', async () => {
      await webhookHandler(request, mocks.response)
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

      await webhookHandler(request, mocks.response)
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
      await webhookHandler(request, mocks.response)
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
      await webhookHandler(request, mocks.response)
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

    await webhookHandler(request, mocks.response)

    expect(mocks.response.sendStatus).toHaveBeenCalledWith(400)
    expect(mocks.processTrigger).not.toHaveBeenCalled()
  })

  it('rejects a deeply nested body before storing it', async () => {
    let body: unknown = 'leaf'
    for (let i = 0; i < 5000; i++) {
      body = { child: body }
    }
    request.body = body

    await webhookHandler(request, mocks.response)

    expect(mocks.response.sendStatus).toHaveBeenCalledWith(400)
    expect(mocks.processTrigger).not.toHaveBeenCalled()
  })

  describe('trigger execution', () => {
    beforeEach(() => {
      mocks.flow.active = true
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
          executionId,
          shouldExecute: true,
        })

        if (missingNextStep) {
          mocks.getNextStep.mockReturnValueOnce(undefined)
        }

        await webhookHandler(request, mocks.response)

        expect(mocks.response.sendStatus).toHaveBeenCalledWith(500)
        expect(logger.error).toHaveBeenCalledWith(
          message,
          expect.objectContaining({
            flowId: FLOW_ID,
            stepId: 'trigger-step-id',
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
        mocks.flow.active = isActiveFlow
        await webhookHandler(request, mocks.response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()

        if (isActiveFlow) {
          expect(mocks.enqueueActionJob).toHaveBeenCalledOnce()
        }

        expect(mocks.response.sendStatus).toHaveReturnedWith(200)
      },
    )

    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'does not execute pipes if they are rate limited',
      async ({ isActiveFlow }) => {
        mocks.flow.active = isActiveFlow
        mocks.rateLimiterRedis.consume.mockImplementation(() => {
          throw new mocks.rateLimiterRes()
        })
        await webhookHandler(request, mocks.response)
        expect(mocks.processTrigger).not.toHaveBeenCalled()
        expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
        expect(mocks.response.sendStatus).toHaveReturnedWith(429)
      },
    )

    it('logs the pipe name, owner email and max QPS when a pipe is rate limited', async () => {
      mocks.flow.config = { maxQps: 5 }
      mocks.rateLimiterRedis.consume.mockImplementation(() => {
        throw new mocks.rateLimiterRes()
      })

      await webhookHandler(request, mocks.response)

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
      mocks.rateLimiterRedis.consume.mockImplementation(() => {
        throw new mocks.rateLimiterRes()
      })

      await webhookHandler(request, mocks.response)

      expect(logger.warn).toHaveBeenCalledWith(
        `Rate limited flow ${FLOW_ID}`,
        expect.objectContaining({ fromFormSg: true }),
      )
    })

    it.each([{ isActiveFlow: true }, { isActiveFlow: false }])(
      'still executes rate-limited pipes if rejectIfOverMaxQps is false',
      async ({ isActiveFlow }) => {
        mocks.flow.active = isActiveFlow
        mocks.flow.config = { rejectIfOverMaxQps: false }
        mocks.rateLimiterRedis.consume.mockImplementation(() => {
          throw new mocks.rateLimiterRes()
        })
        await webhookHandler(request, mocks.response)
        expect(mocks.processTrigger).toHaveBeenCalledOnce()

        if (isActiveFlow) {
          expect(mocks.enqueueActionJob).toHaveBeenCalledOnce()
        }

        expect(mocks.response.sendStatus).toHaveReturnedWith(200)
      },
    )

    it('should not enqueue job when processTrigger returns shouldExecute: false', async () => {
      mocks.flow.active = true
      mocks.processTrigger.mockResolvedValueOnce({
        executionId: null,
        shouldExecute: false,
      })

      await webhookHandler(request, mocks.response)

      expect(mocks.processTrigger).toHaveBeenCalledOnce()
      expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
      expect(mocks.response.sendStatus).toHaveReturnedWith(200)
    })
  })

  describe('pipe force clog', () => {
    beforeEach(() => {
      mocks.flow.config = {}
    })

    it('returns 423 and does not process the trigger or enqueue a job', async () => {
      mocks.flow.config = { isForceClogged: true }

      await webhookHandler(request, mocks.response)

      expect(mocks.response.sendStatus).toHaveReturnedWith(423)
      expect(mocks.processTrigger).not.toHaveBeenCalled()
      expect(mocks.enqueueActionJob).not.toHaveBeenCalled()
    })
  })
})
