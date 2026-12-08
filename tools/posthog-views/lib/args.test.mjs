import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { parsePushArgs } from './args.mjs'

describe('parsePushArgs', () => {
  it('reads the flags with or without the separator pnpm forwards', () => {
    assert.deepEqual(parsePushArgs(['--apply', '--only', 'plumber_dim_user']), {
      apply: true,
      only: 'plumber_dim_user',
    })
    assert.deepEqual(parsePushArgs(['--', '--apply']), { apply: true })
  })

  it('defaults to a dry run', () => {
    assert.deepEqual(parsePushArgs([]), { apply: false })
  })

  it('rejects an empty view name', () => {
    assert.throws(() => parsePushArgs(['--only', '']), /needs a view name/u)
    assert.throws(() => parsePushArgs(['--only=']), /needs a view name/u)
  })

  it('rejects an unknown flag', () => {
    assert.throws(() => parsePushArgs(['--force']))
  })
})
