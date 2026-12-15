import type { IGlobalVariable } from '@plumber/types'

import HttpError from '@/errors/http'

import { getEnvironmentFromApiKey, PaySgEnvironment } from '../common/api'
import { validateAuthData } from './auth-data'

export default async function verifyCredentials(
  $: IGlobalVariable,
): Promise<void> {
  const authData = validateAuthData($)

  try {
    await $.http.get(
      '/v1/payment-services/:paymentServiceId/payments?limit=1',
      {
        urlPathParams: {
          paymentServiceId: authData.paymentServiceId,
        },
      },
    )
  } catch (error) {
    if (
      error instanceof HttpError &&
      (error.response.status === 401 || error.response.status === 403)
    ) {
      throw new Error('Invalid credentials', { cause: error })
    }

    throw new Error('Unable to validate payment service id and api key', {
      cause: error,
    })
  }

  const env = getEnvironmentFromApiKey($.auth.data?.apiKey as string)
  let labelSuffix: string | null = null

  switch (env) {
    case PaySgEnvironment.Live: {
      labelSuffix = ' [LIVE]'
      break
    }

    case PaySgEnvironment.Staging: {
      labelSuffix = ' [STAGING]'
      break
    }
  }

  await $.auth.set({
    screenName: ($.auth.data.screenName as string)?.endsWith(labelSuffix)
      ? authData.screenName
      : `${authData.screenName}${labelSuffix}`,
    env,
  })
}
