import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildApi } from './posthog-api.mjs'

const BASE = 'https://ph.test/api/environments/1/warehouse_saved_queries/'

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

  it('names the status and PostHog detail on failure, never the API key', async () => {
    const { api } = fakePostHog({
      [`POST ${BASE}a/materialize/`]: {
        status: 400,
        json: { detail: 'Cadence too fast.' },
      },
    })

    await assert.rejects(api.materializeView('a', '15min'), (error) => {
      assert.match(error.message, /failed with 400: Cadence too fast\./u)
      assert.doesNotMatch(error.message, /phx_secret/u)
      return true
    })
  })
})
