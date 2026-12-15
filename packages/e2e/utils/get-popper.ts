import type { Locator } from '@playwright/test'

export const getPopperFor = (parent: Locator, index: number) =>
  parent
    .page()
    .locator('div.chakra-portal section[id^="popover-content-"]')
    .nth(index)
