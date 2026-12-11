import type { Locator } from '@playwright/test'

/**
 * The Add a step modal hides action apps inside collapsed intent cards.
 * Expand the card before clicking the app.
 */
export const chooseActionApp = async (
  portal: Locator,
  intentTitle: string,
  appName: string,
): Promise<void> => {
  await portal.getByRole('button', { name: intentTitle }).click()
  await portal.locator(`span:has-text("${appName}")`).click()
}
