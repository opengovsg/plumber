import { BLOCK_CHECK_STEP_FLAG } from '@/config/flags'
import { getLdFlagValue } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'

/**
 * Fails open, because a LaunchDarkly client that failed to start rejects every
 * call and would otherwise block Check step for good.
 */
export const isCheckStepBlocked = async (
  userEmail: string | null,
): Promise<boolean> => {
  try {
    return (
      (await getLdFlagValue<boolean>(
        BLOCK_CHECK_STEP_FLAG,
        userEmail,
        false,
      )) === true
    )
  } catch (error) {
    logger.warn('Failed to read the block-check-step flag', {
      event: 'block-check-step-flag-error',
      error: error instanceof Error ? error.message : String(error),
    })

    return false
  }
}
