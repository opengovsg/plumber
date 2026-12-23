import { usePostHog } from 'posthog-js/react'
import { useEffect, useState } from 'react'

const TRIGGER_FIRST_PIPE_FLAG = 'trigger-first-pipe'

/**
 * Whether the user is in the `test` arm of the trigger-first pipe experiment.
 *
 * IMPORTANT: pass `recordExposure` only where an empty pipe is shown. Exposures
 * from other editor screens would dilute the experiment with existing pipes.
 */
export function useIsTriggerFirstPipe(recordExposure = false): boolean {
  const posthog = usePostHog()

  const [variant, setVariant] = useState(() =>
    posthog.getFeatureFlag(TRIGGER_FIRST_PIPE_FLAG, { send_event: false }),
  )

  useEffect(
    () =>
      posthog.onFeatureFlags(() =>
        setVariant(
          posthog.getFeatureFlag(TRIGGER_FIRST_PIPE_FLAG, {
            send_event: recordExposure,
          }),
        ),
      ),
    [posthog, recordExposure],
  )

  return variant === 'test'
}
