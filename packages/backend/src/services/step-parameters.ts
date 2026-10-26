import type { IJSONObject } from '@plumber/types'

import apps from '@/apps'

export interface PrepareStepParametersInput {
  appKey: string
  key: string | null | undefined
  parameters: IJSONObject
  version: number
  storedEvent?: { appKey: string; key: string | null | undefined }
}

export interface PreparedStepParameters {
  parameters: IJSONObject
  version: number
}

export function prepareStepParameters({
  appKey,
  key,
  parameters,
  version,
  storedEvent,
}: PrepareStepParametersInput): PreparedStepParameters {
  const transformer = key ? apps[appKey]?.stepTransformer : undefined
  if (!transformer) {
    return { parameters, version }
  }

  // A stored version from a different app or event would mislabel a new step as legacy.
  const isSameEvent =
    !storedEvent || (storedEvent.appKey === appKey && storedEvent.key === key)

  return {
    parameters: isSameEvent
      ? transformer.transformStepParameters(key, parameters, version)
      : parameters,
    version: transformer.getLatestStepVersion(key),
  }
}
