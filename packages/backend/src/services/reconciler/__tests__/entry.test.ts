import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { MockInstance } from 'vitest'
import type { Logger } from 'winston'

import type { createRedisClient } from '@/config/redis'

const mocks = vi.hoisted(() => ({
  runChecksOnce: vi.fn<
    (typeof import('@/services/reconciler/run-checks'))['runChecksOnce']
  >(() => Promise.resolve(true)),
  createReconcilerChecks:
    vi.fn<
      (typeof import('@/services/reconciler/checks'))['createReconcilerChecks']
    >(),
  createReconcilerRedisClient:
    vi.fn<
      (typeof import('@/services/reconciler/redis'))['createReconcilerRedisClient']
    >(),
  logReconcilerRedisErrors:
    vi.fn<
      (typeof import('@/services/reconciler/redis'))['logReconcilerRedisErrors']
    >(),
  knexDestroy: vi.fn<(typeof import('@/config/database'))['client']['destroy']>(
    async () => {},
  ),
}))

vi.mock('@/helpers/tracer', () => ({ default: {} }))

vi.mock('@/config/orm', () => ({}))

vi.mock('@/config/database', () => ({
  client: { destroy: mocks.knexDestroy },
}))

vi.mock('@/services/reconciler/redis', async (importOriginal) => ({
  ...(await importOriginal()),
  createReconcilerRedisClient: mocks.createReconcilerRedisClient,
  logReconcilerRedisErrors: mocks.logReconcilerRedisErrors,
}))

// Wraps the real factory, so the test sees which Redis clients the checks get.
vi.mock('@/services/reconciler/checks', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/reconciler/checks')>()

  return {
    createReconcilerChecks: mocks.createReconcilerChecks.mockImplementation(
      actual.createReconcilerChecks,
    ),
  }
})

vi.mock('@/services/reconciler/run-checks', () => ({
  runChecksOnce: mocks.runChecksOnce,
}))

type Handler = (...args: unknown[]) => unknown

const RUN_DEADLINE_MILLIS = 300_000
const CLOSE_WAIT_MILLIS = 20_000

const never = <T>(): Promise<T> => new Promise<T>(() => {})

type RedisClient = ReturnType<typeof createRedisClient>

interface StartedReconciler {
  logger: Logger
  redisAppDataClient: RedisClient
  logError: MockInstance<Logger['error']>
  endLogger: MockInstance<Logger['end']>
  quitJobsRedis: MockInstance<RedisClient['quit']>
  quitAppDataRedis: MockInstance<RedisClient['quit']>
}

describe('reconciler entry', () => {
  const handlers = new Map<string, Handler>()
  let processOn: ReturnType<typeof vi.spyOn>
  let processExit: ReturnType<typeof vi.spyOn>

  // Loads the reconciler's real logger and Redis clients first, so a test can stub them before the run starts.
  const startReconciler = async (
    arrange?: (reconciler: StartedReconciler) => void,
  ): Promise<StartedReconciler> => {
    handlers.clear()
    vi.resetModules()

    const { default: logger } =
      (await import('@/helpers/logger.js')) as unknown as typeof import('@/helpers/logger.js')

    const { redisAppDataClient } =
      (await import('@/helpers/redis-app-data.js')) as unknown as typeof import('@/helpers/redis-app-data.js')

    const reconcilerRedis = await vi.importActual<
      typeof import('@/services/reconciler/redis')
    >('@/services/reconciler/redis')

    logger.silent = true
    mocks.logReconcilerRedisErrors.mockImplementation(
      reconcilerRedis.logReconcilerRedisErrors,
    )

    const jobsRedis = reconcilerRedis.createReconcilerRedisClient()
    mocks.createReconcilerRedisClient.mockReturnValueOnce(jobsRedis)

    const reconciler: StartedReconciler = {
      logger,
      redisAppDataClient,
      logError: vi.spyOn(logger, 'error'),
      endLogger: vi.spyOn(logger, 'end'),
      quitJobsRedis: vi.spyOn(jobsRedis, 'quit'),
      quitAppDataRedis: vi.spyOn(redisAppDataClient, 'quit'),
    }

    arrange?.(reconciler)
    await import('@/reconciler.js')

    return reconciler
  }

  beforeAll(() => {
    processOn = vi.spyOn(process, 'on').mockImplementation(((
      event: string,
      handler: Handler,
    ) => {
      handlers.set(event, handler)

      return process
    }) as typeof process.on)
    processExit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit)
  })

  afterAll(() => {
    processOn.mockRestore()
    processExit.mockRestore()
  })

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('exits 0 after the checks succeed, the connections close and the logger flushes', async () => {
    const { endLogger, quitJobsRedis, quitAppDataRedis } =
      await startReconciler()

    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.runChecksOnce).toHaveBeenCalledWith({
      checks: mocks.createReconcilerChecks.mock.results[0]?.value,
    })
    expect(processExit).toHaveBeenCalledOnce()
    expect(processExit).toHaveBeenCalledWith(0)

    expect(quitAppDataRedis).toHaveBeenCalled()

    const [destroyOrder] = mocks.knexDestroy.mock.invocationCallOrder
    const [quitOrder] = quitJobsRedis.mock.invocationCallOrder
    const [endOrder] = endLogger.mock.invocationCallOrder
    const [exitOrder] = processExit.mock.invocationCallOrder
    expect(destroyOrder).toBeLessThan(quitOrder)
    expect(quitOrder).toBeLessThan(endOrder)
    expect(endOrder).toBeLessThan(exitOrder)
  })

  it('exits 1 when a check fails', async () => {
    mocks.runChecksOnce.mockResolvedValueOnce(false)

    const { endLogger } = await startReconciler()
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.knexDestroy).toHaveBeenCalled()
    expect(endLogger).toHaveBeenCalled()
    expect(processExit).toHaveBeenCalledOnce()
    expect(processExit).toHaveBeenCalledWith(1)
  })

  it('exits 1 and logs the deadline when the run passes it', async () => {
    mocks.runChecksOnce.mockReturnValueOnce(never())

    const { logError, quitJobsRedis, endLogger } = await startReconciler()
    await vi.advanceTimersByTimeAsync(RUN_DEADLINE_MILLIS - 1)
    expect(processExit).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: 'reconciler-run-deadline' }),
    )
    expect(quitJobsRedis).toHaveBeenCalled()
    expect(endLogger).toHaveBeenCalled()
    expect(processExit).toHaveBeenCalledWith(1)
  })

  it('counts missed runs on the app data Redis and logs its errors', async () => {
    const { redisAppDataClient } = await startReconciler()
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.createReconcilerChecks).toHaveBeenCalledWith(
      expect.objectContaining({ markerRedis: redisAppDataClient }),
    )
    expect(mocks.logReconcilerRedisErrors).toHaveBeenCalledWith(
      redisAppDataClient,
    )
  })

  it('exits after the close wait when closing a connection hangs', async () => {
    const { endLogger } = await startReconciler(({ quitJobsRedis }) => {
      quitJobsRedis.mockReturnValueOnce(never())
    })

    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MILLIS - 1)
    expect(processExit).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)

    expect(endLogger).toHaveBeenCalled()
    expect(processExit).toHaveBeenCalledWith(0)
  })

  it('exits 1 at the deadline when the logger never flushes', async () => {
    await startReconciler(({ endLogger, logger }) => {
      endLogger.mockReturnValueOnce(logger)
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(processExit).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(RUN_DEADLINE_MILLIS)

    expect(processExit).toHaveBeenCalledWith(1)
  })

  it.each(['uncaughtException', 'unhandledRejection'])(
    'exits 1 on %s',
    async (event) => {
      mocks.runChecksOnce.mockReturnValueOnce(never())
      const { logError, endLogger } = await startReconciler()

      handlers.get(event)?.(new Error('boom'))
      await vi.advanceTimersByTimeAsync(0)

      expect(logError).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: 'reconciler-fatal-error',
          errorName: 'Error',
          errorMessage: 'boom',
        }),
      )
      expect(endLogger).toHaveBeenCalled()
      expect(processExit).toHaveBeenCalledOnce()
      expect(processExit).toHaveBeenCalledWith(1)
    },
  )

  it('exits 1 on SIGTERM', async () => {
    mocks.runChecksOnce.mockReturnValueOnce(never())
    const { logError, quitJobsRedis } = await startReconciler()

    handlers.get('SIGTERM')?.()
    await vi.advanceTimersByTimeAsync(0)

    expect(logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: 'reconciler-stopped' }),
    )
    expect(mocks.knexDestroy).toHaveBeenCalled()
    expect(quitJobsRedis).toHaveBeenCalled()
    expect(processExit).toHaveBeenCalledOnce()
    expect(processExit).toHaveBeenCalledWith(1)
  })

  it('exits 1 when a run that succeeded fails while closing connections', async () => {
    await startReconciler(({ quitJobsRedis }) => {
      quitJobsRedis.mockReturnValueOnce(never())
    })
    await vi.advanceTimersByTimeAsync(0)

    handlers.get('SIGTERM')?.()
    await vi.advanceTimersByTimeAsync(CLOSE_WAIT_MILLIS)

    expect(processExit).toHaveBeenCalledOnce()
    expect(processExit).toHaveBeenCalledWith(1)
  })
})
