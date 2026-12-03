import type { AppCategory, IApp } from '@plumber/types'

export interface StepIntent {
  key: AppCategory
  title: string
  description: string
}

// The backend sets each app's category. Key order is the card order.
const STEP_INTENT_COPY: Record<AppCategory, Omit<StepIntent, 'key'>> = {
  store_find_data: {
    title: 'Save and update data',
    description: 'Track, log or look up records',
  },
  send_message: {
    title: 'Send a message',
    description: 'Notify or remind by email, SMS, letter or chat',
  },
  control_flow: {
    title: 'Choose when steps run',
    description: 'Add conditions, repeat for each row, or wait',
  },
  process_data: {
    title: 'Work with your data',
    description: 'Calculate dates, format text or use AI',
  },
  connect_services: {
    title: 'Connect other services',
    description: 'Take payments or call an API',
  },
}

export const STEP_INTENTS: StepIntent[] = Object.entries(STEP_INTENT_COPY).map(
  ([key, copy]) => ({ key: key as AppCategory, ...copy }),
)

const FALLBACK_INTENT_KEY: AppCategory = 'connect_services'

export interface IntentWithApps {
  intent: StepIntent
  apps: IApp[]
}

const byActionRank = (a: IApp, b: IApp) =>
  (a.actionRank ?? Infinity) - (b.actionRank ?? Infinity)

// Deprecated apps have no category. A server on an older release sends values
// this build does not know. Both land in the last card so they stay reachable.
export function getIntentKey(app: IApp): AppCategory {
  return app.category && app.category in STEP_INTENT_COPY
    ? app.category
    : FALLBACK_INTENT_KEY
}

export function groupAppsByIntent(apps: IApp[]): IntentWithApps[] {
  return STEP_INTENTS.map((intent) => ({
    intent,
    apps: apps
      .filter((app) => getIntentKey(app) === intent.key)
      .sort(byActionRank),
  })).filter(({ apps }) => apps.length > 0)
}

// Apps that share a logo with another app, so the card preview shows it once.
const LOGO_BRAND_BY_APP_KEY: Record<string, string> = {
  'postman-sms': 'postman',
}

/** One app per logo, so a card never shows the same logo twice. */
export function getPreviewApps(apps: IApp[]): IApp[] {
  const seenBrands = new Set<string>()
  return apps.filter((app) => {
    const brand = LOGO_BRAND_BY_APP_KEY[app.key] ?? app.key
    if (seenBrands.has(brand)) {
      return false
    }
    seenBrands.add(brand)
    return true
  })
}
