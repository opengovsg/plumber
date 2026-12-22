import type { IGlobalVariable } from '@plumber/types'
import get from 'lodash.get'

import { FORM_ID_LENGTH } from '../common/constants'
import type { FormEnv } from '../common/form-env'
import { getSdk, parseFormEnv, parseFormIdAsUrl } from '../common/form-env'
import { fetchFormSchema } from '../triggers/new-submission/fetch-form-schema'

// ref: https://stackoverflow.com/questions/475074/regex-to-parse-or-validate-base64-data/475217#475217
const BASE64_REGEX =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u

export const verifyFormCreds = async (
  $: IGlobalVariable,
  formId: string,
  secretKey: string,
  env: FormEnv,
) => {
  const formSchema = await fetchFormSchema($, formId)
  const formTitle = get(formSchema, 'form.title')
  const publicKey = get(formSchema, 'form.publicKey')

  if (!formTitle) {
    throw new Error('Form does not exist')
  }

  if (!publicKey) {
    throw new Error('Form is not a storage mode form')
  }

  const formsgSdk = getSdk(env)

  if (!formsgSdk.crypto.valid(publicKey, secretKey)) {
    throw new Error('Invalid secret key')
  }

  // Prefix label with "[$env]" for non-prod environments
  const prefix = env === 'prod' ? '' : `[${env.toUpperCase()}] `
  await $.auth.set({
    screenName: `${prefix}${formId} - ${formTitle}`,
    env,
  })
}

export const parseSecretKeyFormat = ($: IGlobalVariable): string => {
  if (
    !BASE64_REGEX.test($.auth.data?.privateKey as string) ||
    Buffer.from($.auth.data?.privateKey as string, 'base64').length !== 32
  ) {
    throw new Error('Invalid secret key format')
  }

  return $.auth.data.privateKey as string
}

export const parseFormIdFromInput = (rawFormId: unknown): string => {
  if (!rawFormId || typeof rawFormId !== 'string') {
    throw new Error('No form id provided')
  }

  let formId = rawFormId

  if (formId.length < FORM_ID_LENGTH) {
    throw new Error('Invalid form id')
  }

  // Extract form id (24 characters) from form url or form admin url
  // Example: https://form.gov.sg/<FORMID>
  // Example: https://form.gov.sg/admin/form/<FORMID>
  if (formId.length > FORM_ID_LENGTH) {
    if (!parseFormIdAsUrl(formId)) {
      throw new Error('Invalid form url')
    }

    // remove trailing slash if any
    formId = formId.replace(/\/$/u, '')
    // extract last 24 characters
    formId = formId.slice(-FORM_ID_LENGTH)
  }

  return formId
}

export const parseFormIdFormat = ($: IGlobalVariable): string =>
  parseFormIdFromInput($.auth.data?.formId)

const verifyCredentials = async ($: IGlobalVariable) => {
  const secretKey = parseSecretKeyFormat($)
  const formId = parseFormIdFormat($)
  const env = parseFormEnv($)
  await verifyFormCreds($, formId, secretKey, env)
}

export default verifyCredentials
