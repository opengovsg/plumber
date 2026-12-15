import { USE_LETTERSG_QUEUE_FLAG } from '@/config/flags'
import { getLdFlagValue } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'
import Flow from '@/models/flow'

/**
 * Falls back to the main queue, because the main worker always runs lettersg jobs.
 * TODO: Delete this helper and its owner lookup after the LetterSG queue rollout.
 */
export const shouldUseLettersgQueue = async (
  flowId: string,
): Promise<boolean> => {
  try {
    const flow = await Flow.query().findById(flowId).withGraphJoined('user')

    const useQueue = await getLdFlagValue<boolean>(
      USE_LETTERSG_QUEUE_FLAG,
      flow?.user?.email ?? null,
      false,
    )

    // A misconfigured non-boolean variation must not divert jobs.
    return useQueue === true
  } catch (error) {
    logger.warn('Failed to read the use-queue-lettersg flag', {
      event: 'use-queue-lettersg-flag-error',
      flowId,
      error: error instanceof Error ? error.message : String(error),
    })

    return false
  }
}
