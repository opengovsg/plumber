import type { IRawAction } from '@plumber/types'
import TurndownService from 'turndown'
import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import StepError, { GenericSolution } from '@/errors/step'
import logger from '@/helpers/logger'

import { connectedAuthDataSchema } from '../../auth/schema'
import {
  encodeOutputKeys,
  getAssistantDataOutMetadata,
} from '../../common/assistant-output'
import { invokeAssistant } from '../../common/assistants-api'
import { DEFAULT_PROMPT_VALUES, PROMPT_PRESETS } from '../../common/constants'
import { getRunError } from './get-run-error'

const turndownService = new TurndownService()

const parametersSchema = z.object({
  prompt: z
    .string({ error: 'Enter what your Pair assistant should do' })
    .trim()
    .min(1, 'Enter what your Pair assistant should do'),
})

const action: IRawAction = {
  name: 'Pair assistant',
  key: 'assistant',
  description: 'Use your own Pair assistant with its knowledge base',
  linkToGuide: 'https://guide.plumber.gov.sg/user-guides/actions/pair',
  arguments: [
    {
      label: 'What should your Pair assistant do?',
      key: 'prompt',
      type: 'rich-text' as const,
      required: true,
      variables: true,
      placeholder: 'Type in your prompt to your assistant here',
      customRteMenuOptions: [],
      presets: PROMPT_PRESETS.map((preset) => ({
        key: preset.key,
        label: preset.label,
        description: preset.description,
        assignments: [
          { fieldKey: 'prompt', value: DEFAULT_PROMPT_VALUES[preset.key] },
        ],
      })),
    },
  ],

  getDataOutMetadata: getAssistantDataOutMetadata,

  async run($) {
    const parameters = parametersSchema.safeParse($.step.parameters)

    if (parameters.success === false) {
      throw new StepError({
        name: fromZodError(parameters.error).details[0].message,
        solution: GenericSolution.ReconfigureInvalidField,
        kind: 'config',
      })
    }

    const authData = connectedAuthDataSchema.safeParse($.auth.data)

    if (authData.success === false) {
      throw new StepError({
        name: 'Pair assistant is not connected',
        solution: GenericSolution.MalformedConnectionData,
        kind: 'config',
      })
    }

    // The prompt is stored as editor HTML, and models read markdown better.
    const input = turndownService.turndown(parameters.data.prompt).trim()

    if (input === '') {
      throw new StepError({
        name: 'Prompt is empty',
        solution:
          'Check that the variables in your prompt have values in this run.',
        kind: 'config',
      })
    }

    const result = await invokeAssistant($, {
      apiKey: authData.data.apiKey,
      assistantId: authData.data.assistantId,
      input,
    })

    if (result.ok === false) {
      throw await getRunError($, authData.data, result.failure)
    }

    // Pair asks for the invocation id when reporting a problem.
    logger.info('Pair assistant invoked', {
      event: 'pair-assistant-invoked',
      invocationId: result.data.invocationId,
      flowId: $.flow.id,
      stepId: $.step.id,
      executionId: $.execution.id,
    })

    $.setActionItem({ raw: encodeOutputKeys(result.data.output) })
  },
}

export default action
