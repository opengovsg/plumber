import type { ChatStatus } from 'ai'
import { usePostHog } from 'posthog-js/react'
import { useCallback, useEffect, useMemo, useRef } from 'react'

import type { CustomUIMessage } from './useChatStream'

interface UseChatStreamAnalyticsOptions {
  messages: CustomUIMessage[]
  status: ChatStatus
  hasHitStepLimit: boolean
}

export function useChatStreamAnalytics({
  messages,
  status,
  hasHitStepLimit,
}: UseChatStreamAnalyticsOptions) {
  const posthog = usePostHog()

  // A turn stopped before its metadata arrived has no trace, and must not borrow an earlier turn's.
  const lastAssistantTraceId = useMemo(() => {
    const lastMessage = messages.at(-1)
    return lastMessage?.role === 'assistant'
      ? lastMessage.metadata?.traceId
      : undefined
  }, [messages])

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
      trace_id: lastAssistantTraceId,
    })
  }, [lastAssistantTraceId, posthog])

  // Leaving the page or starting a new chat also cancels, so only a live stream counts as a stop.
  const captureStop = useCallback(() => {
    if (status === 'submitted' || status === 'streaming') {
      posthog?.capture('ai_builder:stream_stopped')
    }
  }, [posthog, status])

  return { captureRetry, captureStop }
}
