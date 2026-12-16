import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, it } from 'node:test'

import { loadViews, parseManifest, selectViews } from './manifest.mjs'

const TOOL_DIR = path.join(import.meta.dirname, '..')

const view = (overrides) => ({
  name: 'plumber_dim_user',
  description: 'One row per user.',
  syncFrequency: '24hour',
  ...overrides,
})

describe('parseManifest', () => {
  it('rejects a view name without the plumber_ prefix', () => {
    assert.throws(() => parseManifest({ views: [view({ name: 'dim_user' })] }))
  })

  it('rejects duplicate view names', () => {
    assert.throws(
      () => parseManifest({ views: [view(), view()] }),
      /must be unique/u,
    )
  })

  it('rejects a sync frequency PostHog does not offer', () => {
    assert.throws(() =>
      parseManifest({ views: [view({ syncFrequency: '2hour' })] }),
    )
  })
})

describe('the committed views', () => {
  it('give every manifest entry its SQL file, and every SQL file an entry', async () => {
    const views = await loadViews(TOOL_DIR)
    const files = await readdir(path.join(TOOL_DIR, 'views'))

    assert.deepEqual(
      views.map((v) => `${v.name}.sql`).sort(),
      files.filter((file) => file.endsWith('.sql')).sort(),
    )

    for (const v of views) {
      assert.ok(v.sql.length > 0, `${v.name}.sql is empty`)
    }
  })
})

describe('selectViews', () => {
  const views = [view(), view({ name: 'plumber_other' })]

  it('keeps every view without --only, even when there are none', () => {
    assert.deepEqual(selectViews(views, undefined), views)
    assert.deepEqual(selectViews([], undefined), [])
  })

  it('keeps the named view, and rejects a name the manifest lacks', () => {
    assert.deepEqual(selectViews(views, 'plumber_other'), [views[1]])
    assert.throws(
      () => selectViews(views, 'plumber_missing'),
      /No view named plumber_missing/u,
    )
  })
})
