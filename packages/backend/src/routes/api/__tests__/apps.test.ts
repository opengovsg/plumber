import { describe, expect, it } from 'vitest'

import apps from '@/apps'
import { ACTION_APPS_RANKING } from '@/apps/app-rankings'

import { toAppResponse } from '../apps'

describe('toAppResponse', () => {
  it('sets actionRank from the action ranking for an app with triggers', () => {
    const { actionRank } = toAppResponse(apps.gathersg)

    expect(actionRank).toBeGreaterThanOrEqual(0)
    expect(ACTION_APPS_RANKING[actionRank ?? -1]).toBe('gathersg')
  })

  it('leaves actionRank unset for an app outside the action ranking', () => {
    expect(toAppResponse(apps.scheduler).actionRank).toBeUndefined()
  })

  it('keeps the category', () => {
    expect(toAppResponse(apps.gathersg).category).toBe('store_find_data')
  })
})
