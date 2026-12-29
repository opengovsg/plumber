import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { planViews, summarizePlan } from './plan.mjs'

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

  it('changes nothing when PostHog renamed the views a query reads', () => {
    const view = {
      ...desired,
      sql: 'SELECT s.flow_id, u.agency FROM plumber_flow_stage AS s JOIN plumber_dim_user AS u ON u.user_id = s.owner_user_id JOIN plumber_flow_access ON true',
    }

    const stored = remote({
      query: {
        query:
          'SELECT s.flow_id, u.agency FROM models.plumber_flow_stage AS s JOIN models.plumber_dim_user AS u ON u.user_id = s.owner_user_id JOIN models.plumber_flow_access AS plumber_flow_access ON true',
      },
    })

    assert.deepEqual(planViews([view], [stored]), [])
  })

  it('changes nothing when the repo already reads a view through models.', () => {
    const sql = 'SELECT user_id FROM models.plumber_dim_user'

    assert.deepEqual(
      planViews([{ ...desired, sql }], [remote({ query: { query: sql } })]),
      [],
    )
  })

  it('updates a view whose string literal names models.<view>', () => {
    const stored = remote({
      query: { query: "SELECT 'models.plumber_dim_user' AS source" },
    })

    assert.deepEqual(
      kinds(
        planViews(
          [{ ...desired, sql: "SELECT 'plumber_dim_user' AS source" }],
          [stored],
        ),
      ),
      ['update'],
    )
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

describe('summarizePlan', () => {
  const warn = { kind: 'warn' }
  const join = { kind: 'join' }

  it('says PostHog matches only when the plan is empty', () => {
    assert.equal(summarizePlan([], true), 'PostHog already matches the repo.')
  })

  it('points at the warnings when they are the only steps', () => {
    assert.equal(
      summarizePlan([warn], true),
      'No changes to apply. See the warnings above.',
    )
  })

  it('counts writes without the warnings', () => {
    assert.equal(summarizePlan([warn, join], true), 'Applied 1 changes.')
    assert.equal(
      summarizePlan([warn, join], false),
      'Dry run. Re-run with --apply to write.',
    )
  })
})
