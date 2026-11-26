import type { IGlobalVariable } from '@plumber/types'

import { getTemplateData } from '../common/get-template-data'

export const processMissingFields = async (
  $: IGlobalVariable,
): Promise<string[]> => {
  try {
    const { data } = await getTemplateData($)

    if (!data?.fields) {
      return []
    }

    const allTemplateFields: string[] = data.fields

    // follows subfield format for letterParams which is { field: string, value: string }
    const inputTemplateFields = $.step.parameters.letterParams as Record<
      string,
      string
    >[]

    // perform filter for fields that don't exist
    const inputFieldsSet = new Set<string>()

    for (const param of inputTemplateFields) {
      inputFieldsSet.add(param['field'])
    }

    return allTemplateFields.filter((field) => !inputFieldsSet.has(field))
  } catch {
    // not crucial so we don't alarm the user and return an empty array for the missing fields instead
    return []
  }
}
