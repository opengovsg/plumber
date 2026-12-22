import type { AttributeValue } from '@opentelemetry/api'
import { generateObject as AiSdkGenerateObject } from 'ai'
import type z from 'zod'

import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import { model, structuredOutputProviderOptions } from '@/helpers/pair'

import { getModelErrorKind } from './get-model-error-kind'
import { getModelErrorLogFields } from './get-model-error-log-fields'

const generateObject = async <TSchema extends z.ZodObject>(
  prompt: string,
  schema: TSchema,
  metadata: Record<string, AttributeValue>,
): Promise<z.infer<TSchema>> => {
  try {
    const { object } = await AiSdkGenerateObject<
      TSchema,
      'object',
      z.infer<TSchema>
    >({
      model,
      schema,
      providerOptions: structuredOutputProviderOptions,
      system:
        "Based on the user's prompt, generate an object that adheres to the provided schema.",
      prompt,
      experimental_telemetry: {
        isEnabled: true,
        functionId: 'pair-action-generate-object',
        metadata,
      },
    })

    return object
  } catch (error) {
    logger.error('Failed to generate object', {
      ...getModelErrorLogFields(error),
      ...metadata,
    })
    throw new StepError({
      name: 'Failed to process prompt',
      solution: 'Please try again.',
      kind: getModelErrorKind(error),
    })
  }
}

export default generateObject
