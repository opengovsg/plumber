import { GraphQLScalarType } from 'graphql'

// Clients parse model timestamps as epoch milliseconds, which is what the String scalar produced from Date.
const Timestamp = new GraphQLScalarType<never, string>({
  name: 'Timestamp',
  description:
    'A model timestamp, sent as epoch milliseconds in a string (e.g. "1796270706000").',
  serialize: (value) => {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError(`Timestamp cannot represent ${String(value)}`)
    }

    return String(value.getTime())
  },
  parseValue: () => {
    throw new TypeError('Timestamp is output-only')
  },
  parseLiteral: () => {
    throw new TypeError('Timestamp is output-only')
  },
})

export default Timestamp
