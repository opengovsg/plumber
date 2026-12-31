import type { IJSONObject } from '@plumber/types'

import { lookupStepDefinition } from '@/services/step-definition'

const getFlowOwnerEmailFieldKeys = (
  appKey?: string,
  key?: string,
): string[] => {
  if (!appKey || !key) {
    return []
  }

  const lookup = lookupStepDefinition(appKey, key, 'action')

  if (lookup.kind === 'unknown') {
    return []
  }

  return (lookup.definition.arguments ?? [])
    .filter((field) => field.defaultsToFlowOwnerEmail === true)
    .map((field) => field.key)
}

/**
 * Lets AI Builder create a step whose required fields are already filled,
 * since it cannot see the pipe owner's email.
 */
export const fillFlowOwnerEmailDefaults = async ({
  appKey,
  key,
  parameters,
  getFlowOwnerEmail,
}: {
  appKey?: string
  key?: string
  parameters: IJSONObject
  getFlowOwnerEmail: () => Promise<string>
}): Promise<IJSONObject> => {
  const emptyKeys = getFlowOwnerEmailFieldKeys(appKey, key).filter(
    (fieldKey) => {
      const value = parameters[fieldKey]

      return typeof value !== 'string' || value.trim() === ''
    },
  )

  if (emptyKeys.length === 0) {
    return parameters
  }

  const ownerEmail = await getFlowOwnerEmail()

  return {
    ...parameters,
    ...Object.fromEntries(emptyKeys.map((fieldKey) => [fieldKey, ownerEmail])),
  }
}
