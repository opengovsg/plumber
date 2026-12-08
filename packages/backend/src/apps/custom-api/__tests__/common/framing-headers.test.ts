import { describe, expect, it } from 'vitest'

import {
  getDisallowedHeadersError,
  isAllowedHeaderName,
  isFramingHeaderName,
} from '../../common/framing-headers'

describe('isFramingHeaderName', () => {
  it.each([
    'Content-Length',
    'content-length',
    'TRANSFER-ENCODING',
    'Connection',
    'Keep-Alive',
    'Upgrade',
    'Expect',
    'TE',
    'Trailer',
    'Host',
    'Proxy-Authorization',
    'proxy-connection',
    ' Content-Length ',
  ])('blocks %s', (name) => {
    expect(isFramingHeaderName(name)).toBeTruthy()
  })

  it.each([
    'Content-Type',
    'Authorization',
    'X-Content-Length',
    'Hostname',
    'X-Proxy-Token',
    'Accept',
  ])('allows %s', (name) => {
    expect(isFramingHeaderName(name)).toBe(false)
  })
})

describe('isAllowedHeaderName', () => {
  it.each(['X-Api-Key', 'x_custom.v2', "a!#$%&'*+.^_`|~z"])(
    'allows token name %j',
    (name) => {
      expect(isAllowedHeaderName(name)).toBeTruthy()
    },
  )

  it.each([
    'Host',
    'Proxy-Foo',
    'Host: evil.example.com',
    'X Foo',
    'X-Foo\r\nHost',
    '',
  ])('blocks %j', (name) => {
    expect(isAllowedHeaderName(name)).toBe(false)
  })
})

describe('getDisallowedHeadersError', () => {
  it('returns undefined when every name is allowed', () => {
    expect(getDisallowedHeadersError(['Accept', 'X-Api-Key'])).toBeUndefined()
  })

  it('names framing headers as the user wrote them', () => {
    expect(
      getDisallowedHeadersError(['Accept', 'content-Length', 'Proxy-Foo']),
    ).toBe('These headers are not allowed: "content-Length", "Proxy-Foo"')
  })

  it('never repeats a malformed name, which can hold a credential', () => {
    const error = getDisallowedHeadersError([
      'Authorization: Bearer sk-live-secret',
    ])

    expect(error).toBe(
      'Some header names contain spaces, colons or other symbols',
    )
  })

  it('reports framing and malformed names together', () => {
    expect(getDisallowedHeadersError(['Host', 'X-Key: secret'])).toBe(
      'These headers are not allowed: "Host". Some header names contain spaces, colons or other symbols',
    )
  })
})
