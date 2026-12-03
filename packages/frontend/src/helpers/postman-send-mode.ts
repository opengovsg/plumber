import type { IJSONObject } from '@plumber/types'

import type { LaunchDarklyContextData } from '@/contexts/LaunchDarkly'

// Mirrors DEFAULT_SEND_MODE in packages/backend/src/apps/postman/common/parameters.ts.
const DEFAULT_SEND_MODE = 'combined'

// Mirrors COMBINED_SEND_FLAG in packages/backend/src/apps/postman/common/parameters.ts.
const COMBINED_SEND_FLAG = 'ses_combined_send_enabled'

const COMBINED_SEND_PAUSED_NOTICE =
  'One email to all is paused. Emails currently send individually.'

/**
 * Returns why a tab option is paused, or undefined when it is available.
 *
 * Defaults the flag to true, like the backend, so a LaunchDarkly outage pauses nothing.
 */
export function getPausedTabNotice(
  tabsKey: string,
  optionValue: string,
  getFlagValue: LaunchDarklyContextData['getFlagValue'],
): string | undefined {
  const isCombinedSend = tabsKey === 'sendMode' && optionValue === 'combined'
  if (!isCombinedSend || getFlagValue(COMBINED_SEND_FLAG, true) !== false) {
    return undefined
  }
  return COMBINED_SEND_PAUSED_NOTICE
}

// Accepts both GET_FLOW steps, whose keys are nullable, and IStep.
interface StepLike {
  appKey?: string | null
  key?: string | null
  parameters?: IJSONObject | null
}

function getSendMode(step: StepLike | undefined): string | undefined {
  if (step?.appKey !== 'postman' || step.key !== 'sendTransactionalEmail') {
    return undefined
  }
  const sendMode = step.parameters?.sendMode
  return typeof sendMode === 'string' ? sendMode : DEFAULT_SEND_MODE
}

/**
 * Compares a Postman send-email step before and after a save. A step that was
 * not yet a Postman step showed the default in the editor.
 */
export function getSendModeChange(
  previous: StepLike | undefined,
  saved: StepLike,
): { from: string; to: string } | null {
  const from = getSendMode(previous) ?? DEFAULT_SEND_MODE
  const to = getSendMode(saved)
  return to && from !== to ? { from, to } : null
}

/** Step timestamps arrive as epoch-millisecond strings. */
export function toIsoTimestamp(
  epochMs: string | undefined,
): string | undefined {
  const millis = parseInt(epochMs ?? '', 10)
  return Number.isNaN(millis) ? undefined : new Date(millis).toISOString()
}
