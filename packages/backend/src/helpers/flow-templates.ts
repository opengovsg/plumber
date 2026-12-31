import type {
  IApp,
  IFlowTemplateConfig,
  IJSONObject,
  ITemplateStep,
} from '@plumber/types'
import get from 'lodash.get'

import apps from '@/apps'
import { isMrfSubmissionStep } from '@/apps/toolbox/common/constants'
import { validateEndStepWrite } from '@/apps/toolbox/common/validate-end-step'
import { TEMPLATES } from '@/db/storage'
import {
  STEP_ID_KEY,
  STEP_ID_PLACEHOLDER,
  USER_EMAIL_KEY,
} from '@/db/storage/constants'
import type {
  FlowConfig,
  StepConfig,
} from '@/graphql/__generated__/types.generated'
import { getStepVersion } from '@/helpers/get-step-version'
import { assertStepParametersWithinLimits } from '@/helpers/step-parameter-limits'
import Flow from '@/models/flow'
import Template from '@/models/template'
import type User from '@/models/user'

import logger from './logger'
import type { TemplateDataCleanup } from './template-data'
import { getTemplateDataHandler } from './template-data'
import { remapTemplateStepConfig } from './template-step-config'

// e.g. <<user_email>>, <<tile_col_data_2.Email>> to avoid clashes with {{step.}}
const PLACEHOLDER_REGEX = /<<([a-zA-Z0-9_.? ]+)>>/g
const FORM_ID_LENGTH = 24

const CREATE_APP_EVENT_KEY = (appKey?: string, eventKey?: string) => {
  if (!appKey && !eventKey) {
    return '' // for empty step
  }

  return `${appKey}_${eventKey}`
}

const validateAppAndEventKey = (step: ITemplateStep, templateName: string) => {
  let app: IApp | undefined
  const { position, appKey, eventKey } = step

  if (appKey) {
    app = apps[appKey]

    if (!app) {
      throw new Error(
        `Invalid app key for ${templateName} template at step ${position}`,
      )
    }
  }

  if (step.templateData) {
    const handler = getTemplateDataHandler(appKey, eventKey)

    if (!handler?.schema.safeParse(step.templateData).success) {
      throw new Error(
        `Invalid template data for ${templateName} template at step ${position}`,
      )
    }
  }

  if (eventKey) {
    // Matches createFlowFromTemplate, which makes position 1 the trigger.
    const events = position === 1 ? app?.triggers : app?.actions
    const event = events?.find((event) => event.key === eventKey)

    if (!event) {
      throw new Error(
        `Invalid event key for ${templateName} template at step ${position}`,
      )
    }
  }
}

/**
 * Checks block boundaries and rejection branches with placeholders as step ids.
 *
 * Template positions become the inserted step positions, so this matches a
 * check on the created flow.
 */
export const validateTemplateTopology = (
  steps: ITemplateStep[],
  templateId: string,
) => {
  const placeholderIdMap = Object.fromEntries(
    steps.map(({ position }) => [
      STEP_ID_PLACEHOLDER(position),
      STEP_ID_PLACEHOLDER(position),
    ]),
  )

  const flowSteps = steps
    .map(({ position, appKey, eventKey, config }) => ({
      id: STEP_ID_PLACEHOLDER(position),
      position,
      appKey,
      key: eventKey,
      config: remapTemplateStepConfig(config ?? {}, placeholderIdMap),
    }))
    .sort((a, b) => a.position - b.position)

  for (const step of flowSteps) {
    const { approval } = step.config

    if (approval) {
      const owner = flowSteps.find(
        (candidate) => candidate.id === approval.stepId,
      )

      if (!isMrfSubmissionStep(owner)) {
        throw new Error('Template rejection branch must reference an MRF step')
      }
    }

    if (step.config.endStepId !== undefined) {
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: step.id,
        endStepId: step.config.endStepId,
        flowId: templateId,
      })
    }
  }
}

/**
 * This is a recursive function as parameters could be an object, array or string.
 * Converts all placeholders with the data value associated based on the map
 * E.g.
 * Placeholder replacement map:
 * {
 *  user_email: test@open.gov.sg,
 *  tile_table_id_2: '123',
 *  tile_col_data_2: {
 *    name: 'jack',
 *    email: 'jack@open.gov.sg',
 *  }
 * }
 *
 * Parameters before:
 * {
 *  body: This is my email: <<user_email>>, this is my table id: <<tile_table_id_2>>
 *  body2: Row name: <<tile_col_data_2.name>>, row email: <<tile_col_data_2.email>>
 * }
 *
 * Parameters after replacement:
 * {
 *  body: This is my email: test@open.gov.sg, this is my table id: 123
 *  body2: Row name: jack, row email: jack@oopen.gov.sg
 * }
 */
const replacePlaceholdersInParameters = (
  parameters: IJSONObject,
  placeholderReplacementMap: IJSONObject,
): IJSONObject => {
  // Iterate over each key in the object or array
  for (const [key, value] of Object.entries(parameters)) {
    if (typeof value === 'object' && value !== null) {
      // If the value is another object or array, recurse into it
      parameters[key] = replacePlaceholdersInParameters(
        value as IJSONObject,
        placeholderReplacementMap,
      )
    } else if (typeof value === 'string') {
      parameters[key] = replaceAllPlaceholdersInValue(
        value,
        placeholderReplacementMap,
      )
    }
  }

  return parameters
}

const replaceAllPlaceholdersInValue = (
  value: string,
  placeholderReplacementMap: IJSONObject,
): string =>
  // Remove the '<<' and '>>' using the captured group directly
  value.replaceAll(
    PLACEHOLDER_REGEX,
    (match: string, capturedGroup: string) => {
      const placeholderId = capturedGroup.trim() // Remove any accidental spaces

      // placeholder could be nested with the dot notation e.g. tiles column data
      // use lodash `get` function to go into nested objects
      const replacementValue = get(
        placeholderReplacementMap,
        placeholderId,
        null,
      )

      return replacementValue === null ? match : String(replacementValue)
    },
  )

// Postgres answers COMMIT with ERROR only after rolling back. FATAL can follow
// a local commit, and a lost connection leaves the outcome unknown.
const isRolledBackCommitError = (error: unknown): boolean => {
  const { severity, nativeError } = (error ?? {}) as {
    severity?: unknown
    nativeError?: { severity?: unknown }
  }

  return (severity ?? nativeError?.severity) === 'ERROR'
}

const cleanUpTemplateData = async ({
  cleanups,
  commitStarted,
  error,
  templateId,
}: {
  cleanups: TemplateDataCleanup[]
  commitStarted: boolean
  error: unknown
  templateId: string
}): Promise<void> => {
  if (cleanups.length === 0) {
    return
  }

  const resourceIds = cleanups.map((cleanup) => cleanup.resourceId)

  if (commitStarted && !isRolledBackCommitError(error)) {
    logger.error('Kept template data after a commit with an unknown outcome', {
      event: 'templated-flow-cleanup-skipped',
      templateId,
      resourceIds,
    })

    return
  }

  const results = await Promise.allSettled(
    cleanups.map(async (cleanup) => await cleanup.run()),
  )

  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      logger.error('Unable to clean up template data', {
        event: 'templated-flow-cleanup-failed',
        templateId,
        resourceId: resourceIds[index],
        cleanupError: result.reason,
      })
    }
  }
}

/**
 * IMPORTANT:
 * Right now, some parameters have to be replaced dynamically.
 * 1. <<user_email>> will be replaced with the actual user email
 * 2. <<tile_col_data_N.col_name>>, the column name value will be replaced with the col id
 *    of the tile created by the step at position N.
 * 3. <<tile_table_id_N>> will be replaced with the id of the tile created by the step at position N
 *    <<tile_col_pos_N.i>> works like 2., but refers to the column at index i.
 * 4. <<step_id_position>>, this will be replaced by one of the newly created template step id
 *
 * To create a new placeholder in the template:
 * In constants.ts file:
 *  - Add a key for the placeholder in constant.ts e.g. user_email
 *  - Add a new placeholder based on the key in i.e. <<user_email>>
 *
 * In this function:
 *  - Add data for this key in the `placeholderReplacementMap`, or return it
 *    from a template data handler in ./template-data
 *
 * Note: A nested placeholder would be needed if data is nested
 * Refer to <<tile_col_data_N.col_name>> for an example.
 */
export const createFlowFromTemplate = async (
  templateId: string,
  user: User,
): Promise<Flow> => {
  const template =
    TEMPLATES.find((template) => template.id === templateId) ??
    (await Template.findOneById(templateId))

  // prevents user from creating any new template
  if (!template) {
    throw new Error('Invalid template id input')
  }

  const { name: flowName, steps } = template

  // IMPORTANT: validate before handling template data, whose writes may be outside trx.
  for (const templateStep of steps) {
    validateAppAndEventKey(templateStep, flowName)
  }

  validateTemplateTopology(steps, templateId)

  const cleanups: TemplateDataCleanup[] = []
  const addCleanup = (cleanup: TemplateDataCleanup): void => {
    cleanups.push(cleanup)
  }
  // Set once the callback returns, so a later rejection came from COMMIT.
  let commitStarted = false

  // transaction will insert flow and steps
  return await Flow.transaction(async (trx) => {
    const placeholderReplacementMap: IJSONObject = {
      [USER_EMAIL_KEY]: user.email,
    }

    // Handle all template data before inserting steps, since any step may
    // reference resources created for a later step.
    // Check before template data handlers create resources outside the transaction.
    for (const { parameters } of steps) {
      assertStepParametersWithinLimits(parameters)
    }

    let dataTemplateConfig: Partial<IFlowTemplateConfig> = {}

    for (const { position, appKey, eventKey, templateData } of steps) {
      if (!templateData) {
        continue
      }

      const handler = getTemplateDataHandler(appKey, eventKey)

      // validateAppAndEventKey already rejects this, before any handler runs.
      if (!handler) {
        throw new Error(`Invalid template data at step ${position}`)
      }

      const { placeholders, templateConfig } = await handler.create({
        user,
        templateData,
        position,
        trx,
        addCleanup,
      })

      Object.assign(placeholderReplacementMap, placeholders)
      // The first step to set a key wins.
      dataTemplateConfig = { ...templateConfig, ...dataTemplateConfig }
    }

    const formUrl = steps[0]?.sampleUrl ?? ''
    const formId = formUrl.slice(-FORM_ID_LENGTH)

    const flow = await user.$relatedQuery('flows', trx).insert({
      name: flowName,
      config: {
        templateConfig: {
          ...dataTemplateConfig,
          templateId,
          ...(formId && {
            formId,
          }),
        },
      } satisfies FlowConfig,
    })

    const templateStepIdMap: Record<string, string> = {}

    // step could have app or event key to be null due to if-then
    for (const templateStep of steps) {
      const { position, appKey, eventKey, parameters } = templateStep

      // replace all placeholder parameters in action steps only
      const updatedParameters = replacePlaceholdersInParameters(
        structuredClone(parameters ?? {}),
        placeholderReplacementMap,
      )

      // add step template config only if help message exists for the app-event
      const appEventKey = CREATE_APP_EVENT_KEY(appKey, eventKey)

      const step = await flow.$relatedQuery('steps', trx).insert({
        type: position === 1 ? 'trigger' : 'action',
        position,
        appKey,
        key: eventKey,
        parameters: updatedParameters,
        version: getStepVersion(appKey, eventKey),
        updatedBy: user.id,
        config: {
          templateConfig: {
            appEventKey,
          },
          ...structuredClone(templateStep.config ?? {}),
        } satisfies StepConfig,
      })

      placeholderReplacementMap[STEP_ID_KEY(position)] = step.id
      templateStepIdMap[STEP_ID_PLACEHOLDER(position)] = step.id
    }

    // Block boundaries can reference later steps or the block itself.
    const flowSteps = await flow
      .$relatedQuery('steps', trx)
      .orderBy('position', 'asc')

    for (const step of flowSteps) {
      step.config = remapTemplateStepConfig(step.config, templateStepIdMap)

      if (step.config.endStepId !== undefined || step.config.approval) {
        await step.$query(trx).patch({ config: step.config })
      }
    }

    logger.info('Flow created from template', {
      event: 'templated-flow-request',
      flowId: flow.id,
      flowName: flow.name,
      templateId,
    })

    commitStarted = true

    return flow
  }).catch(async (error: unknown) => {
    await cleanUpTemplateData({ cleanups, commitStarted, error, templateId })
    throw error
  })
}
