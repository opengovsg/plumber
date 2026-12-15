/**
 * Business-critical: "we should force the dev/agent to ensure that all registered app keys are deliberately in their cards"
 */
import { describe, expect, it } from 'vitest'

import apps from '@/apps'
import { ACTION_APPS_RANKING } from '@/apps/app-rankings'

// Existing pipes still use these apps, so they stay registered without a card.
const DEPRECATED_APP_KEYS = ['twilio', 'vault-workspace']

const appsWithVisibleActions = Object.values(apps).filter(
  (app) =>
    !DEPRECATED_APP_KEYS.includes(app.key) &&
    app.actions?.some((action) => !action.hiddenFromUser),
)

describe('app categories', () => {
  it('gives every app with a user-visible action a category', () => {
    const appsWithoutCategory = appsWithVisibleActions
      .filter((app) => !app.category)
      .map((app) => app.key)

    expect(appsWithoutCategory).toStrictEqual([])
  })

  it('ranks every app with a user-visible action within its card', () => {
    const unrankedApps = appsWithVisibleActions
      .filter((app) => !ACTION_APPS_RANKING.includes(app.key))
      .map((app) => app.key)

    expect(unrankedApps).toStrictEqual([])
  })

  it('lists only registered apps as deprecated', () => {
    expect(Object.keys(apps)).toStrictEqual(
      expect.arrayContaining(DEPRECATED_APP_KEYS),
    )
  })
})
