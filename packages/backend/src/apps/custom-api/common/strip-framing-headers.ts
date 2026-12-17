import { TBeforeRequest } from '@plumber/types'

import logger from '@/helpers/logger'

import { isFramingHeaderName } from './framing-headers'

const stripFramingHeaders: TBeforeRequest = async ($, requestConfig) => {
  const strippedNames: string[] = []

  for (const name of Object.keys(requestConfig.headers.toJSON())) {
    if (isFramingHeaderName(name)) {
      requestConfig.headers.delete(name)
      strippedNames.push(name.trim().toLowerCase())
    }
  }

  // Finds pipes that relied on these headers. Never log values, which can hold credentials.
  if (strippedNames.length > 0) {
    logger.warn('Stripped framing headers from Custom API request', {
      event: 'custom-api-framing-headers-stripped',
      headerNames: strippedNames,
      flowId: $.flow?.id,
      stepId: $.step?.id,
      executionId: $.execution?.id,
    })
  }

  return requestConfig
}

export default stripFramingHeaders
