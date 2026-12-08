import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import HttpError from '@/errors/http'
import StepError from '@/errors/step'
import { VARIABLE_REGEX } from '@/helpers/check-step-parameters'
import { computeForEachParameters } from '@/helpers/compute-for-each-parameters'
import computeParameters from '@/helpers/compute-parameters'
import { getTestExecutionSteps } from '@/helpers/get-test-execution-steps'

import {
  isCaseRef,
  readStepErrorName,
  resolveCaseIdentifier,
} from '../common/case-identifier'
import type { GatherSGSelectionType } from '../common/constants'
import {
  GATHERSG_EMAIL_TYPES,
  GATHERSG_NUMBER_TYPES,
  GATHERSG_SELECTION_TYPES,
} from '../common/constants'
import type { GatherSGCaseField } from '../common/fetch-case-fields'
import { fetchCaseFields } from '../common/fetch-case-fields'
import type { GatherSGCase, GatherSGError } from '../common/types'

export const getCaseUuidFromVariable = async (
  $: IGlobalVariable,
  variable: string,
) => {
  const testExecutionSteps = await getTestExecutionSteps($.flow.id)

  if (/items.columns/u.test(variable)) {
    // if variable from for each, then we compute slightly differently
    const stepIdAndKeyPath = variable.replaceAll(
      /\{\{step.|\}\}/gu,
      '',
    ) as string
    const [stepId, ...keyPaths] = stepIdAndKeyPath.split('.')

    const executionStep = testExecutionSteps.find(
      (executionStep) => executionStep.stepId === stepId,
    )

    if (!executionStep) {
      return ''
    }

    return computeForEachParameters({
      data: executionStep?.dataOut ?? {},
      keyPath: keyPaths.join('.'),
      executionSteps: testExecutionSteps,
      executionStep,
      stepId,
      forEachContext: {
        executionStepMetadata: testExecutionSteps[0].metadata,
        forEachStepPosition: 0,
        isForEachStep: true,
        stepPositions: {
          [stepId]: 0,
        },
      },
    })
  }

  const { caseUuid } = computeParameters(
    { caseUuid: variable },
    testExecutionSteps,
  )

  return caseUuid
}

/**
 * Resolves a pasted UUID or a step variable. Returns '' when the source
 * step is gone so callers skip GET /cases/:caseUuid.
 * urlcat throws on empty path params and GraphQL turns that into a full-page error.
 */
export const resolveCaseUuid = async (
  $: IGlobalVariable,
  caseUuid: unknown,
): Promise<string> => {
  if (typeof caseUuid !== 'string' || !caseUuid.trim()) {
    return ''
  }

  const resolved = caseUuid.match(`^${VARIABLE_REGEX.source}$`)
    ? await getCaseUuidFromVariable($, caseUuid)
    : caseUuid

  if (typeof resolved !== 'string') {
    return ''
  }

  const trimmed = resolved.trim()

  if (!trimmed) {
    return ''
  }

  // Field dropdowns call GET /cases/:caseUuid, which rejects a case ref.
  if (isCaseRef(trimmed)) {
    return resolveCaseIdentifier($, trimmed)
  }

  return trimmed
}

const processCaseFields = (
  caseFields: GatherSGCaseField[],
): DynamicDataOutput => ({
  data: caseFields.map((field) => {
    let type: 'string' | 'number' | 'email' | GatherSGSelectionType = 'string'

    if (GATHERSG_NUMBER_TYPES.includes(field.type)) {
      type = 'number'
    } else if (GATHERSG_EMAIL_TYPES.includes(field.type)) {
      type = 'email'
    } else if (
      (GATHERSG_SELECTION_TYPES as readonly string[]).includes(field.type)
    ) {
      // Keep Ownself Gather type keys so autofill sets Dropdown/Checkbox/Radio.
      type = field.type as GatherSGSelectionType
    }

    return {
      name: field.name,
      value: field.name,
      type,
    }
  }),
})

const dynamicData: IDynamicData = {
  key: 'getCaseFields',
  name: 'Get Case Fields',
  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    try {
      const { caseType: caseTypeUuid, caseUuid } = $.step.parameters

      if (caseTypeUuid) {
        // Fetch case fields using the determined case type UUID
        const { filteredFields } = await fetchCaseFields({
          $,
          caseTypeUuid: caseTypeUuid as string,
        })

        return processCaseFields(filteredFields)
      } else if (caseUuid) {
        const computedCaseUuid = await resolveCaseUuid($, caseUuid)

        if (!computedCaseUuid) {
          return { data: [] }
        }

        // use the case uuid to fetch the case data to derive the case type uuid
        const { data: caseData } = await $.http.get<{ data: GatherSGCase }>(
          `/cases/:caseUuid`,
          {
            urlPathParams: { caseUuid: computedCaseUuid },
          },
        )

        const { filteredFields } = await fetchCaseFields({
          $,
          caseTypeUuid: caseData.data.type.uuid,
        })

        return processCaseFields(filteredFields)
      }

      // fallback to return empty array
      // user can still manually input the case field
      return {
        data: [],
      }
    } catch (error) {
      if (error instanceof StepError) {
        return {
          data: [],
          error: { message: readStepErrorName(error) },
        }
      }

      if (error instanceof HttpError) {
        /**
         * error: {
         *  presentable: true,
         *  code: 'RESOURCE_NOT_FOUND',
         *  message: 'Unable to find the case.',
         *  title: 'Resource Not Found'
         * }
         */
        if (error.response?.status === 404) {
          const { message, code } =
            (error.response.data.error as GatherSGError) ?? {}

          if (code === 'RESOURCE_NOT_FOUND') {
            return {
              data: [],
              error: {
                message,
              },
            }
          }
        }
      }

      const message = error instanceof Error ? error.message : undefined

      const code =
        error && typeof error === 'object' && 'code' in error
          ? String(error.code)
          : undefined

      return {
        data: [],
        error: { message: message || code || 'Unknown error' },
      }
    }
  },
}

export default dynamicData
