import type { IApp } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import { groupAppsByIntent } from '../step-intents'

const app = (key: string, props: Partial<IApp>) => ({ key, ...props }) as IApp

describe('groupAppsByIntent', () => {
  it('orders cards by category and apps by action rank', () => {
    const groups = groupAppsByIntent([
      app('delay', { category: 'control_flow', actionRank: 9 }),
      app('slack', { category: 'send_message', actionRank: 14 }),
      app('toolbox', { category: 'control_flow', actionRank: 4 }),
      app('gathersg', { category: 'store_find_data', actionRank: 15 }),
      app('tiles', { category: 'store_find_data', actionRank: 1 }),
    ])

    expect(
      groups.map(({ intent, apps }) => [intent.key, apps.map((a) => a.key)]),
    ).toStrictEqual([
      ['store_find_data', ['tiles', 'gathersg']],
      ['send_message', ['slack']],
      ['control_flow', ['toolbox', 'delay']],
    ])
  })

  it('puts an app without a category in the last card', () => {
    const groups = groupAppsByIntent([app('twilio', { actionRank: 18 })])

    expect(groups.map(({ intent }) => intent.key)).toStrictEqual([
      'connect_services',
    ])
  })

  it('keeps apps with an older release category reachable', () => {
    const groups = groupAppsByIntent([
      app('postman', { category: 'communication' as IApp['category'] }),
      app('tiles', { category: 'data' as IApp['category'] }),
    ])

    expect(
      groups.map(({ intent, apps }) => [intent.key, apps.map((a) => a.key)]),
    ).toStrictEqual([['connect_services', ['postman', 'tiles']]])
  })

  it('sorts an unranked app after ranked apps', () => {
    const groups = groupAppsByIntent([
      app('new-app', { category: 'send_message' }),
      app('slack', { category: 'send_message', actionRank: 14 }),
    ])

    expect(groups[0].apps.map((a) => a.key)).toStrictEqual(['slack', 'new-app'])
  })
})
