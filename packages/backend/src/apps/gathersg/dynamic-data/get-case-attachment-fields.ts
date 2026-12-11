import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import HttpError from '@/errors/http'
import StepError from '@/errors/step'

import { readStepErrorName } from '../common/case-identifier'
import { fetchCaseFields } from '../common/fetch-case-fields'
import type { GatherSGCaseField } from '../common/fetch-case-fields'
import type { GatherSGCase, GatherSGError } from '../common/types'
import { resolveCaseUuid } from './get-case-fields'

const dynamicData: IDynamicData = {
  key: 'getCaseAttachmentFields',
  name: 'Get Case Attachment Fields',
  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    try {
      const { caseUuid } = $.step.parameters
      const computedCaseUuid = await resolveCaseUuid($, caseUuid)

      if (!computedCaseUuid) {
        return { data: [] }
      }

      // Resolve the case type uuid from the case, then fetch its fields.
      const { data: caseData } = await $.http.get<{ data: GatherSGCase }>(
        `/cases/:caseUuid`,
        { urlPathParams: { caseUuid: computedCaseUuid } },
      )

      const { attachmentFields } = await fetchCaseFields({
        $,
        caseTypeUuid: caseData.data.type.uuid,
      })

      return {
        data: attachmentFields.map((field: GatherSGCaseField) => ({
          name: field.name,
          value: field.name,
        })),
      }
    } catch (error) {
      if (error instanceof StepError) {
        return { data: [], error: { message: readStepErrorName(error) } }
      }

      if (error instanceof HttpError && error.response?.status === 404) {
        const { message, code } =
          (error.response.data.error as GatherSGError) ?? {}

        if (code === 'RESOURCE_NOT_FOUND') {
          return { data: [], error: { message } }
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
