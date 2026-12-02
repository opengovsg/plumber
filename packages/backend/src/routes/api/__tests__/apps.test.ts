import { describe, expect, it } from 'vitest'

import apps from '@/apps'
import { ACTION_APPS_RANKING } from '@/apps/app-rankings'

import { toAppResponse } from '../apps'

describe('toAppResponse', () => {
  it('sets actionRank from the action ranking for an app with triggers', () => {
    expect(toAppResponse(apps.gathersg).actionRank).toBe(
      ACTION_APPS_RANKING.indexOf('gathersg'),
    )
  })

  it('sets actionRank to -1 for a trigger-only app', () => {
    expect(toAppResponse(apps.scheduler).actionRank).toBe(-1)
  })

  it('keeps the category', () => {
    expect(toAppResponse(apps.gathersg).category).toBe('store_find_data')
  })
})
