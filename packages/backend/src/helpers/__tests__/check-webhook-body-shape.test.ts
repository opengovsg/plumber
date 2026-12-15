import { describe, expect, it } from 'vitest'

import {
  checkWebhookBodyShape,
  MAX_ARRAY_HOLES,
  MAX_BODY_DEPTH,
} from '../check-webhook-body-shape'

const sparseArray = (length: number): unknown[] => {
  const array: unknown[] = []
  array[length - 1] = 'last'

  return array
}

const nested = (depth: number): unknown => {
  let value: unknown = 'leaf'

  for (let i = 0; i < depth; i++) {
    value = { child: value }
  }

  return value
}

describe('checkWebhookBodyShape', () => {
  it.each([
    { name: 'a scalar', value: 'hello' },
    { name: 'null', value: null },
    { name: 'a dense array', value: { items: [1, 2, 3] } },
    {
      name: 'a sparse array at the hole limit',
      value: { items: sparseArray(MAX_ARRAY_HOLES + 1) },
    },
    { name: 'nesting at the depth limit', value: nested(MAX_BODY_DEPTH) },
  ])('accepts $name', ({ value }) => {
    expect(checkWebhookBodyShape(value)).toBe('ok')
  })

  it('rejects one sparse array over the hole limit', () => {
    expect(checkWebhookBodyShape(sparseArray(MAX_ARRAY_HOLES + 2))).toBe(
      'too-many-array-holes',
    )
  })

  it('counts holes across every array in the body', () => {
    const halfLimit = MAX_ARRAY_HOLES / 2

    const body = {
      first: sparseArray(halfLimit + 1),
      second: [sparseArray(halfLimit + 2)],
    }

    expect(checkWebhookBodyShape(body)).toBe('too-many-array-holes')
  })

  it('finds a huge sparse array nested inside objects and arrays', () => {
    const body = Object.create(null)
    body.outer = [{ inner: { list: sparseArray(2 ** 32 - 1) } }]

    const start = Date.now()
    expect(checkWebhookBodyShape(body)).toBe('too-many-array-holes')
    expect(Date.now() - start).toBeLessThan(100)
  })

  it('accepts a wide body of scalars and small objects', () => {
    const body = {
      numbers: Array.from({ length: 200_000 }, (_, i) => i),
      rows: Array.from({ length: 50_000 }, () => ({ name: 'x' })),
    }

    expect(checkWebhookBodyShape(body)).toBe('ok')
  })

  it('checks later siblings after finishing a deep subtree', () => {
    const body = [
      nested(MAX_BODY_DEPTH - 2),
      { list: sparseArray(MAX_ARRAY_HOLES + 2) },
    ]

    expect(checkWebhookBodyShape(body)).toBe('too-many-array-holes')
  })

  it('rejects nesting over the depth limit', () => {
    expect(checkWebhookBodyShape(nested(MAX_BODY_DEPTH + 1))).toBe('too-deep')
  })

  it('rejects very deep nesting without overflowing the call stack', () => {
    expect(checkWebhookBodyShape(nested(100_000))).toBe('too-deep')
  })
})
