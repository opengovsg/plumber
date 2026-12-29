import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  loadCatalog,
  parseCatalog,
  planCatalog,
  selectCatalog,
} from './catalog.mjs'
import { loadViews } from './manifest.mjs'

const TOOL_DIR = path.join(import.meta.dirname, '..')

const join = (overrides) => ({
  source_table_name: 'events',
  source_table_key: 'distinct_id',
  joining_table_name: 'plumber_dim_user',
  joining_table_key: 'user_id',
  field_name: 'plumber_user',
  ...overrides,
})

const catalog = (overrides) => ({
  joins: [join()],
  columns: { plumber_dim_user: { agency: 'Agency code.' } },
  events: { flow_created: 'A pipe was created.' },
  ...overrides,
})

const remote = (overrides) => ({
  viewIds: new Map([['plumber_dim_user', 'view-1']]),
  pendingViews: new Set(),
  columnNotes: new Map([
    ['plumber_dim_user', new Map([['agency', 'Agency code.']])],
  ]),
  joins: [{ id: 'join-1', ...join() }],
  events: new Map([
    [
      'flow_created',
      {
        id: 'event-1',
        name: 'flow_created',
        description: 'A pipe was created.',
      },
    ],
  ]),
  ...overrides,
})

const kinds = (steps) => steps.map((step) => step.kind)

describe('parseCatalog', () => {
  it('rejects a view missing from views.json', () => {
    assert.throws(
      () => parseCatalog(catalog(), ['plumber_flow_stage']),
      /missing from views\.json: plumber_dim_user/,
    )
  })

  it('accepts a join from a PostHog table', () => {
    assert.doesNotThrow(() => parseCatalog(catalog(), ['plumber_dim_user']))
  })

  it('rejects two joins with one field name on the same table', () => {
    assert.throws(
      () =>
        parseCatalog(catalog({ joins: [join(), join()] }), [
          'plumber_dim_user',
        ]),
      /unique join field names/,
    )
  })
})

describe('selectCatalog', () => {
  it('keeps only the joins and notes of the named view, and no events', () => {
    const full = catalog({
      joins: [
        join(),
        join({ joining_table_name: 'plumber_flow_stage', field_name: 'pipe' }),
      ],
    })

    assert.deepEqual(selectCatalog(full, 'plumber_dim_user'), {
      joins: [join()],
      columns: full.columns,
      events: {},
    })
  })
})

describe('planCatalog', () => {
  it('changes nothing when PostHog matches', () => {
    assert.deepEqual(planCatalog(catalog(), remote()), [])
  })

  it('creates a missing join, and updates one whose keys changed', () => {
    assert.deepEqual(kinds(planCatalog(catalog(), remote({ joins: [] }))), [
      'join',
    ])

    const [step] = planCatalog(
      catalog(),
      remote({
        joins: [{ id: 'join-1', ...join({ source_table_key: 'person_id' }) }],
      }),
    )

    assert.equal(step.kind, 'rejoin')
    assert.equal(step.id, 'join-1')
  })

  it('defers a join whose view is not in PostHog and not created by this push', () => {
    const toPipe = join({
      joining_table_name: 'plumber_flow_stage',
      field_name: 'plumber_pipe',
    })

    const [step] = planCatalog(catalog({ joins: [toPipe] }), remote())
    assert.equal(step.kind, 'warn')
    assert.match(step.message, /waits for plumber_flow_stage/)

    assert.deepEqual(
      kinds(
        planCatalog(
          catalog({ joins: [toPipe] }),
          remote({ pendingViews: new Set(['plumber_flow_stage']) }),
        ),
      ),
      ['join'],
    )
  })

  it('writes a column note that is missing or differs', () => {
    assert.deepEqual(
      kinds(planCatalog(catalog(), remote({ columnNotes: new Map() }))),
      ['annotate'],
    )

    const [step] = planCatalog(
      catalog(),
      remote({
        columnNotes: new Map([
          ['plumber_dim_user', new Map([['agency', 'Old.']])],
        ]),
      }),
    )

    assert.equal(step.viewId, 'view-1')
    assert.equal(step.column, 'agency')
  })

  it('plans a note for a view the same push creates, without an id', () => {
    const [step] = planCatalog(
      catalog(),
      remote({
        viewIds: new Map(),
        pendingViews: new Set(['plumber_dim_user']),
        columnNotes: new Map(),
      }),
    )

    assert.equal(step.kind, 'annotate')
    assert.equal(step.viewId, undefined)
  })

  it('describes a seen event, and warns about an unseen one', () => {
    const [step] = planCatalog(
      catalog(),
      remote({
        events: new Map([
          ['flow_created', { id: 'event-1', name: 'flow_created' }],
        ]),
      }),
    )

    assert.equal(step.kind, 'describe')
    assert.equal(step.id, 'event-1')

    assert.deepEqual(
      kinds(planCatalog(catalog(), remote({ events: new Map() }))),
      ['warn'],
    )
  })
})

describe('the committed catalog', () => {
  it('names only views in views.json', async () => {
    const views = await loadViews(TOOL_DIR)
    await assert.doesNotReject(
      loadCatalog(
        TOOL_DIR,
        views.map((view) => view.name),
      ),
    )
  })

  it('notes only columns its view selects', async () => {
    const views = await loadViews(TOOL_DIR)
    const sqlByName = new Map(views.map((view) => [view.name, view.sql]))
    const { columns } = await loadCatalog(TOOL_DIR, [...sqlByName.keys()])

    for (const [viewName, notes] of Object.entries(columns)) {
      for (const column of Object.keys(notes)) {
        assert.match(
          sqlByName.get(viewName),
          new RegExp(`\\b${column}\\b`),
          `${viewName} has no column ${column}`,
        )
      }
    }
  })
})
