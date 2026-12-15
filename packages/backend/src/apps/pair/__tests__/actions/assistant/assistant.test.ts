import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'

import type { PairApiFailure } from '../../../common/assistants-api'

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  invokeAssistant: vi.fn(),
  getAssistant: vi.fn(),
  logInfo: vi.fn(),
}))

vi.mock('@/helpers/logger', () => ({
  default: { info: mocks.logInfo },
}))

vi.mock('@/apps/pair/common/assistants-api', () => ({
  invokeAssistant: mocks.invokeAssistant,
  getAssistant: mocks.getAssistant,
}))

import assistantAction from '@/apps/pair/actions/assistant'

const CONNECTED_AUTH_DATA = {
  apiKey: 'pair_sk_live_abc',
  assistantId: 'assistant_1',
  outputFieldsLastModified: '2026-12-01T00:00:00.000Z',
  screenName: 'Leave assistant',
}

const pairError = (
  code: string,
  retryAfterMs: number | null = null,
): PairApiFailure =>
  ({
    type: 'pair-error',
    code,
    message: 'Pair message',
    retryAfterMs,
  }) as PairApiFailure

const runAndCatch = async ($: IGlobalVariable): Promise<unknown> => {
  try {
    await assistantAction.run!($)
  } catch (error) {
    return error
  }
  throw new Error('Expected run to throw')
}

const getErrorDetails = (error: unknown) =>
  JSON.parse((error as Error).message) as { name: string; solution: string }

describe('Pair assistant action', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      auth: { data: { ...CONNECTED_AUTH_DATA } },
      flow: { id: 'flow-id' },
      step: {
        id: 'step-id',
        appKey: 'pair',
        key: assistantAction.key,
        parameters: { prompt: '<p>Can I take leave on <b>3 March</b>?</p>' },
      },
      execution: { id: 'execution-id', testRun: false },
      setActionItem: mocks.setActionItem,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('sends the prompt as markdown and stores the output under safe keys', async () => {
    mocks.invokeAssistant.mockResolvedValueOnce({
      ok: true,
      data: {
        invocationId: 'assistant_api_invocation_1',
        output: { Answer: 'Yes', 'Days (requested)': 2 },
      },
    })

    await assistantAction.run!($)

    expect(mocks.invokeAssistant).toHaveBeenCalledWith($, {
      apiKey: 'pair_sk_live_abc',
      assistantId: 'assistant_1',
      input: 'Can I take leave on **3 March**?',
    })
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: {
        Answer: 'Yes',
        [`__HEX_ENCODED__${Buffer.from('Days (requested)').toString('hex')}`]: 2,
      },
    })
    expect(mocks.logInfo).toHaveBeenCalledWith(
      'Pair assistant invoked',
      expect.objectContaining({ invocationId: 'assistant_api_invocation_1' }),
    )
  })

  describe('config errors', () => {
    it('rejects a missing prompt', async () => {
      $.step.parameters = {}

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'config' })
      expect(mocks.invokeAssistant).not.toHaveBeenCalled()
    })

    it('rejects a connection without an assistant id', async () => {
      $.auth.data = { apiKey: 'pair_sk_live_abc' }

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).name).toBe(
        'Pair assistant is not connected',
      )
    })

    it('rejects a prompt that is empty once converted', async () => {
      $.step.parameters.prompt = '<p></p>'

      const error = await runAndCatch($)

      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).name).toBe('Prompt is empty')
      expect(mocks.invokeAssistant).not.toHaveBeenCalled()
    })

    it.each([
      ['UNAUTHORIZED', 'Pair rejected the API key'],
      ['API_KEY_EXPIRED', 'Pair API key has expired'],
      ['API_DISABLED', 'The Assistants API is turned off for this assistant'],
      ['INPUT_TOO_LONG', 'Prompt is too long for this Pair assistant'],
      ['OUTPUT_TOO_LONG', "Pair assistant's answer was too long"],
    ])('maps %s to a config StepError', async (code, name) => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError(code),
      })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).name).toBe(name)
    })

    it('maps a 413 without a Pair code to a config StepError', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: { type: 'http-error', status: 413 },
      })

      const error = await runAndCatch($)

      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).name).toBe(
        'Prompt is too long for this Pair assistant',
      )
    })

    it('says when output fields changed after a schema mismatch', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError('OUTPUT_SCHEMA_MISMATCH'),
      })
      mocks.getAssistant.mockResolvedValueOnce({
        ok: true,
        data: {
          id: 'assistant_1',
          name: 'Leave assistant',
          outputFieldsLastModified: '2026-12-10T00:00:00.000Z',
        },
      })

      const error = await runAndCatch($)

      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).solution).toContain(
        'Its output fields changed after you connected it',
      )
    })

    it('leaves out the fields note when the fields have not changed', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError('OUTPUT_SCHEMA_MISMATCH'),
      })
      mocks.getAssistant.mockResolvedValueOnce({
        ok: true,
        data: {
          id: 'assistant_1',
          name: 'Leave assistant',
          outputFieldsLastModified:
            CONNECTED_AUTH_DATA.outputFieldsLastModified,
        },
      })

      const error = await runAndCatch($)

      expect(error).toMatchObject({ kind: 'config' })
      expect(getErrorDetails(error).solution).not.toContain(
        'output fields changed',
      )
    })
  })

  describe('retriable errors', () => {
    it('pauses the connection group for the Retry-After time when rate limited', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError('RATE_LIMITED', 30_000),
      })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(RetriableError)
      expect(error).toMatchObject({
        delayType: 'group',
        delayInMs: 30_000,
        kind: 'internal',
      })
    })

    it('retries a timeout with backoff', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError('TIMEOUT'),
      })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(RetriableError)
      expect(error).toMatchObject({
        delayType: 'step',
        kind: 'third-party',
        maxAttempts: undefined,
      })
    })

    it('retries an internal Pair error only once', async () => {
      mocks.invokeAssistant.mockResolvedValueOnce({
        ok: false,
        failure: pairError('INTERNAL'),
      })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(RetriableError)
      expect(error).toMatchObject({ maxAttempts: 2, kind: 'third-party' })
    })

    it.each([
      [{ type: 'network-error' }],
      [{ type: 'http-error', status: 502 }],
    ])('retries %o as a third-party failure', async (failure) => {
      mocks.invokeAssistant.mockResolvedValueOnce({ ok: false, failure })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(RetriableError)
      expect(error).toMatchObject({ delayType: 'step', kind: 'third-party' })
    })
  })

  describe('internal errors', () => {
    it.each([
      [{ type: 'http-error', status: 403 }],
      [{ type: 'unexpected-body' }],
    ])('maps %o to an internal StepError', async (failure) => {
      mocks.invokeAssistant.mockResolvedValueOnce({ ok: false, failure })

      const error = await runAndCatch($)

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'internal' })
    })
  })
})
