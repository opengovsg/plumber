import { sumCacheWriteInputTokens } from './cache-breakpoints'

interface CallUsageStep {
  finishReason?: string
  usage: { inputTokens?: number; cachedInputTokens?: number }
  providerMetadata?: { anthropic?: Record<string, unknown> }
}

export interface CallUsage {
  lastCallInputUsage?: number
  peakCallInputUsage?: number
}

/**
 * Returns one model call's full prompt size, or undefined when the call reported no usage.
 *
 * On Bedrock Anthropic, inputTokens excludes cache reads and writes, and only provider metadata reports writes.
 */
export const callInputUsage = (step: CallUsageStep): number | undefined => {
  const writes = step.providerMetadata?.anthropic?.cacheCreationInputTokens

  if (
    step.usage.inputTokens === undefined &&
    step.usage.cachedInputTokens === undefined &&
    typeof writes !== 'number'
  ) {
    return undefined
  }

  return (
    (step.usage.inputTokens ?? 0) +
    (step.usage.cachedInputTokens ?? 0) +
    sumCacheWriteInputTokens([step])
  )
}

/**
 * Tracks the last and peak model call prompt size across one turn.
 *
 * IMPORTANT: a turn whose final request fails ends with a finish reason no recorded call returned. Its last call is then unknown.
 */
export const createCallUsageTracker = () => {
  let lastCall: { usage?: number; finishReason?: string } | undefined
  let peakCallInputUsage: number | undefined

  return {
    record: (part: { type: string } & Partial<CallUsageStep>) => {
      if (part.type !== 'finish-step' || part.usage === undefined) {
        return
      }

      const usage = callInputUsage({ ...part, usage: part.usage })

      lastCall = { usage, finishReason: part.finishReason }

      if (usage !== undefined) {
        peakCallInputUsage = Math.max(peakCallInputUsage ?? 0, usage)
      }
    },
    usage: (turnFinishReason: string | undefined): CallUsage => {
      const lastCallInputUsage =
        lastCall !== undefined && lastCall.finishReason === turnFinishReason
          ? lastCall.usage
          : undefined

      return {
        ...(lastCallInputUsage !== undefined && { lastCallInputUsage }),
        ...(peakCallInputUsage !== undefined && { peakCallInputUsage }),
      }
    },
  }
}

export const summarizeCallUsage = (
  steps: CallUsageStep[],
  turnFinishReason: string | undefined,
): CallUsage => {
  const tracker = createCallUsageTracker()

  for (const step of steps) {
    tracker.record({ type: 'finish-step', ...step })
  }

  return tracker.usage(turnFinishReason)
}
