import formsgSdk from '@opengovsg/formsg-sdk'
import type { IGlobalVariable } from '@plumber/types'

import { FORM_ID_LENGTH } from './constants'

const STAGING_SDK = formsgSdk({
  mode: 'staging',
})

const PRODUCTION_SDK = formsgSdk({
  mode: 'production',
})

export const SUPPORTED_FORM_ENVS = ['prod', 'stg', 'uat'] as const

export type FormEnv = (typeof SUPPORTED_FORM_ENVS)[number]

export const parseFormIdAsUrl = (rawUrl: string): URL | null => {
  try {
    const url = new URL(
      rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`,
    )

    return url.hostname === 'form.gov.sg' ||
      url.hostname.endsWith('.form.gov.sg')
      ? url
      : null
  } catch {
    return null
  }
}

const isSupportedFormEnv = (rawEnv: string): rawEnv is FormEnv => {
  // Widen type to satisfy typescript
  const envs: readonly string[] = SUPPORTED_FORM_ENVS

  return envs.includes(rawEnv)
}

export const parseFormEnvFromInput = (formId: unknown): FormEnv => {
  if (!formId || typeof formId !== 'string') {
    throw new Error('Provide a valid FormSG URL')
  }

  if (formId.length < FORM_ID_LENGTH) {
    throw new Error('The FormSG URL is invalid')
  }

  if (formId.length > FORM_ID_LENGTH) {
    const url = parseFormIdAsUrl(formId)

    if (!url) {
      throw new Error('The FormSG URL is invalid')
    }

    if (url.hostname === 'form.gov.sg' || url.hostname === 'www.form.gov.sg') {
      return 'prod'
    }

    const env = url.hostname.split('.')[0]

    if (isSupportedFormEnv(env)) {
      return env
    }

    throw new Error(`The ${env} FormSG environment is not supported yet.`)
  }

  // If we are here, then formId is the actual form ID itself without a url.
  // For legacy reasons, we assume that it's prod.
  return 'prod'
}

export const parseFormEnv = ($: IGlobalVariable): FormEnv =>
  parseFormEnvFromInput($.auth.data.formId)

export const getSdk = (env: FormEnv): ReturnType<typeof formsgSdk> => {
  if (env === 'prod') {
    return PRODUCTION_SDK
  }

  return STAGING_SDK
}

export const getApiBaseUrl = (env: FormEnv): string => {
  if (env === 'prod') {
    return `https://form.gov.sg/api`
  }

  return `https://${env}.form.gov.sg/api`
}
