import {
  graphql,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
} from 'graphql'
import { describe, expect, it } from 'vitest'

import Timestamp from '../timestamp'

const AT = new Date('2026-12-03T04:05:06.000Z')
const AT_MS = '1796270706000'

describe('Timestamp scalar', () => {
  it('serializes a Date to epoch milliseconds in a string', () => {
    expect(Timestamp.serialize(AT)).toBe(AT_MS)
  })

  it.each([
    ['an ISO string', '2026-12-03T04:05:06.000Z'],
    ['an epoch-ms string', AT_MS],
    ['an invalid Date', new Date('not a date')],
    ['null', null],
  ])('rejects %s', (_, value) => {
    expect(() => Timestamp.serialize(value)).toThrow(TypeError)
  })

  it('rejects input values', () => {
    expect(() => Timestamp.parseValue(AT_MS)).toThrow(
      'Timestamp is output-only',
    )
  })

  it('sends the same wire format a String field produced from a Date', async () => {
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: {
          at: { type: Timestamp, resolve: () => AT },
          legacy: { type: GraphQLString, resolve: () => AT },
        },
      }),
    })

    const result = await graphql({ schema, source: '{ at legacy }' })

    expect(result.errors).toBeUndefined()
    expect(result.data?.at).toBe(AT_MS)
    expect(result.data?.legacy).toBe(AT_MS)
  })
})
