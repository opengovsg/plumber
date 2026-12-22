import { afterEach, describe, expect, it } from 'vitest'

import {
  extendGroupPause,
  wasGroupPausedAfter,
} from '@/helpers/actions/extend-group-pause'
import { redisAppDataClient } from '@/helpers/redis-app-data'

const QUEUE_NAME = '{group-pause-itest}'
const GROUP_ID = 'flow-1'
const PAUSE_KEY = `group-pause:${QUEUE_NAME}:${GROUP_ID}`

describe('group pause history', () => {
  afterEach(async () => {
    await redisAppDataClient.del(PAUSE_KEY)
  })

  it('still reports a pause after it ends, for jobs due before it ended', async () => {
    const dueAt = Date.now()

    await extendGroupPause({
      queueName: QUEUE_NAME,
      groupId: GROUP_ID,
      delayInMs: 1,
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 20)
    })

    await expect(
      wasGroupPausedAfter({
        queueName: QUEUE_NAME,
        groupId: GROUP_ID,
        timestampMs: dueAt,
      }),
    ).resolves.toBe(true)
    await expect(
      wasGroupPausedAfter({
        queueName: QUEUE_NAME,
        groupId: GROUP_ID,
        timestampMs: Date.now(),
      }),
    ).resolves.toBe(false)
  })

  it('keeps the longer pause when a shorter one follows', async () => {
    const longPauseMs = await extendGroupPause({
      queueName: QUEUE_NAME,
      groupId: GROUP_ID,
      delayInMs: 60_000,
    })
    const shortPauseMs = await extendGroupPause({
      queueName: QUEUE_NAME,
      groupId: GROUP_ID,
      delayInMs: 1000,
    })

    expect(longPauseMs).toBeGreaterThan(59_000)
    expect(shortPauseMs).toBeGreaterThan(59_000)
  })
})
