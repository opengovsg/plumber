import type { LanguageModelV2 } from '@ai-sdk/provider'
import { z } from 'zod'

import appConfig from '@/config/app'
import logger from '@/helpers/logger'
import { haikuModel, model } from '@/helpers/pair'

import { posthogClient } from './posthog-client'

export const AI_BUILDER_MODEL_EXPERIMENT_FLAG = 'ai-builder-haiku-vs-sonnet'

const FLAG_TIMEOUT_MS = 1000

const variantSchema = z.enum(['control', 'haiku'])

export type AiBuilderModelVariant = z.infer<typeof variantSchema>

export type AiBuilderModel = {
  variant: AiBuilderModelVariant
  model: LanguageModelV2
}

const CONTROL: AiBuilderModel = { variant: 'control', model }

async function evaluateVariant(
  distinctId: string,
): Promise<AiBuilderModelVariant> {
  if (!posthogClient) {
    return 'control'
  }
  let timeout: NodeJS.Timeout | undefined
  try {
    const value = await Promise.race([
      posthogClient.getFeatureFlag(
        AI_BUILDER_MODEL_EXPERIMENT_FLAG,
        distinctId,
      ),
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), FLAG_TIMEOUT_MS)
      }),
    ])
    const parsed = variantSchema.safeParse(value)
    return parsed.success ? parsed.data : 'control'
  } catch (error) {
    logger.warn('Failed to evaluate AI Builder model experiment flag', {
      error: error instanceof Error ? error.message : String(error),
    })
    return 'control'
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Picks the AI Builder chat model for a user from the PostHog experiment.
 *
 * IMPORTANT: evaluating the flag records the user's experiment exposure, so call it only when serving a chat turn.
 */
export async function getAiBuilderModel(
  distinctId: string,
): Promise<AiBuilderModel> {
  // All envs share one PostHog project, so local dev must not record exposures.
  if (!haikuModel || appConfig.isDev) {
    return CONTROL
  }
  const variant = await evaluateVariant(distinctId)
  return variant === 'haiku' ? { variant, model: haikuModel } : CONTROL
}
