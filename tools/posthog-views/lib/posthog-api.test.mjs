import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildApi } from './posthog-api.mjs'

const BASE = 'https://ph.test/api/environments/1/warehouse_saved_queries/'
const PROJECT = 'https://ph.test/api/projects/1'

// Answers each request from a table keyed by method and URL, and records what was sent.
const fakePostHog = (responses) => {
  const calls = []

  const fetchImpl = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      body: init.body && JSON.parse(init.body),
    })

    const { status = 200, json } = responses[`${init.method} ${url}`] ?? {
      status: 404,
      json: { detail: 'Not found.' },
    }

    return { ok: status < 400, status, json: async () => json }
  }

  const api = buildApi({
    host: 'https://ph.test',
    projectId: '1',
    apiKey: 'phx_secret',
    fetchImpl,
  })

  return { api, calls }
}

const view = (id) => ({
  id,
  name: `plumber_${id}`,
  query: { query: 'SELECT 1' },
})

describe('buildApi', () => {
  it('reads every page of the view list', async () => {
    const { api } = fakePostHog({
      [`GET ${BASE}?search=plumber_`]: {
        json: {
          results: [view('a')],
          next: `${BASE}?search=plumber_&offset=1`,
        },
      },
      [`GET ${BASE}?search=plumber_&offset=1`]: {
        json: { results: [view('b')], next: null },
      },
    })

    const views = await api.listViews('plumber_')

    assert.deepEqual(
      views.map((v) => v.id),
      ['a', 'b'],
    )
  })

  it('reads the SQL and history id of each listed view from its detail', async () => {
    const { api } = fakePostHog({
      [`GET ${BASE}?search=plumber_`]: {
        json: {
          results: [
            { id: 'a', name: 'plumber_a' },
            { id: 'b', name: 'plumber_b' },
          ],
          next: null,
        },
      },
      [`GET ${BASE}a/`]: {
        json: { ...view('a'), latest_history_id: 7 },
      },
    })

    const views = await api.readViews(['plumber_a', 'plumber_missing'])

    assert.deepEqual(views, [{ ...view('a'), latest_history_id: 7 }])
  })

  it('sends the history id it is given with a query edit', async () => {
    const { api, calls } = fakePostHog({
      [`PATCH ${BASE}a/`]: { json: {} },
    })

    await api.updateView('a', { description: 'd', sql: 'SELECT 2' }, 7)

    assert.deepEqual(calls, [
      {
        url: `${BASE}a/`,
        method: 'PATCH',
        body: {
          description: 'd',
          query: { kind: 'HogQLQuery', query: 'SELECT 2' },
          edited_history_id: 7,
        },
      },
    ])
  })

  it('leaves deleted joins out of the join list', async () => {
    const link = (id, deleted) => ({
      id,
      source_table_name: 'events',
      source_table_key: 'distinct_id',
      joining_table_name: 'plumber_dim_user',
      joining_table_key: 'user_id',
      field_name: `f_${id}`,
      deleted,
    })

    const { api } = fakePostHog({
      [`GET ${PROJECT}/warehouse_view_link/`]: {
        json: { results: [link('a', false), link('b', true)], next: null },
      },
    })

    const links = await api.listViewLinks()

    assert.deepEqual(
      links.map((l) => l.id),
      ['a'],
    )
  })

  it('reads a view column notes by column name', async () => {
    const { api } = fakePostHog({
      [`GET ${PROJECT}/saved_query_column_annotations/?saved_query_id=v1`]: {
        json: {
          results: [{ column_name: 'agency', description: 'Agency code.' }],
          next: null,
        },
      },
    })

    const notes = await api.readColumnNotes('v1')

    assert.deepEqual([...notes], [['agency', 'Agency code.']])
  })

  it('writes a column note as one upsert', async () => {
    const { api, calls } = fakePostHog({
      [`POST ${PROJECT}/saved_query_column_annotations/`]: { json: {} },
    })

    await api.writeColumnNote('v1', 'agency', 'Agency code.')

    assert.deepEqual(calls[0].body, {
      saved_query: 'v1',
      column_name: 'agency',
      description: 'Agency code.',
    })
  })

  it('reads event definitions by exact name, and sends no request for none', async () => {
    const { api, calls } = fakePostHog({
      [`GET ${PROJECT}/event_definitions/?names=flow_created%2Cflow_published`]:
        {
          json: {
            results: [{ id: 'e1', name: 'flow_created', description: null }],
            next: null,
          },
        },
    })

    const events = await api.readEventDefinitions([
      'flow_created',
      'flow_published',
    ])

    assert.deepEqual([...events.keys()], ['flow_created'])

    await api.readEventDefinitions([])
    assert.equal(calls.length, 1)
  })

  it('names the status and PostHog detail on failure, never the API key', async () => {
    const { api } = fakePostHog({
      [`POST ${BASE}a/materialize/`]: {
        status: 400,
        json: { detail: 'Cadence too fast.' },
      },
    })

    await assert.rejects(api.materializeView('a', '15min'), (error) => {
      assert.match(error.message, /failed with 400: Cadence too fast\./)
      assert.doesNotMatch(error.message, /phx_secret/)

      return true
    })
  })
})
