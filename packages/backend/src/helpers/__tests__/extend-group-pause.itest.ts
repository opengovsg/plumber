import { afterEach, describe, expect, it } from 'vitest'

import {
  pauseGroup,
  wasGroupPausedWhileWaiting,
} from '@/helpers/actions/extend-group-pause'
import { redisAppDataClient } from '@/helpers/redis-app-data'

const QUEUE_NAME = '{group-pause-itest}'
const GROUP_ID = 'flow-1'
const PAUSE_KEY = `group-pause:${QUEUE_NAME}:${GROUP_ID}`
const ONE_HOUR_MS = 60 * 60 * 1000

const pauseFor = async (delayInMs: number) => {
  await pauseGroup({
    queueName: QUEUE_NAME,
    groupId: GROUP_ID,
    delayInMs,
    applyPause: async () => {},
  })
}

describe('group pause', () => {
  afterEach(async () => {
    await redisAppDataClient.del(PAUSE_KEY)
  })

  it('applies the longer pause last when a longer 429 lands while a shorter one is applied', async () => {
    const applied: number[] = []

    await pauseGroup({
      queueName: QUEUE_NAME,
      groupId: GROUP_ID,
      delayInMs: 1000,
      applyPause: async (pauseMs) => {
        if (applied.length === 0) {
          await pauseGroup({
            queueName: QUEUE_NAME,
            groupId: GROUP_ID,
            delayInMs: 120_000,
            applyPause: async (longPauseMs) => {
              applied.push(longPauseMs)
            },
          })
        }

        applied.push(pauseMs)
      },
    })

    expect(applied).toHaveLength(3)
    expect(applied.at(-1)).toBeGreaterThan(119_000)
  })

  it('keeps a 1 ms pause readable for longer than an hour', async () => {
    await pauseFor(1)

    await expect(redisAppDataClient.pttl(PAUSE_KEY)).resolves.toBeGreaterThan(
      ONE_HOUR_MS,
    )
  })

  it.each([
    {
      name: 'overlapped the wait',
      dueFromPauseMs: -1000,
      startFromPauseMs: 1000,
      overlapped: true,
    },
    {
      name: 'ended before the job was due',
      dueFromPauseMs: 60_000,
      startFromPauseMs: 61_000,
      overlapped: false,
    },
    {
      name: 'began after the job started',
      dueFromPauseMs: -2000,
      startFromPauseMs: -1000,
      overlapped: false,
    },
  ])(
    'reports a pause that $name',
    async ({ dueFromPauseMs, startFromPauseMs, overlapped }) => {
      const pausedAt = Date.now()
      await pauseFor(1)

      await expect(
        wasGroupPausedWhileWaiting({
          queueName: QUEUE_NAME,
          groupId: GROUP_ID,
          dueAt: pausedAt + dueFromPauseMs,
          startedAt: pausedAt + startFromPauseMs,
        }),
      ).resolves.toBe(overlapped)
    },
  )
})
