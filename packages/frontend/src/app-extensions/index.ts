import customApiExtensions from './custom-api'
import formatterExtensions from './formatter'
import formsgExtensions from './formsg'
import m365ExcelExtensions from './m365-excel'
import postmanExtensions from './postman'
import schedulerExtensions from './scheduler'
import telegramBotExtensions from './telegram-bot'
import tilesExtensions from './tiles'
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
  ...tilesExtensions,
  ...m365ExcelExtensions,
  ...telegramBotExtensions,
  ...customApiExtensions,
  ...formatterExtensions,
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
