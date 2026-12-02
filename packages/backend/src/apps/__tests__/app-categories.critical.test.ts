/**
 * Business-critical: "we should force the dev/agent to ensure that all registered app keys are deliberately in their cards"
 */
import { describe, expect, it } from 'vitest'

import apps from '@/apps'

// Kept registered for existing pipes, but hidden from the Add a step modal.
const DEPRECATED_APP_KEYS = ['twilio', 'vault-workspace']

describe('app categories', () => {
  it('gives every app with a user-visible action a category', () => {
    const appsWithoutCategory = Object.values(apps)
      .filter(
        (app) =>
          !DEPRECATED_APP_KEYS.includes(app.key) &&
          app.actions?.some((action) => !action.hiddenFromUser) &&
          !app.category,
      )
      .map((app) => app.key)

    expect(appsWithoutCategory).toEqual([])
  })

  it('lists only registered apps as deprecated', () => {
    expect(Object.keys(apps)).toEqual(
      expect.arrayContaining(DEPRECATED_APP_KEYS),
    )
  })
})
