import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type Flow from '@/models/flow'

import {
  isErrorEmailAlreadySent,
  redisClient,
  sendErrorEmail,
} from '../generate-error-email'

const randomFlowName = 'flowww'
const randomEmail = 'test@open.gov.sg'
const currTestTimestamp = 1_917_878_340_000
const endOfTimestamp = 1_917_878_399_000

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn<(typeof import('@/helpers/send-email'))['sendEmail']>(),
}))

// Mock luxon
vi.mock(import('luxon'), () => ({
  DateTime: {
    now: () => ({
      toMillis: () => currTestTimestamp, // 2030-10-10T23:59:00.000+08:00
      endOf: (_interval: string) => ({
        toMillis: () => endOfTimestamp, // 2030-10-10T23:59:59.000+08:00
      }),
      toPlumberFormat: (_format: string) => '10 Oct 2030 at 11:59:00 PM',
    }),
  },
}))

// Mock sendEmail
vi.mock(import('@/helpers/send-email'), () => ({
  sendEmail: mocks.sendEmail,
}))

describe('generate error email', () => {
  it('check if error email has been sent the first time', async () => {
    const randomFlowId = randomUUID()
    const errorEmailExists = await isErrorEmailAlreadySent(randomFlowId)
    expect(errorEmailExists).toBe(false)
  })

  it('does not store redis item if email has encountered an error', async () => {
    const randomFlowId = randomUUID()
    const key = `error-alert:${randomFlowId}`
    mocks.sendEmail.mockRejectedValueOnce(undefined)
    await expect(
      sendErrorEmail({
        id: randomFlowId,
        name: randomFlowName,
        user: {
          email: randomEmail,
        },
      } as Flow),
    ).rejects.toBeUndefined()
    expect(!!(await redisClient.exists(key))).toBe(false)
  })

  it('send an error email for a given flow id', async () => {
    const randomFlowId = randomUUID()
    const key = `error-alert:${randomFlowId}`

    const keyObject = {
      flowId: randomFlowId,
      flowName: randomFlowName,
      userEmail: randomEmail,
      timestamp: currTestTimestamp,
    }

    mocks.sendEmail.mockResolvedValueOnce(undefined)
    await expect(
      sendErrorEmail({
        id: randomFlowId,
        name: randomFlowName,
        user: {
          email: randomEmail,
        },
      } as Flow),
    ).resolves.toStrictEqual(keyObject)
    // check for TTL (1s gap)
    const keyTTL = await redisClient.pttl(key)
    const simulatedTTL = endOfTimestamp - Date.now()
    const timeGap = Math.abs(keyTTL - simulatedTTL)
    expect(timeGap).toBeLessThan(1000)
  })

  it('error email has already been sent, should not send again', async () => {
    const randomFlowId = randomUUID()
    const key = `error-alert:${randomFlowId}`

    const keyObject = {
      flowId: randomFlowId,
      flowName: randomFlowName,
      userEmail: randomEmail,
      timestamp: currTestTimestamp,
    }

    redisClient.hset(key, keyObject)
    const errorEmailExists = await isErrorEmailAlreadySent(randomFlowId)
    expect(errorEmailExists).toBeTruthy()
  })
})
