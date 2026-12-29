import type { ChatStatus } from 'ai'
import { usePostHog } from 'posthog-js/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { CustomUIMessage } from './useChatStream'

interface UseChatStreamAnalyticsOptions {
  messages: CustomUIMessage[]
  status: ChatStatus
  hasHitStepLimit: boolean
}

export const useChatStreamAnalytics = ({
  messages,
  status,
  hasHitStepLimit,
}: UseChatStreamAnalyticsOptions) => {
  const posthog = usePostHog()

  const lastAssistantTraceId = useMemo(() => {
    const lastMessage = messages.at(-1)

    return lastMessage?.role === 'assistant'
      ? lastMessage.metadata?.traceId
      : undefined
  }, [messages])

  // A retry reuses the previous attempt's assistant message, so its trace is stale until new metadata arrives.
  const [staleTraceId, setStaleTraceId] = useState<string | undefined>()
  const previousStatusRef = useRef(status)
  useEffect(() => {
    if (status === 'submitted' && previousStatusRef.current !== 'submitted') {
      setStaleTraceId(lastAssistantTraceId)
    }

    previousStatusRef.current = status
  }, [lastAssistantTraceId, status])

  const attemptTraceId =
    lastAssistantTraceId === staleTraceId ? undefined : lastAssistantTraceId

  // A restored chat starts at the step limit, so its turn must not be counted again.
  const stepLimitTraceIdRef = useRef(
    hasHitStepLimit ? lastAssistantTraceId : undefined,
  )

  useEffect(() => {
    if (
      hasHitStepLimit &&
      stepLimitTraceIdRef.current !== lastAssistantTraceId
    ) {
      stepLimitTraceIdRef.current = lastAssistantTraceId
      posthog?.capture('ai_builder:step_limit_reached', {
        trace_id: lastAssistantTraceId,
      })
    }
  }, [hasHitStepLimit, lastAssistantTraceId, posthog])

  const captureRetry = useCallback(() => {
    posthog?.capture('ai_builder:retry_clicked', {
      trace_id: attemptTraceId,
    })
  }, [attemptTraceId, posthog])

  // Leaving the page or starting a new chat also cancels, so only a live stream counts as a stop.
  const captureStop = useCallback(() => {
    if (status === 'submitted' || status === 'streaming') {
      posthog?.capture('ai_builder:stream_stopped')
    }
  }, [posthog, status])

  return { captureRetry, captureStop }
}
