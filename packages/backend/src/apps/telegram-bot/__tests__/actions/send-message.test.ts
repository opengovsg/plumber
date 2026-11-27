// Avoid cyclic imports when importing the telegram-bot actions
import '@/apps'
import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { makeHttpError } from '../../../../../test/utils/make-http-error'
import sendMessageAction from '../../actions/send-message'

const mocks = vi.hoisted(() => ({
  httpPost: vi.fn<IGlobalVariable['http']['post']>(),
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
}))

describe('send message', () => {
  let $: IGlobalVariable
  let stepQueries: QueryRecording

  beforeEach(() => {
    // A supergroup upgrade in a published pipe saves the new chat id, then reads the step back.
    stepQueries = recordModelQueries(({ statement }) => {
      const savesChatId =
        statement.startsWith('update steps set ') &&
        statement.includes('parameters = parameters ||')

      return savesChatId || statement.startsWith('select steps.* from steps')
        ? { rows: [{ id: '123', parameters: { chatId: '-456' } }] }
        : undefined
    })

    $ = {
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {},
      },
      step: {
        id: '123',
        appKey: 'telegram-bot',
        position: 2,
        parameters: {},
      },
      http: {
        post: mocks.httpPost,
      } as unknown as IGlobalVariable['http'],
      setActionItem: mocks.setActionItem,
      app: {
        key: 'telegram-bot',
      },
      execution: {
        testRun: true,
      },
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('returns void if message is sent successfully', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const mockHttpResponse = {
      data: {
        ok: true,
      },
    }

    mocks.httpPost.mockResolvedValueOnce(mockHttpResponse)
    const result = await sendMessageAction.run!($)
    expect(result).toBeUndefined()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: mockHttpResponse.data,
    })
  })

  it('should throw step error if message text is empty', async () => {
    $.step.parameters.text = ''
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    await expect(sendMessageAction.run!($)).rejects.toThrow(
      'Empty message text',
    )
    await expect(sendMessageAction.run!($)).rejects.toMatchObject({
      kind: 'config',
    })
  })

  it('should throw step error if message text is filled with new lines only', async () => {
    $.step.parameters.text = '\n\n\n'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    await expect(sendMessageAction.run!($)).rejects.toThrow(
      'Empty message text',
    )
  })

  // The sanitiser is linear, so a large modifier-heavy message is sanitised
  // quickly and sent. Telegram rejects messages that are too long itself.
  it.each([
    {
      pattern: 'alternating unescaped modifiers',
      text: '_*'.repeat(250_000),
      expected: '\\_\\*'.repeat(250_000),
    },
    {
      pattern: 'escaped modifiers inside an open modifier',
      text: '*' + '\\_'.repeat(250_000) + '*',
      expected: '*' + '_'.repeat(250_000) + '*',
    },
  ])(
    'should sanitize and send 500k characters of $pattern quickly',
    async ({ text, expected }) => {
      $.step.parameters.text = text
      $.step.parameters.chatId = '123'
      $.step.parameters.disableNotification = null

      mocks.httpPost.mockResolvedValueOnce({ data: { ok: true } })
      const start = performance.now()
      await sendMessageAction.run!($)
      expect(performance.now() - start).toBeLessThan(500)
      expect(mocks.httpPost).toHaveBeenCalledWith(
        '/sendMessage',
        expect.objectContaining({ text: expected }),
      )
    },
  )

  it.each([
    { errorDescription: 'read ECONNRESET' },
    { errorDescription: 'connect ETIMEDOUT 127.0.0.1:3002' },
    { errorDescription: 'socket hang up' },
  ])(
    'should throw third-party retriable error for non-http format error $errorDescription',
    async ({ errorDescription }) => {
      $.step.parameters.text = 'test message'
      $.step.parameters.chatId = '123'
      $.step.parameters.disableNotification = null

      const httpError = makeHttpError({
        data: {
          error: errorDescription,
        },
      })

      mocks.httpPost.mockRejectedValueOnce(httpError)
      const error = await sendMessageAction.run!($).catch((error_) => error_)
      expect(error).toBeInstanceOf(RetriableError)
      expect(error).toMatchObject({ kind: 'third-party' })
    },
  )

  it('should throw third-party retriable error for an ETIMEDOUT code', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const httpError = makeHttpError({
      message: 'connect ETIMEDOUT 149.154.166.110:443',
      code: 'ETIMEDOUT',
    })

    mocks.httpPost.mockRejectedValueOnce(httpError)
    const error = await sendMessageAction.run!($).catch((error_) => error_)
    expect(error).toBeInstanceOf(RetriableError)
    expect(error).toMatchObject({ kind: 'third-party' })
  })

  it('should throw third-party retriable error for 504 error code', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const httpError = makeHttpError({ status: 504 })
    mocks.httpPost.mockRejectedValueOnce(httpError)
    const error = await sendMessageAction.run!($).catch((error_) => error_)
    expect(error).toBeInstanceOf(RetriableError)
    expect(error).toMatchObject({ kind: 'third-party' })
  })

  it.each([
    {
      errorDescription:
        'Bad Request: not enough rights to send text messages to the chat',
      stepErrorName: 'No permission for bot',
    },
    {
      errorDescription:
        'Bad Request: group chat was upgraded to a supergroup chat',
      stepErrorName: 'Supergroup chat upgrade',
    },
    {
      errorDescription: 'Bad Request: chat not found',
      stepErrorName: 'Incorrect bot configuration',
    },
    {
      errorDescription: 'Bad Request: message thread not found',
      stepErrorName: 'Incorrect topic configuration',
    },
    {
      errorDescription: 'Bad Request: message is too long',
      stepErrorName: 'Message too long',
    },
  ])(
    'should throw step error for 400 error codes',
    async ({ errorDescription, stepErrorName }) => {
      $.step.parameters.text = 'test message'
      $.step.parameters.chatId = '123'
      $.step.parameters.disableNotification = null

      const httpError = makeHttpError({
        data: {
          description: errorDescription,
        },
        status: 400,
        statusText: 'Bad request',
      })

      mocks.httpPost.mockRejectedValueOnce(httpError)
      await expect(sendMessageAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining(stepErrorName),
        kind: 'config',
        cause: httpError,
      })
    },
  )

  /*
  Data format for supergroup chat error
  data: { ok: false,
        error_code: 400,
        description: 'Bad Request: group chat was upgraded to a supergroup chat',
        parameters: { migrate_to_chat_id: -123 }
    },
*/
  it('should throw internal retriable error for supergroup if execution is not test run', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123' // old chat id
    $.step.parameters.disableNotification = null
    $.execution.testRun = false

    const httpError = makeHttpError({
      data: {
        description:
          'Bad Request: group chat was upgraded to a supergroup chat',
        parameters: { migrate_to_chat_id: -456 }, // new chat id
      },
      status: 400,
      statusText: 'Bad request',
    })

    mocks.httpPost.mockRejectedValueOnce(httpError)

    const error = await sendMessageAction.run!($).catch((error_) => error_)
    expect(error).toBeInstanceOf(RetriableError)
    expect(error.kind).toBe('internal')
  })

  it('should throw config step error for 403 error code', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const httpError = makeHttpError({ status: 403 })
    mocks.httpPost.mockRejectedValueOnce(httpError)
    await expect(sendMessageAction.run!($)).rejects.toMatchObject({
      message: expect.stringContaining('Forbidden'),
      kind: 'config',
      cause: httpError,
    })
  })

  it('should throw internal step error with an HttpError cause for 429 error code', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const httpError = makeHttpError({
      status: 429,
      headers: { 'retry-after': '60' },
    })

    mocks.httpPost.mockRejectedValueOnce(httpError)
    const error = await sendMessageAction.run!($).catch((error_) => error_)
    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({
      message: expect.stringContaining('Rate limit exceeded'),
      kind: 'internal',
    })
    expect(error.cause).toBe(httpError)
  })

  it('should throw config step error for 401 error code', async () => {
    $.step.parameters.text = 'test message'
    $.step.parameters.chatId = '123'
    $.step.parameters.disableNotification = null

    const httpError = makeHttpError({
      status: 401,
      code: 'ERR_BAD_REQUEST',
      data: { ok: false, error_code: 401, description: 'Unauthorized' },
    })

    mocks.httpPost.mockRejectedValueOnce(httpError)
    await expect(sendMessageAction.run!($)).rejects.toMatchObject({
      message: expect.stringContaining('Invalid bot token'),
      kind: 'config',
      cause: httpError,
    })
  })

  it.each([
    { label: '500', status: 500 },
    { label: '502', status: 502 },
    { label: '503', status: 503 },
    { label: 'network error with no status', code: 'ECONNREFUSED' },
    { label: 'DNS failure with no status', code: 'ENOTFOUND' },
  ])(
    'should throw third-party step error for $label',
    async ({ status, code }) => {
      $.step.parameters.text = 'test message'
      $.step.parameters.chatId = '123'
      $.step.parameters.disableNotification = null

      const httpError = makeHttpError({ status, code })
      mocks.httpPost.mockRejectedValueOnce(httpError)
      await expect(sendMessageAction.run!($)).rejects.toMatchObject({
        kind: 'third-party',
        cause: httpError,
      })
    },
  )

  it.each([
    {
      label: 'unlisted 400',
      errorStatusCode: 400,
      errorDescription: 'never seen before error description',
    },
    { label: 'unlisted 4xx', errorStatusCode: 404 },
    { label: 'no status and no network code' },
    { label: 'axios request error with no status', code: 'ERR_BAD_REQUEST' },
    { label: 'cancelled request', code: 'ERR_CANCELED' },
  ])(
    'should rethrow the http error for $label',
    async ({ errorStatusCode, errorDescription, code }) => {
      $.step.parameters.text = 'test message'
      $.step.parameters.chatId = '123'
      $.step.parameters.disableNotification = null

      const httpError = makeHttpError({
        data: {
          description: errorDescription,
        },
        status: errorStatusCode,
        code,
      })

      mocks.httpPost.mockRejectedValueOnce(httpError)
      const error = await sendMessageAction.run!($).catch((error_) => error_)
      expect(error).toBe(httpError)
      expect(error).toBeInstanceOf(HttpError)
    },
  )
})
