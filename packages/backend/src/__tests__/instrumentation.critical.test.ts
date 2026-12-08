/**
 * Business-critical: "i need traces to be sent to Rome (our self-hosted Langfuse) still"
 */
import { diag } from '@opentelemetry/api'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  langfuse:
    vi.fn<
      (
        ...args: ConstructorParameters<
          (typeof import('@langfuse/otel'))['LangfuseSpanProcessor']
        >
      ) => void
    >(),
  error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  // instrumentation.ts always passes options, so the recorded call keeps them required.
  sdk: vi.fn<
    (
      options: NonNullable<
        ConstructorParameters<
          (typeof import('@opentelemetry/sdk-node'))['NodeSDK']
        >[0]
      >,
    ) => void
  >(),
  start:
    vi.fn<
      InstanceType<
        (typeof import('@opentelemetry/sdk-node'))['NodeSDK']
      >['start']
    >(),
  shutdown: vi
    .fn<
      InstanceType<
        (typeof import('@opentelemetry/sdk-node'))['NodeSDK']
      >['shutdown']
    >()
    .mockResolvedValue(undefined),
  posthogProcessor:
    vi.fn<
      (
        ...args: ConstructorParameters<
          (typeof import('@posthog/ai/otel'))['PostHogSpanProcessor']
        >
      ) => void
    >(),
  // Records the fake client instance first, so tests can match it to the processor's client.
  posthogClient:
    vi.fn<
      (
        client: unknown,
        ...args: ConstructorParameters<
          (typeof import('posthog-node'))['PostHog']
        >
      ) => void
    >(),
  config: {
    appEnv: 'staging',
    posthog: { projectToken: '', host: '' },
    pair: {
      rome: {
        baseUrl: 'https://rome.example.com',
        cloudflare: {
          zeroTrustClientKey: 'cf-client-id',
          zeroTrustSecretKey: 'cf-client-secret',
        },
        aiBuilder: { publicKey: 'pk-ai', secretKey: 'sk-ai' },
        pairAction: { publicKey: 'pk-pair', secretKey: 'sk-pair' },
      },
    },
  },
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: { error: mocks.error, warn: mocks.warn },
}))

vi.mock(import('@/config/app'), () => ({ default: mocks.config }))

vi.mock(import('@langfuse/otel'), () => ({
  LangfuseSpanProcessor: class {
    constructor(...args: Parameters<typeof mocks.langfuse>) {
      mocks.langfuse(...args)
    }
  },
}))

vi.mock(import('@opentelemetry/sdk-node'), () => ({
  NodeSDK: class {
    constructor(...args: Parameters<typeof mocks.sdk>) {
      mocks.sdk(...args)
    }
    start = mocks.start
    shutdown = mocks.shutdown
  },
}))

vi.mock(import('@posthog/ai/otel'), () => ({
  PostHogSpanProcessor: class {
    constructor(...args: Parameters<typeof mocks.posthogProcessor>) {
      mocks.posthogProcessor(...args)
    }
  },
}))

vi.mock(import('posthog-node'), () => ({
  PostHog: class {
    constructor(
      ...args: ConstructorParameters<(typeof import('posthog-node'))['PostHog']>
    ) {
      mocks.posthogClient(this, ...args)
    }
  },
}))

beforeEach(() => {
  // Each case re-imports instrumentation.ts, which registers the diag logger again.
  diag.disable()
  vi.resetModules()
  vi.clearAllMocks()
  mocks.config.posthog = { projectToken: '', host: '' }
})

describe('Rome and PostHog instrumentation', () => {
  it('logs rejected exports through the backend logger', async () => {
    await import('../instrumentation')

    diag.error('PostHog export failed', new Error('HTTP 413'))
    diag.warn('PostHog export warning')

    expect(mocks.error).toHaveBeenCalledWith(
      'OpenTelemetry: PostHog export failed',
      { args: [expect.objectContaining({ message: 'HTTP 413' })] },
    )
    expect(mocks.warn).toHaveBeenCalledWith(
      'OpenTelemetry: PostHog export warning',
      { args: [] },
    )
  })

  it.each([
    { projectToken: '', host: '' },
    { projectToken: 'phc-test', host: '' },
    { projectToken: '', host: 'https://eu.i.posthog.com' },
  ])(
    'keeps both Rome processors when PostHog is incomplete: %j',
    async (config) => {
      mocks.config.posthog = config
      await import('../instrumentation')

      expect(mocks.sdk.mock.calls[0][0].spanProcessors).toHaveLength(2)
      expect(mocks.langfuse).toHaveBeenCalledTimes(2)
      expect(mocks.posthogProcessor).not.toHaveBeenCalled()
      expect(mocks.start).toHaveBeenCalledOnce()
    },
  )

  it('adds PostHog without replacing Rome processors or Cloudflare headers', async () => {
    mocks.config.posthog = {
      projectToken: 'phc-test',
      host: 'https://eu.i.posthog.com/',
    }
    const { shutdownTelemetry } = await import('../instrumentation')

    expect(mocks.sdk.mock.calls[0][0].spanProcessors).toHaveLength(3)
    expect(mocks.langfuse).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        baseUrl: 'https://rome.example.com',
        publicKey: 'pk-ai',
        secretKey: 'sk-ai',
        additionalHeaders: {
          'CF-Access-Client-Id': 'cf-client-id',
          'CF-Access-Client-Secret': 'cf-client-secret',
        },
      }),
    )
    expect(mocks.langfuse).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ publicKey: 'pk-pair', secretKey: 'sk-pair' }),
    )
    expect(mocks.posthogClient).toHaveBeenCalledOnce()

    const [client, clientToken, clientOptions] =
      mocks.posthogClient.mock.calls[0]

    expect(clientToken).toBe('phc-test')
    expect(clientOptions).toStrictEqual({ host: 'https://eu.i.posthog.com/' })
    // The processor must read identity from the same client the request context is entered on.
    expect(mocks.posthogProcessor).toHaveBeenCalledWith({
      projectToken: 'phc-test',
      host: 'https://eu.i.posthog.com/',
      client,
      privacyMode: false,
    })

    await shutdownTelemetry()
    expect(mocks.shutdown).toHaveBeenCalledOnce()
  })
})
