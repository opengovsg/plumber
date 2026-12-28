import { z } from 'zod'

import { USE_CUSTOM_API_QUEUE_FLAG } from '@/config/flags'
import { getLdFlagValue } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'
import Flow from '@/models/flow'

// IMPORTANT: the LaunchDarkly SDK waits for init with no deadline, so an outage at startup would stall the enqueue.
export const LD_FLAG_TIMEOUT_MS = 1000

const withTimeout = async <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`LaunchDarkly did not answer within ${ms}ms`)),
      ms,
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

// Falls back to the main queue, because the main worker always runs custom-api jobs.
const readFlagForFlow = async (flowId: string): Promise<boolean> => {
  try {
    const flow = await Flow.query().findById(flowId).withGraphJoined('user')

    const useQueue = await withTimeout(
      getLdFlagValue(
        USE_CUSTOM_API_QUEUE_FLAG,
        flow?.user?.email ?? null,
        false,
      ),
      LD_FLAG_TIMEOUT_MS,
    )

    // A misconfigured non-boolean variation must not divert jobs.
    const parsed = z.boolean().safeParse(useQueue)
    return parsed.success && parsed.data === true
  } catch (error) {
    logger.warn('Failed to read the use-queue-custom-api flag', {
      event: 'use-queue-custom-api-flag-error',
      flowId,
      error: error instanceof Error ? error.message : String(error),
    })

    return false
  }
}

// A for-each fan-out enqueues up to 500 jobs of one pipe at once. One shared lookup keeps them from filling the Postgres pool.
const pendingLookups = new Map<string, Promise<boolean>>()

/** TODO: Delete this helper and its owner lookup after the custom-api queue rollout. */
export const shouldUseCustomApiQueue = async (
  flowId: string,
): Promise<boolean> => {
  const pendingLookup = pendingLookups.get(flowId)

  if (pendingLookup) {
    return await pendingLookup
  }

  const lookup = readFlagForFlow(flowId).finally(() => {
    pendingLookups.delete(flowId)
  })

  pendingLookups.set(flowId, lookup)

  return await lookup
}
