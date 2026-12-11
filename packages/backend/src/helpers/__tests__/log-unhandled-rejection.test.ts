import { afterEach, describe, expect, it, vi } from 'vitest'

import { logUnhandledRejection } from '../log-unhandled-rejection'

const mocks = vi.hoisted(() => ({
  loggerError: vi.fn(),
}))

vi.mock('../logger', () => ({
  default: {
    error: mocks.loggerError,
  },
}))

describe('logUnhandledRejection', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('logs the error name and message', () => {
    logUnhandledRejection(new SyntaxError('Unexpected token'))

    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Server unhandled rejection',
      expect.objectContaining({
        event: 'server-unhandled-rejection',
        errorName: 'SyntaxError',
        errorMessage: 'Unexpected token',
      }),
    )
  })

  it('logs a non-Error reason as a string', () => {
    logUnhandledRejection('boom')

    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Server unhandled rejection',
      expect.objectContaining({
        errorMessage: 'boom',
      }),
    )
    expect(mocks.loggerError.mock.calls[0][1]).not.toHaveProperty('errorName')
  })

  it.each([
    ['null prototype object', Object.create(null)],
    [
      'object whose toString throws',
      {
        toString() {
          throw new Error('cannot stringify')
        },
      },
    ],
    [
      'object whose Symbol.toPrimitive throws',
      {
        [Symbol.toPrimitive]() {
          throw new Error('cannot convert')
        },
      },
    ],
    ['symbol', Symbol('reason')],
    ['bigint', 10n],
  ])('does not throw for a %s reason', (_label, reason) => {
    expect(() => logUnhandledRejection(reason)).not.toThrow()
    expect(mocks.loggerError).toHaveBeenCalledOnce()
  })

  it('logs a fixed message for a non-Error object reason', () => {
    logUnhandledRejection({ secret: 'do-not-log' })

    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Server unhandled rejection',
      expect.objectContaining({
        errorMessage: 'Non-Error rejection of type object',
      }),
    )
  })

  it('does not throw when an Error has a throwing getter', () => {
    const error = new Error('boom')
    Object.defineProperty(error, 'message', {
      get() {
        throw new Error('getter failed')
      },
    })

    expect(() => logUnhandledRejection(error)).not.toThrow()
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Server unhandled rejection',
      expect.objectContaining({
        errorMessage: 'Rejection reason could not be read',
      }),
    )
  })
})
