import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { Consumer } from 'sqs-consumer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  processSesEvent:
    vi.fn<(typeof import('@/helpers/process-ses-event'))['processSesEvent']>(),
  loggerInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  sqsClient: vi.fn<(typeof import('@aws-sdk/client-sqs'))['SQSClient']>(),
  sqsQueueUrl: 'https://sqs.ap-southeast-1.amazonaws.com/123/ses-events',
  sesCredentials: undefined as
    | { accessKeyId: string; secretAccessKey: string }
    | undefined,
}))

vi.mock(import('@aws-sdk/client-sqs'), async (importOriginal) => ({
  ...(await importOriginal()),
  SQSClient: mocks.sqsClient,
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

const spyOnConsumer = () => ({
  create: vi.spyOn(Consumer, 'create'),
  // A started consumer polls SQS.
  start: vi.spyOn(Consumer.prototype, 'start').mockImplementation(() => {}),
  stop: vi.spyOn(Consumer.prototype, 'stop'),
})

let consumerSpies: ReturnType<typeof spyOnConsumer>

const startedConsumerOptions = async () => {
  const { startSesConsumer } = await importFresh()
  startSesConsumer()

  const [[options]] = consumerSpies.create.mock.calls

  return options
}

const startedHandleMessage = async () => {
  const { handleMessage } = await startedConsumerOptions()

  if (!handleMessage) {
    throw new Error('startSesConsumer created a consumer without handleMessage')
  }

  return handleMessage
}

describe('SES consumer wiring', () => {
  beforeEach(() => {
    consumerSpies = spyOnConsumer()
    mocks.processSesEvent.mockReset()
    mocks.loggerInfo.mockClear()
    mocks.loggerError.mockClear()
    mocks.sqsClient.mockClear()
    mocks.sqsQueueUrl =
      'https://sqs.ap-southeast-1.amazonaws.com/123/ses-events'
    mocks.sesCredentials = undefined
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not start the consumer when SQS_QUEUE_URL is unset', async () => {
    mocks.sqsQueueUrl = ''

    const { startSesConsumer } = await importFresh()
    startSesConsumer()

    expect(consumerSpies.create).not.toHaveBeenCalled()
    expect(consumerSpies.start).not.toHaveBeenCalled()
    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      expect.stringContaining('SQS_QUEUE_URL not set'),
    )
  })

  it('starts the consumer when SQS_QUEUE_URL is set', async () => {
    const createOptions = await startedConsumerOptions()

    expect(consumerSpies.create).toHaveBeenCalledOnce()
    expect(consumerSpies.start).toHaveBeenCalledOnce()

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

    const { sqs } = await startedConsumerOptions()

    expect(mocks.sqsClient).toHaveBeenCalledWith({
      credentials: mocks.sesCredentials,
      region: 'ap-southeast-1',
    })
    expect(sqs).toBeInstanceOf(mocks.sqsClient)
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

    expect(consumerSpies.create).toHaveBeenCalledOnce()
    expect(consumerSpies.start).toHaveBeenCalledOnce()
  })

  it('handleMessage parses the body and dispatches to processSesEvent', async () => {
    const handleMessage = await startedHandleMessage()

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
    const handleMessage = await startedHandleMessage()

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
    const handleMessage = await startedHandleMessage()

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

    const handleMessage = await startedHandleMessage()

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

    expect(consumerSpies.stop).not.toHaveBeenCalled()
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

    expect(consumerSpies.stop).toHaveBeenCalledOnce()
    expect(isResolved).toBe(false)

    const [{ value: consumer }] = consumerSpies.create.mock.results
    consumer.emit('stopped')
    await stopping

    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      expect.stringContaining('shutdown complete'),
    )
  })
})
