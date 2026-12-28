import formsgExtensions from './formsg'
import postmanExtensions from './postman'
import schedulerExtensions from './scheduler'
import toolboxExtensions from './toolbox'
import type { FrontEndAppExtension } from './types'

/**
 * Keys are `${appKey}-${stepKey}`.
 */
const APP_EXTENSIONS: Record<string, FrontEndAppExtension> = {
  ...postmanExtensions,
  ...formsgExtensions,
  ...schedulerExtensions,
  ...toolboxExtensions,
}

export const getExtension = (
  appKey?: string,
  stepKey?: string,
): FrontEndAppExtension | null => {
  if (!appKey || !stepKey) {
    return null
  }

  return APP_EXTENSIONS[`${appKey}-${stepKey}`] ?? null
}

export type {
  CheckStepButtonExtensionProps,
  CheckStepMessageExtensionProps,
  FrontEndAppExtension,
} from './types'
