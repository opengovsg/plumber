import type { IGlobalVariable } from '@plumber/types'

import { UNSUPPORTED_FIELDS } from './constants'

export interface GatherSGCaseField {
  name: string
  type: string
  optional: boolean
}

interface GatherSGCaseFields {
  data: {
    uuid: string
    name: string
    version: number
    fields: GatherSGCaseField[]
  }
}

export const fetchCaseFields = async ({
  $,
  caseTypeUuid,
}: {
  $: IGlobalVariable
  caseTypeUuid: string
}) => {
  const { data } = await $.http.get<GatherSGCaseFields>(
    `/caseTypes/:caseTypeUuid`,
    {
      urlPathParams: { caseTypeUuid },
    },
  )

  const filteredFields = data.data.fields.filter(
    ({ type }: GatherSGCaseField) => !UNSUPPORTED_FIELDS.includes(type),
  )

  const attachmentFields = data.data.fields.filter(
    ({ type }: GatherSGCaseField) => type === 'attachment',
  )

  return {
    filteredFields,
    attachmentFields,
    caseTypeName: data.data.name,
  }
}
