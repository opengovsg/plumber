import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { planViews } from './plan.mjs'

const desired = {
  name: 'plumber_dim_user',
  description: 'One row per user.',
  syncFrequency: '24hour',
  sql: 'SELECT user_id FROM amazons3.plumber_prod.silver_dim_user',
}

const remote = (overrides) => ({
  id: 'view-1',
  name: 'plumber_dim_user',
  description: 'One row per user.',
  query: {
    query: 'SELECT user_id FROM amazons3.plumber_prod.silver_dim_user\n',
  },
  sync_frequency: '24hour',
  is_materialized: true,
  latest_history_id: 7,
  ...overrides,
})

const kinds = (steps) => steps.map((step) => step.kind)

describe('planViews', () => {
  it('creates a view PostHog does not have', () => {
    assert.deepEqual(kinds(planViews([desired], [])), ['create'])
  })

  it('changes nothing when only trailing whitespace differs', () => {
    assert.deepEqual(planViews([desired], [remote()]), [])
  })

  it('updates a view whose query or description changed', () => {
    assert.deepEqual(
      kinds(planViews([desired], [remote({ query: { query: 'SELECT 1' } })])),
      ['update'],
    )
    assert.deepEqual(
      kinds(planViews([desired], [remote({ description: 'Old.' })])),
      ['update'],
    )
  })

  it('updates against the history id the plan compared', () => {
    const [step] = planViews([desired], [remote({ description: 'Old.' })])
    assert.equal(step.historyId, 7)
  })

  it('materializes an unmaterialized view, and reschedules one on another cadence', () => {
    assert.deepEqual(
      kinds(planViews([desired], [remote({ is_materialized: false })])),
      ['materialize'],
    )
    assert.deepEqual(
      kinds(planViews([desired], [remote({ sync_frequency: '12hour' })])),
      ['reschedule'],
    )
  })

  it('only warns when PostHog materialized a view the repo leaves plain', () => {
    assert.deepEqual(
      kinds(planViews([{ ...desired, syncFrequency: null }], [remote()])),
      ['warn'],
    )
  })

  it('leaves views that are not in the repo alone', () => {
    assert.deepEqual(
      planViews(
        [desired],
        [remote(), remote({ id: 'x', name: 'plumber_other' })],
      ),
      [],
    )
  })
})
