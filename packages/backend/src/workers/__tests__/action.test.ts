import '@/workers/action'
import { afterAll, describe, expect, it, vi } from 'vitest'

import { MAIN_ACTION_FLOW_CONCURRENCY } from '@/config/workers'
import {
  MAIN_ACTION_QUEUE_NAME,
  MAIN_ACTION_QUEUE_REDIS_CONNECTION_PREFIX,
} from '@/queues/action'

//
// See integration test (action.itest.ts) for tests related to the worker
// processor.
//

const mocks = vi.hoisted(() => ({
  makeActionWorker:
    vi.fn<
      (typeof import('@/workers/helpers/make-action-worker'))['makeActionWorker']
    >(),
}))

vi.mock('@/workers/helpers/make-action-worker', () => ({
  makeActionWorker: mocks.makeActionWorker,
}))

vi.mock('@/apps', () => ({
  default: {
    'app-without-queue-1': {},
    'app-without-queue-2': {},
    'app-with-queue-1': {
      queue: {
        stubQueueConfig: 1,
        workerType: 'action',
      },
    },
    'app-with-queue-2': {
      queue: {
        stubQueueConfig: 2,
        workerType: 'action',
      },
    },
  },
}))

describe('action workers', () => {
  afterAll(() => {
    vi.restoreAllMocks()
  })

  it('creates the main action worker undelayable, with per-pipe group limits that do not count as rate limits', () => {
    expect(mocks.makeActionWorker).toHaveBeenCalledWith({
      appKey: MAIN_ACTION_QUEUE_NAME,
      queueName: MAIN_ACTION_QUEUE_NAME,
      redisConnectionPrefix: MAIN_ACTION_QUEUE_REDIS_CONNECTION_PREFIX,
      queueConfig: {
        isQueueDelayable: false,
        workerType: 'action',
        groupLimits: {
          type: 'concurrency',
          concurrency: MAIN_ACTION_FLOW_CONCURRENCY,
        },
        groupLimitsCountAsRateLimit: false,
      },
    })
  })

  it('creates a worker for each app that has their own action queue', () => {
    expect(mocks.makeActionWorker).toHaveBeenCalledWith({
      appKey: 'app-with-queue-1',
      queueName: '{app-actions-app-with-queue-1}',
      queueConfig: { stubQueueConfig: 1, workerType: 'action' },
    })
    expect(mocks.makeActionWorker).toHaveBeenCalledWith({
      appKey: 'app-with-queue-2',
      queueName: '{app-actions-app-with-queue-2}',
      queueConfig: { stubQueueConfig: 2, workerType: 'action' },
    })
  })

  it('does not create action workers for apps that do not have their own queue', () => {
    expect(mocks.makeActionWorker).not.toHaveBeenCalledWith(
      expect.objectContaining({
        queueName: '{app-actions-app-without-queue-1}',
      }),
    )
    expect(mocks.makeActionWorker).not.toHaveBeenCalledWith(
      expect.objectContaining({
        queueName: '{app-actions-app-without-queue-2}',
      }),
    )
  })
})
