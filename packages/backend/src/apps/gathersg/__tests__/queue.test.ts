// Avoid cyclic imports when importing gathersgApp
import '@/apps'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import gathersgApp from '..'

describe('Queue config', () => {
  const queue = gathersgApp.queue!

  let stepQueries: QueryRecording | undefined

  afterEach(() => {
    stepQueries?.restore()
    stepQueries = undefined
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('sets group ID to the connection ID', async () => {
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      statement.startsWith('select steps.* from steps') &&
      bindings.includes('test-step-id')
        ? {
            rows: [{ id: 'test-step-id', connection_id: 'mock-connection-id' }],
          }
        : undefined,
    )

    const groupConfig = await queue.getGroupConfigForJob!({
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-execution-id',
    })

    expect(groupConfig).toStrictEqual({
      id: 'mock-connection-id',
    })
  })

  it('rate limits each connection and spreads calls evenly', () => {
    expect(queue.groupLimits).toMatchObject({
      type: 'rate-limit',
      limit: {
        max: 1,
        // Duration intentionally left blank here to enable config.
      },
    })
  })

  it('runs on an action worker and does not delay the whole queue', () => {
    expect(queue.workerType).toStrictEqual('action')
    expect(queue.isQueueDelayable).toStrictEqual(false)
  })
})
