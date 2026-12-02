import type { IApp } from '@plumber/types'

export interface StepIntent {
  key: string
  title: string
  description: string
  appKeys: string[]
}

export const STEP_INTENTS: StepIntent[] = [
  {
    key: 'store-find-data',
    title: 'Save and update data',
    description: 'Track, log or look up records',
    appKeys: ['tiles', 'm365-excel', 'databricks', 'gathersg'],
  },
  {
    key: 'send-message',
    title: 'Send a message',
    description: 'Notify or remind by email, SMS, letter or chat',
    appKeys: ['postman', 'postman-sms', 'lettersg', 'telegram-bot', 'slack'],
  },
  {
    key: 'control-flow',
    title: 'Choose when steps run',
    description: 'Add conditions, repeat for each row, or wait',
    appKeys: ['toolbox', 'delay'],
  },
  {
    key: 'process-data',
    title: 'Work with your data',
    description: 'Calculate dates, format text or use AI',
    appKeys: ['pair', 'aisay', 'formatter', 'calculator'],
  },
  {
    key: 'connect-services',
    title: 'Connect other services',
    description: 'Take payments or call an API',
    appKeys: ['paysg', 'custom-api'],
  },
]

const FALLBACK_INTENT_KEY = 'connect-services'

export interface IntentWithApps {
  intent: StepIntent
  apps: IApp[]
}

/**
 * Apps missing from every intent land in the last intent, so a newly added
 * app stays reachable before this map is updated.
 */
export function groupAppsByIntent(apps: IApp[]): IntentWithApps[] {
  const intentKeyByAppKey = new Map<string, string>()
  for (const intent of STEP_INTENTS) {
    for (const appKey of intent.appKeys) {
      intentKeyByAppKey.set(appKey, intent.key)
    }
  }

  return STEP_INTENTS.map((intent) => {
    const appsInIntent = apps.filter(
      (app) =>
        (intentKeyByAppKey.get(app.key) ?? FALLBACK_INTENT_KEY) === intent.key,
    )
    // Follow the order in `appKeys`, which is the order we want users to see.
    const rank = (app: IApp) => {
      const index = intent.appKeys.indexOf(app.key)
      return index === -1 ? intent.appKeys.length : index
    }
    return {
      intent,
      apps: [...appsInIntent].sort((a, b) => rank(a) - rank(b)),
    }
  }).filter(({ apps }) => apps.length > 0)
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
