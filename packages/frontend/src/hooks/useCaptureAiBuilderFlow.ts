import type { IFlow } from '@plumber/types'
import { usePostHog } from 'posthog-js/react'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

import {
  clearAiBuilderEventFlow,
  setAiBuilderEventFlow,
} from '@/helpers/editor-event-context'

/**
 * Tags every event captured while viewing an AI-builder-created flow, so
 * analytics on this flow stay attributable even on visits after the
 * initial AI builder hand-off.
 */
export const useCaptureAiBuilderFlow = (flow: IFlow | undefined): void => {
  const posthog = usePostHog()
  const [searchParams] = useSearchParams()
  const isFromAiBuilder = searchParams.get('from') === 'ai-builder'
  const aiBuilderTraceId = flow?.config?.aiBuilderConfig?.traceId

  useEffect(() => {
    if (!aiBuilderTraceId) {
      return
    }

    setAiBuilderEventFlow(isFromAiBuilder)
    posthog.capture('ai_builder:editing_flow')

    return clearAiBuilderEventFlow
  }, [aiBuilderTraceId, isFromAiBuilder, posthog])
}
