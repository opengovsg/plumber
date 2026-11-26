import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  consumerStart: vi.fn(),
  consumerStop: vi.fn(),
  consumerOn: vi.fn(),
  consumerOnce: vi.fn(),
  consumerCreate: vi.fn(),
  processSesEvent:
    vi.fn<(typeof import('@/helpers/process-ses-event'))['processSesEvent']>(),
  loggerInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  sqsClient: vi.fn(),
  sqsQueueUrl: 'https://sqs.ap-southeast-1.amazonaws.com/123/ses-events',
  sesCredentials: undefined as
    | { accessKeyId: string; secretAccessKey: string }
    | undefined,
}))

vi.mock(import('@aws-sdk/client-sqs'), () => ({
  SQSClient: mocks.sqsClient,
}))

vi.mock(import('sqs-consumer'), () => ({
  Consumer: {
    create: mocks.consumerCreate.mockReturnValue({
      start: mocks.consumerStart,
      stop: mocks.consumerStop,
      on: mocks.consumerOn,
      once: mocks.consumerOnce,
    }),
  },
}))

vi.mock(import('@/helpers/process-ses-event'), () => ({
  processSesEvent: mocks.processSesEvent,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: mocks.loggerInfo,
    error: mocks.loggerError,
  },
}))

vi.mock(import('@/config/app'), () => ({
  default: {
    ses: {
      get sqsQueueUrl() {
        return mocks.sqsQueueUrl
      },
      get credentials() {
        return mocks.sesCredentials
      },
    },
  },
}))

const loadFixture = (name: string): string =>
  readFileSync(resolve(__dirname, '../../../ses-test-events', name), 'utf-8')

const importFresh = async () => {
  vi.resetModules()

  return import('../ses-consumer')
}

describe('SES consumer wiring', () => {
  beforeEach(() => {
    mocks.consumerCreate.mockClear()
    mocks.consumerStart.mockClear()
    mocks.consumerStop.mockClear()
    mocks.consumerOn.mockClear()
    mocks.consumerOnce.mockClear()
    mocks.processSesEvent.mockReset()
    mocks.loggerInfo.mockClear()
    mocks.loggerError.mockClear()
    mocks.sqsClient.mockClear()
    mocks.sqsQueueUrl =
      'https://sqs.ap-southeast-1.amazonaws.com/123/ses-events'
    mocks.sesCredentials = undefined
  })

  it('does not start the consumer when SQS_QUEUE_URL is unset', async () => {
    mocks.sqsQueueUrl = ''

    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    expect(mocks.consumerCreate).not.toHaveBeenCalled()
    expect(mocks.consumerStart).not.toHaveBeenCalled()
    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      expect.stringContaining('SQS_QUEUE_URL not set'),
    )
  })

  it('starts the consumer when SQS_QUEUE_URL is set', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    expect(mocks.consumerCreate).toHaveBeenCalledOnce()
    expect(mocks.consumerStart).toHaveBeenCalledOnce()

    const createOptions = mocks.consumerCreate.mock.calls[0][0]
    expect(createOptions.queueUrl).toBe(mocks.sqsQueueUrl)
    expect(createOptions.batchSize).toBe(10)
    expect(createOptions.waitTimeSeconds).toBe(20)
    expect(createOptions.handleMessage).toBeTypeOf('function')
  })

  it('polls with the explicit credentials when they are configured', async () => {
    mocks.sesCredentials = {
      accessKeyId: 'AKIAVAPT',
      secretAccessKey: 'vapt-secret',
    }

    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    expect(mocks.sqsClient).toHaveBeenCalledWith({
      credentials: mocks.sesCredentials,
      region: 'ap-southeast-1',
    })
    expect(mocks.consumerCreate.mock.calls[0][0].sqs).toBeInstanceOf(
      mocks.sqsClient,
    )
  })

  // Undefined credentials are what make the SDK fall back to the default
  // provider chain (SSO locally, task role in ECS).
  it('polls with undefined credentials when none are configured', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    const sqsOptions = mocks.sqsClient.mock.calls[0][0]
    expect(sqsOptions).toHaveProperty('credentials', undefined)
    expect(sqsOptions).toHaveProperty('region', 'ap-southeast-1')
  })

  it('is idempotent — second call does not re-create the consumer', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()
    startSesConsumer()

    expect(mocks.consumerCreate).toHaveBeenCalledOnce()
    expect(mocks.consumerStart).toHaveBeenCalledOnce()
  })

  it('handleMessage parses the body and dispatches to processSesEvent', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    const { handleMessage } = mocks.consumerCreate.mock.calls[0][0]

    const message = {
      MessageId: 'sqs-msg-1',
      Body: loadFixture('ses-bounce-permanent.json'),
    }

    const result = await handleMessage(message)

    expect(mocks.processSesEvent).toHaveBeenCalledOnce()
    const call = mocks.processSesEvent.mock.calls[0][0]
    expect(call.sqsMessageId).toBe('sqs-msg-1')
    expect(call.sesEvent.eventType).toBe('Bounce')
    // Returning the message tells sqs-consumer to delete (ack) it
    expect(result).toBe(message)
  })

  it('handleMessage re-throws on poison messages (unparseable body) so SQS redelivers to the DLQ', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    const { handleMessage } = mocks.consumerCreate.mock.calls[0][0]

    const message = {
      MessageId: 'sqs-msg-poison',
      Body: 'not valid json {{{',
    }

    // Throwing nacks the message; SQS redelivers up to MaxReceiveCount, then the
    // queue's redrive policy routes it to the DLQ. It must NOT be ack'd.
    await expect(handleMessage(message)).rejects.toThrow()

    expect(mocks.processSesEvent).not.toHaveBeenCalled()
    expect(mocks.loggerError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse SQS message'),
      expect.objectContaining({
        event: 'ses-poison-message',
        sqsMessageId: 'sqs-msg-poison',
        // full body is logged (not just its length) to aid debugging
        body: 'not valid json {{{',
      }),
    )
  })

  it('handleMessage re-throws on a valid SES event of an unhandled type (rejected by the parser)', async () => {
    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    const { handleMessage } = mocks.consumerCreate.mock.calls[0][0]

    // SNS only subscribes Bounce/Complaint, but if anything else slips through
    // it fails the strict union and is treated as poison.
    const message = {
      MessageId: 'sqs-msg-delivery',
      Body: JSON.stringify({
        Message: JSON.stringify({ eventType: 'Delivery', mail: {} }),
      }),
    }

    await expect(handleMessage(message)).rejects.toThrow()

    expect(mocks.processSesEvent).not.toHaveBeenCalled()
    expect(mocks.loggerError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse SQS message'),
      expect.objectContaining({ event: 'ses-poison-message' }),
    )
  })

  it('handleMessage propagates processSesEvent errors so SQS redelivers', async () => {
    mocks.processSesEvent.mockRejectedValueOnce(new Error('db down'))

    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    const { handleMessage } = mocks.consumerCreate.mock.calls[0][0]

    const message = {
      MessageId: 'sqs-msg-retry',
      Body: loadFixture('ses-bounce-permanent.json'),
    }

    await expect(handleMessage(message)).rejects.toThrow('db down')
  })

  it('stopSesConsumer is a no-op if the consumer was never started', async () => {
    mocks.sqsQueueUrl = ''

    const { startSesConsumer, stopSesConsumer } = await importFresh()
    startSesConsumer()
    await stopSesConsumer()

    expect(mocks.consumerStop).not.toHaveBeenCalled()
  })

  it('does not register its own SIGTERM listener', async () => {
    const before = process.listenerCount('SIGTERM')

    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    expect(process.listenerCount('SIGTERM')).toBe(before)
  })

  it('stopSesConsumer resolves only after the consumer emits "stopped"', async () => {
    const { startSesConsumer, stopSesConsumer } = await importFresh()
    startSesConsumer()

    let isResolved = false

    const stopping = stopSesConsumer().then(() => {
      isResolved = true
    })

    await new Promise((resolve) => setImmediate(resolve))

    expect(mocks.consumerStop).toHaveBeenCalledOnce()
    expect(isResolved).toBe(false)

    const stoppedCall = mocks.consumerOnce.mock.calls.find(
      ([eventName]) => eventName === 'stopped',
    )

    ;(stoppedCall![1] as () => void)()
    await stopping

    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      expect.stringContaining('shutdown complete'),
    )
  })
})
