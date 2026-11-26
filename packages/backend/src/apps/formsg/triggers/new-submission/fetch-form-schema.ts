import type { IGlobalVariable } from '@plumber/types'

import logger from '@/helpers/logger'

import type { FormSchema } from '../../common/types'

export const fetchFormSchema = async (
  $: IGlobalVariable,
  formId: string,
): Promise<FormSchema> => {
  try {
    const { data } = await $.http.get('/v3/forms/:formId', {
      urlPathParams: {
        formId,
      },
    })

    return data
  } catch (error) {
    logger.error(
      'fetchFormSchema: error fetching form schema',
      $.auth.data?.formId,
      error,
    )

    // Not narrowed to HttpError: some tests reject with a plain
    // axios-response-shaped object rather than a real HttpError instance.
    const response = (
      error as {
        response?: { status?: number; data?: { isPageFound?: boolean } }
      }
    )?.response

    if (response?.status === 404 && response.data?.isPageFound) {
      // form is valid but not public
      throw new Error('Ensure form is public', { cause: error })
    }

    throw new Error('Unable to fetch form. Form might not exist.', {
      cause: error,
    })
  }
}
