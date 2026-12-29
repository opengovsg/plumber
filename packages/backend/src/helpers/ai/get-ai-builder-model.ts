import type { LanguageModelV2 } from '@ai-sdk/provider'
import { z } from 'zod'

import appConfig from '@/config/app'
import logger from '@/helpers/logger'
import { haikuModel, model } from '@/helpers/pair'
import { captureServerEvent } from '@/helpers/server-events'

import { posthogClient } from './posthog-client'

export const AI_BUILDER_MODEL_EXPERIMENT_FLAG = 'ai-builder-haiku-vs-sonnet'

const FLAG_TIMEOUT_MS = 1000

const variantSchema = z.enum(['control', 'haiku'])

export type AiBuilderModelVariant = z.infer<typeof variantSchema>

export type AiBuilderModel =
  | { enrolled: true; variant: AiBuilderModelVariant; model: LanguageModelV2 }
  | { enrolled: false; model: LanguageModelV2 }

const UNENROLLED: AiBuilderModel = { enrolled: false, model }

const evaluateVariant = async (
  distinctId: string,
): Promise<AiBuilderModelVariant | undefined> => {
  if (!posthogClient) {
    return undefined
  }

  let timeout: NodeJS.Timeout | undefined

  try {
    const value = await Promise.race([
      // IMPORTANT: a lookup that resolves after the timeout must not record an exposure for a model the turn did not use.
      posthogClient.getFeatureFlag(
        AI_BUILDER_MODEL_EXPERIMENT_FLAG,
        distinctId,
        {
          sendFeatureFlagEvents: false,
        },
      ),
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), FLAG_TIMEOUT_MS)
      }),
    ])

    const parsed = variantSchema.safeParse(value)

    return parsed.success ? parsed.data : undefined
  } catch (error) {
    logger.warn('Failed to evaluate AI Builder model experiment flag', {
      error: error instanceof Error ? error.message : String(error),
    })

    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

const recordExposure = (
  distinctId: string,
  variant: AiBuilderModelVariant,
): void => {
  captureServerEvent({
    distinctId,
    event: '$feature_flag_called',
    properties: {
      $feature_flag: AI_BUILDER_MODEL_EXPERIMENT_FLAG,
      $feature_flag_response: variant,
      [`$feature/${AI_BUILDER_MODEL_EXPERIMENT_FLAG}`]: variant,
    },
  })
}

/**
 * Picks the AI Builder chat model for a user from the PostHog experiment.
 *
 * IMPORTANT: this records the user's experiment exposure, so call it only when serving a chat turn.
 */
export const getAiBuilderModel = async (
  distinctId: string,
): Promise<AiBuilderModel> => {
  // All envs share one PostHog project, so local dev must not record exposures.
  if (!haikuModel || appConfig.isDev) {
    return UNENROLLED
  }

  const variant = await evaluateVariant(distinctId)

  if (variant === undefined) {
    return UNENROLLED
  }

  recordExposure(distinctId, variant)

  return {
    enrolled: true,
    variant,
    model: variant === 'haiku' ? haikuModel : model,
  }
}
