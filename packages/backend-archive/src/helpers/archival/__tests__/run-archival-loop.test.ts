import { fromAny } from '@total-typescript/shoehorn'
import { Settings as LuxonSettings } from 'luxon'
import type { Mock } from 'vitest'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

vi.mock(import('../config'), () => ({
  archivalConfig: {
    archiveDryRun: false,
    archiveRetentionDays: 90,
    archiveBatchSize: 500,
    archiveBatchSleepMs: 0,
    archiveBucket: 'archive-bucket',
    archiveDeletedFlowsOnly: false,
    archiveTestRuns: false,
    archiveIntraBatchConcurrency: 10,
  },
}))

vi.mock(import('../logger'))

vi.mock(import('../s3-client'), () => ({
  archiveS3Client: {},
  putArchiveObject: vi
    .fn<(typeof import('../s3-client'))['putArchiveObject']>()
    .mockResolvedValue(undefined),
}))

vi.mock(import('../archive-execution'))

vi.mock(import('../db'), () => ({
  archivalDb: vi.fn<(typeof import('../db'))['archivalDb']>(),
  archivalDbReader: vi.fn<(typeof import('../db'))['archivalDbReader']>(),
}))

import { archiveExecution } from '../archive-execution'
import { archivalConfig } from '../config'
import { archivalDb, archivalDbReader } from '../db'
import logger from '../logger'
import { runArchivalLoop } from '../run-archival-loop'
import { putArchiveObject } from '../s3-client'
import type { ExecutionRow, ExecutionStepRow } from '../types'

const makeExecution = (
  id: string,
  overrides: Partial<ExecutionRow> = {},
): ExecutionRow => ({
  id,
  flowId: 'flow-1',
  status: 'success',
  testRun: false,
  internalId: null,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
})

const makeStep = (
  overrides: Partial<ExecutionStepRow> = {},
): ExecutionStepRow => ({
  id: 'step-1',
  executionId: 'exec-1',
  stepId: 'step-def-1',
  appKey: 'formsg',
  key: 'trigger',
  jobId: null,
  status: 'success',
  dataIn: {},
  dataOut: {},
  errorDetails: null,
  metadata: {},
  createdAt: '2024-01-01T00:00:01.000Z',
  updatedAt: '2024-01-01T00:00:01.000Z',
  deletedAt: null,
  ...overrides,
})

// The query builders here are vi.fn() stubs, so captured callbacks receive stubs too.
type StubQueryBuilder = Record<string, Mock>

// Callbacks captured from the executions query builder during each test run
let capturedEligibilityCb: ((qb: StubQueryBuilder) => void) | null = null

let capturedTestExecAntiJoin: {
  table: string
  col1: string
  col2: string
} | null = null

let capturedDeletedFlowsWhereIn: unknown = null

// Bindings of each batch query's keyset condition
let capturedKeysets: string[][] = []

// Rows without a cursorCreatedAt get their createdAt in Postgres text form.
const setupDb = (
  batches: (ExecutionRow & { cursorCreatedAt?: string })[][],
  stepsByExecutionId: Record<string, ExecutionStepRow[] | Error> = {},
) => {
  let batchIdx = 0
  let currentStepsExecutionId: string | null = null
  capturedEligibilityCb = null
  capturedTestExecAntiJoin = null
  capturedDeletedFlowsWhereIn = null
  capturedKeysets = []

  const dbBatches = batches.map((batch) =>
    batch.map((row) => ({
      cursorCreatedAt: '2024-01-01 00:00:00+00',
      ...row,
    })),
  )

  const flowsBuilder = {
    select: vi.fn().mockReturnThis(),
    whereNotNull: vi.fn().mockReturnThis(),
    whereNull: vi.fn().mockReturnThis(),
    whereRaw: vi.fn().mockReturnThis(),
  }

  const stepsBuilder: StubQueryBuilder = {
    select: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockImplementation((...args: unknown[]) => {
      if (args[0] === 'execution_steps.execution_id') {
        currentStepsExecutionId = String(args[1])
      }

      return stepsBuilder
    }),
    orderBy: vi.fn().mockImplementation(() => {
      const steps = stepsByExecutionId[currentStepsExecutionId ?? ''] ?? []

      return steps instanceof Error
        ? Promise.reject(steps)
        : Promise.resolve(steps)
    }),
  }

  const execBuilder: StubQueryBuilder = {
    select: vi.fn().mockReturnThis(),
    leftJoin: vi
      .fn()
      .mockImplementation((table: string, col1: string, col2: string) => {
        capturedTestExecAntiJoin = { table, col1, col2 }

        return execBuilder
      }),
    where: vi.fn().mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'function') {
        capturedEligibilityCb = args[0] as (qb: StubQueryBuilder) => void
      }

      return execBuilder
    }),
    whereIn: vi.fn().mockImplementation((col: string, subquery: unknown) => {
      if (col === 'flow_id') {
        capturedDeletedFlowsWhereIn = subquery
      }

      return execBuilder
    }),
    whereNotIn: vi.fn().mockReturnThis(),
    whereNull: vi.fn().mockReturnThis(),
    whereRaw: vi.fn().mockImplementation((sql: string, bindings: string[]) => {
      if (sql.includes('(executions.created_at, executions.id) >')) {
        capturedKeysets.push(bindings)
      }

      return execBuilder
    }),
    modify: vi.fn().mockImplementation((cb: (qb: StubQueryBuilder) => void) => {
      cb(execBuilder)

      return execBuilder
    }),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi
      .fn()
      // oxlint-disable-next-line vitest/prefer-mock-promise-shorthand -- each call must return the next batch, not the first one
      .mockImplementation(() => Promise.resolve(dbBatches[batchIdx++] ?? [])),
  }

  const tableRouter = (table: string) => {
    if (table === 'flows') {
      return flowsBuilder
    }

    if (table === 'execution_steps') {
      return stepsBuilder
    }

    return execBuilder
  }

  vi.mocked(archivalDbReader).mockImplementation(fromAny(tableRouter))
  Object.assign(archivalDbReader, {
    raw: vi.fn().mockImplementation((expr: string) => expr),
  })
  vi.mocked(archivalDb).mockImplementation(fromAny(tableRouter))
}

describe(runArchivalLoop, () => {
  // TZ formatting replicated here (see appConfig) as tests don't load the app
  // config module.
  beforeAll(() => {
    LuxonSettings.defaultZone = 'Asia/Singapore'
    LuxonSettings.defaultLocale = 'en-SG'
  })

  beforeEach(() => {
    vi.mocked(archiveExecution).mockResolvedValue('archived')
  })

  afterEach(() => {
    vi.clearAllMocks()
    archivalConfig.archiveDeletedFlowsOnly = false
    archivalConfig.archiveTestRuns = false
    archivalConfig.archiveBatchSize = 500
  })

  it('exits immediately when the first batch is empty', async () => {
    setupDb([[]])
    await runArchivalLoop(new AbortController().signal)
    expect(archiveExecution).not.toHaveBeenCalled()
  })

  it('calls archiveExecution for each execution in a batch', async () => {
    const batch = [makeExecution('e1'), makeExecution('e2')]
    setupDb([batch])

    await runArchivalLoop(new AbortController().signal)

    expect(archiveExecution).toHaveBeenCalledTimes(2)
    expect(archiveExecution).toHaveBeenCalledWith(
      batch[0],
      [],
      expect.objectContaining({ dryRun: false }),
    )
  })

  it('keeps runs that started or ran a step on a day not final for analytics', async () => {
    const keepFrom = new Date('2026-11-23T16:00:00.000Z')
    const old = makeExecution('old')

    const startedLate = makeExecution('started-late', {
      createdAt: '2026-11-24T00:00:00.000Z',
    })

    const steppedLate = makeExecution('stepped-late')
    setupDb([[old, startedLate, steppedLate], []], {
      'stepped-late': [makeStep({ createdAt: '2026-11-23T16:00:00.000Z' })],
    })

    await runArchivalLoop(new AbortController().signal, { keepFrom })

    expect(
      vi.mocked(archiveExecution).mock.calls.map(([e]) => e.id),
    ).toStrictEqual(['old'])
    // started-late is held before its steps are read.
    expect(
      vi
        .mocked(archivalDbReader)
        .mock.calls.filter(([table]) => table === 'execution_steps'),
    ).toHaveLength(2)
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'archival.run.complete',
        executions_held_for_analytics: 2,
        executions_skipped: 0,
      }),
    )

    const metaCall = vi
      .mocked(putArchiveObject)
      .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))

    expect(JSON.parse(metaCall![0].body as string)).toMatchObject({
      executionsHeldForAnalytics: 2,
      executionsSkipped: 0,
    })
  })

  it('does not start a new batch after signal is aborted', async () => {
    const controller = new AbortController()

    // Use concurrency=1 so abort is observed before subsequent executions start
    archivalConfig.archiveIntraBatchConcurrency = 1
    // A full first batch, so only the abort stops the second query.
    archivalConfig.archiveBatchSize = 3
    vi.mocked(archiveExecution).mockImplementation(async () => {
      controller.abort()

      return 'archived'
    })

    setupDb([
      [makeExecution('e1'), makeExecution('e2'), makeExecution('e3')],
      [makeExecution('e4')],
    ])

    await runArchivalLoop(controller.signal)

    // With concurrency=1: e1 runs and aborts; e2/e3 see signal.aborted before
    // calling archiveExecution. The second batch is never fetched.
    expect(archiveExecution).toHaveBeenCalledOnce()
  })

  it('continues processing remaining executions after one throws (allSettled)', async () => {
    vi.mocked(archiveExecution)
      .mockRejectedValueOnce(new Error('S3 timeout'))
      .mockResolvedValue('archived')

    setupDb([[makeExecution('e1'), makeExecution('e2'), makeExecution('e3')]])

    await runArchivalLoop(new AbortController().signal)

    expect(archiveExecution).toHaveBeenCalledTimes(3)
  })

  it('logs the execution ID when the step query fails', async () => {
    vi.mocked(archiveExecution).mockResolvedValue('archived')
    const dbError = new Error('connection reset')
    setupDb([[makeExecution('e1'), makeExecution('e2')]], {
      e1: dbError,
      e2: [],
    })

    await runArchivalLoop(new AbortController().signal)

    expect(logger.error).toHaveBeenCalledWith({
      event: 'archival.execution.error',
      executionId: 'e1',
      err: dbError,
    })
    expect(archiveExecution).toHaveBeenCalledOnce()
  })

  describe('keyset cursor', () => {
    it('orders each batch by created_at, then id', async () => {
      setupDb([[makeExecution('e1')]])
      await runArchivalLoop(new AbortController().signal)

      const execBuilder = vi
        .mocked(archivalDbReader)
        .mock.results.find(
          (_r, i) =>
            vi.mocked(archivalDbReader).mock.calls[i][0] === 'executions',
        )!.value

      expect(execBuilder.orderBy).toHaveBeenCalledWith([
        { column: 'executions.created_at' },
        { column: 'executions.id' },
      ])
    })

    it('starts the next batch after the last row, with id breaking a created_at tie, even when every execution fails', async () => {
      archivalConfig.archiveBatchSize = 3
      vi.mocked(archiveExecution).mockRejectedValue(new Error('S3 error'))
      const tiedAt = '2024-01-01 00:00:00.123456+00'
      setupDb([
        [
          makeExecution('e1'),
          { ...makeExecution('e2'), cursorCreatedAt: tiedAt },
          { ...makeExecution('e3'), cursorCreatedAt: tiedAt },
        ],
      ])

      await runArchivalLoop(new AbortController().signal)

      expect(capturedKeysets).toStrictEqual([[tiedAt, 'e3']])
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'archival.batch.complete',
          cursor: { createdAt: tiedAt, id: 'e3' },
        }),
      )
    })

    it('stops after a short batch', async () => {
      setupDb([[makeExecution('e1')], [makeExecution('e2')]])

      await runArchivalLoop(new AbortController().signal)

      expect(archiveExecution).toHaveBeenCalledOnce()
    })
  })

  it('counts skipped executions when archiveExecution returns skipped', async () => {
    vi.mocked(archiveExecution).mockResolvedValue('skipped')
    setupDb([[makeExecution('e1')]])

    // Should complete without throwing even when all executions are skipped
    await expect(
      runArchivalLoop(new AbortController().signal),
    ).resolves.toBeUndefined()
  })

  it('counts skipped executions when archiveExecution throws', async () => {
    vi.mocked(archiveExecution).mockRejectedValue(new Error('S3 timeout'))
    setupDb([[makeExecution('e1')]])

    await expect(
      runArchivalLoop(new AbortController().signal),
    ).resolves.toBeUndefined()
  })

  describe('cutoff date', () => {
    const invokeActiveFlowBranch = (branchIndex: 0 | 1): unknown[][] => {
      // The eligibility callback has three branches:
      //   where(deletedFlows), orWhere(nonTestActive), orWhere(testActive)
      // branchIndex 0 = nonTestActive (first orWhere), 1 = testActive (second orWhere)
      const whereCalls: unknown[][] = []

      const outerQb = {
        where: vi.fn().mockReturnThis(),
        orWhere: vi.fn().mockReturnThis(),
      }

      capturedEligibilityCb!(outerQb)

      const branchCb = outerQb.orWhere.mock.calls[branchIndex][0]

      const branchQb = {
        where: vi.fn().mockImplementation((...args: unknown[]) => {
          whereCalls.push(args)

          return branchQb
        }),
        whereIn: vi.fn().mockReturnThis(),
        whereNotIn: vi.fn().mockReturnThis(),
      }

      branchCb(branchQb)

      return whereCalls
    }

    it('uses strict less-than so active-flow executions exactly at the cutoff are not selected', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const whereCalls = invokeActiveFlowBranch(0)

      const cutoffCall = whereCalls.find(
        (args) => args[0] === 'executions.created_at',
      )

      expect(cutoffCall).toBeDefined()
      expect(cutoffCall![1]).toBe('<')
    })

    it('sets the cutoff to retentionDays days before now', async () => {
      setupDb([[]])

      const before = new Date()
      before.setDate(before.getDate() - 90)

      await runArchivalLoop(new AbortController().signal)

      const after = new Date()
      after.setDate(after.getDate() - 90)

      const whereCalls = invokeActiveFlowBranch(0)

      const cutoffCall = whereCalls.find(
        (args) => args[0] === 'executions.created_at',
      )

      const cutoff = cutoffCall![2] as Date
      expect(cutoff.getTime()).toBeGreaterThanOrEqual(before.getTime() - 100)
      expect(cutoff.getTime()).toBeLessThanOrEqual(after.getTime() + 100)
    })

    it('does not apply the cutoff to deleted-flow executions', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const outerQb = {
        where: vi.fn().mockReturnThis(),
        orWhere: vi.fn().mockReturnThis(),
      }

      capturedEligibilityCb!(outerQb)

      // The deleted-flows branch is the first .where() call
      const deletedFlowsCb = outerQb.where.mock.calls[0][0]

      const deletedFlowsQb = {
        where: vi.fn().mockReturnThis(),
        whereIn: vi.fn().mockReturnThis(),
      }

      deletedFlowsCb(deletedFlowsQb)

      expect(deletedFlowsQb.where).not.toHaveBeenCalledWith(
        'created_at',
        expect.anything(),
        expect.anything(),
      )
      expect(deletedFlowsQb.whereIn).toHaveBeenCalledWith(
        'flow_id',
        expect.anything(),
      )
    })
  })

  it('uses archivalDbReader for eligibility + execution_steps, archivalDb for the DELETE', async () => {
    const batch = [makeExecution('e1')]
    setupDb([batch])

    await runArchivalLoop(new AbortController().signal)

    // Reads use the replica
    expect(archivalDbReader).toHaveBeenCalledWith('executions')
    expect(archivalDbReader).toHaveBeenCalledWith('execution_steps')

    // DELETE transaction uses the writer (passed into archiveExecution)
    expect(archiveExecution).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ knexClient: archivalDb }),
    )
  })

  describe('archiveDeletedFlowsOnly', () => {
    it('uses the full three-branch eligibility query when flag is false', async () => {
      archivalConfig.archiveDeletedFlowsOnly = false
      setupDb([[]])

      await runArchivalLoop(new AbortController().signal)

      expect(capturedEligibilityCb).not.toBeNull()
      expect(capturedDeletedFlowsWhereIn).toBeNull()
    })

    it('uses a simple whereIn(flow_id, deleted flows) query when flag is true', async () => {
      archivalConfig.archiveDeletedFlowsOnly = true
      setupDb([[]])

      await runArchivalLoop(new AbortController().signal)

      // No three-branch WHERE — skipped entirely for the fast path
      expect(capturedEligibilityCb).toBeNull()
      expect(capturedDeletedFlowsWhereIn).not.toBeNull()
    })

    it('uses a subquery on flows.deleted_at for the filter', async () => {
      archivalConfig.archiveDeletedFlowsOnly = true
      setupDb([[]])

      await runArchivalLoop(new AbortController().signal)

      expect(capturedDeletedFlowsWhereIn).not.toBeNull()
      expect(archivalDbReader).toHaveBeenCalledWith('flows')
    })

    describe('archiveTestRuns', () => {
      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, uses a two-branch eligibility query', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        // Callback-based query — NOT the simple whereIn fast path
        expect(capturedEligibilityCb).not.toBeNull()

        const outerQb = {
          where: vi.fn().mockReturnThis(),
          orWhere: vi.fn().mockReturnThis(),
        }

        capturedEligibilityCb!(outerQb)
        // Two branches: deleted-flows (where) + test-active (orWhere)
        expect(outerQb.where).toHaveBeenCalledOnce()
        expect(outerQb.orWhere).toHaveBeenCalledOnce()
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, test branch selects test_run=true with cutoff', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        const outerQb = {
          where: vi.fn().mockReturnThis(),
          orWhere: vi.fn().mockReturnThis(),
        }

        capturedEligibilityCb!(outerQb)

        const testBranchCb = outerQb.orWhere.mock.calls[0][0] as (
          qb: StubQueryBuilder,
        ) => void

        const whereCalls: unknown[][] = []

        const testBranchQb = {
          where: vi.fn().mockImplementation((...args: unknown[]) => {
            whereCalls.push(args)

            return testBranchQb
          }),
        }

        testBranchCb(testBranchQb)

        expect(testBranchQb.where).toHaveBeenCalledWith('test_run', true)

        const cutoffCall = whereCalls.find(
          (args) => args[0] === 'executions.created_at',
        )

        expect(cutoffCall).toBeDefined()
        expect(cutoffCall![1]).toBe('<')
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=false, still uses simple whereIn (unchanged)', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = false
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        expect(capturedEligibilityCb).toBeNull()
        expect(capturedDeletedFlowsWhereIn).not.toBeNull()
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, test_execution_id anti-join still applies', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        expect(capturedTestExecAntiJoin).toStrictEqual({
          table: 'flows as f_tex',
          col1: 'executions.id',
          col2: 'f_tex.test_execution_id',
        })
      })
    })
  })

  describe('eligibility WHERE clause', () => {
    it('has three branches: deleted-flows, non-test-active, test-active', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      expect(capturedEligibilityCb).not.toBeNull()

      const outerQb = {
        where: vi.fn().mockReturnThis(),
        orWhere: vi.fn().mockReturnThis(),
      }

      capturedEligibilityCb!(outerQb)

      expect(outerQb.where).toHaveBeenCalledOnce()
      expect(outerQb.orWhere).toHaveBeenCalledTimes(2)
    })

    it('includes non-test executions on active flows with terminal statuses', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const outerQb = {
        where: vi.fn().mockReturnThis(),
        orWhere: vi.fn().mockReturnThis(),
      }

      capturedEligibilityCb!(outerQb)

      const nonTestActiveCb = outerQb.orWhere.mock.calls[0][0] as (
        qb: StubQueryBuilder,
      ) => void

      const nonTestActiveQb = {
        where: vi.fn().mockReturnThis(),
        whereIn: vi.fn().mockReturnThis(),
      }

      nonTestActiveCb(nonTestActiveQb)

      expect(nonTestActiveQb.where).toHaveBeenCalledWith('test_run', false)
      expect(nonTestActiveQb.whereIn).toHaveBeenCalledWith('status', [
        'success',
        'failure',
      ])
    })

    it('selects test executions on active flows by test_run + cutoff only', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const outerQb = {
        where: vi.fn().mockReturnThis(),
        orWhere: vi.fn().mockReturnThis(),
      }

      capturedEligibilityCb!(outerQb)

      const testActiveCb = outerQb.orWhere.mock.calls[1][0] as (
        qb: StubQueryBuilder,
      ) => void

      const testActiveQb = {
        where: vi.fn().mockReturnThis(),
        whereNotIn: vi.fn().mockReturnThis(),
      }

      testActiveCb(testActiveQb)

      expect(testActiveQb.where).toHaveBeenCalledWith('test_run', true)
      // test_execution_id protection is a global top-level guard, not per-branch
      expect(testActiveQb.whereNotIn).not.toHaveBeenCalled()
    })
  })

  describe('test_execution_id guard', () => {
    it('excludes flows.test_execution_id rows via LEFT JOIN anti-join at the top level', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      expect(capturedTestExecAntiJoin).toStrictEqual({
        table: 'flows as f_tex',
        col1: 'executions.id',
        col2: 'f_tex.test_execution_id',
      })
    })
  })

  describe('stepCounts', () => {
    it('accumulates counts per appKey:key from archived execution steps', async () => {
      const exec1 = makeExecution('e1')
      const exec2 = makeExecution('e2')
      setupDb([[exec1, exec2]], {
        e1: [
          makeStep({
            id: 's1',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
          }),
          makeStep({
            id: 's2',
            executionId: 'e1',
            appKey: 'postman',
            key: 'send-sms',
          }),
        ],
        e2: [
          makeStep({
            id: 's3',
            executionId: 'e2',
            appKey: 'formsg',
            key: 'trigger',
          }),
        ],
      })

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))

      expect(metaCall).toBeDefined()
      const payload = JSON.parse(metaCall![0].body as string)
      expect(payload.stepCounts).toStrictEqual({
        '2024-01-01': {
          formsg: { trigger: 2 },
          postman: { 'send-sms': 1 },
        },
      })
    })

    it('buckets counts per appKey:key by SGT date, not UTC date', async () => {
      const exec1 = makeExecution('e1')
      setupDb([[exec1]], {
        e1: [
          // 2024-01-01T23:30 UTC is 2024-01-02T07:30 SGT (UTC+8).
          makeStep({
            id: 's1',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
            createdAt: '2024-01-01T23:30:00.000Z',
          }),
          makeStep({
            id: 's2',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
            createdAt: '2024-01-01T01:00:00.000Z',
          }),
        ],
      })

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))!

      const payload = JSON.parse(metaCall[0].body as string)
      expect(payload.stepCounts).toStrictEqual({
        '2024-01-01': { formsg: { trigger: 1 } },
        '2024-01-02': { formsg: { trigger: 1 } },
      })
    })

    it('increments nullStepCount for steps where appKey or key is null', async () => {
      const exec1 = makeExecution('e1')
      setupDb([[exec1]], {
        e1: [
          makeStep({
            id: 's1',
            executionId: 'e1',
            appKey: null,
            key: 'trigger',
          }),
          makeStep({
            id: 's2',
            executionId: 'e1',
            appKey: 'formsg',
            key: null,
          }),
          makeStep({
            id: 's3',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
          }),
        ],
      })

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))!

      const payload = JSON.parse(metaCall[0].body as string)
      expect(payload.nullStepCount).toBe(2)
      expect(payload.stepCounts).toStrictEqual({
        '2024-01-01': { formsg: { trigger: 1 } },
      })
    })

    it('does not count steps from skipped executions', async () => {
      vi.mocked(archiveExecution).mockResolvedValueOnce('skipped')
      const exec1 = makeExecution('e1')
      setupDb([[exec1]], {
        e1: [
          makeStep({
            id: 's1',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
          }),
        ],
      })

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))!

      const payload = JSON.parse(metaCall[0].body as string)
      expect(payload.stepCounts).toStrictEqual({})
      expect(payload.nullStepCount).toBe(0)
    })

    it('writes meta file to _meta/runs/{runAt}.json with correct summary fields', async () => {
      const exec1 = makeExecution('e1')
      setupDb([[exec1]], {
        e1: [
          makeStep({
            id: 's1',
            executionId: 'e1',
            appKey: 'formsg',
            key: 'trigger',
          }),
        ],
      })

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))

      expect(metaCall).toBeDefined()
      expect(metaCall![0].key).toMatch(/^_meta\/runs\/.+\.json$/)
      expect(metaCall![0].contentType).toBe('application/json')

      const payload = JSON.parse(metaCall![0].body as string)
      expect(payload).toMatchObject({
        dryRun: false,
        executionsArchived: 1,
        realExecutionsArchived: 1,
        testExecutionsArchived: 0,
        executionsSkipped: 0,
        flowsAffected: 1,
      })
      expect(payload.runAt).toBeTypeOf('string')
      expect(payload.durationMs).toBeTypeOf('number')
    })

    it('does not log run.complete when the meta file write fails', async () => {
      vi.mocked(putArchiveObject).mockRejectedValueOnce(new Error('S3 down'))
      setupDb([[makeExecution('e1')]], { e1: [] })

      await expect(
        runArchivalLoop(new AbortController().signal),
      ).rejects.toThrow('S3 down')

      expect(logger.info).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: 'archival.run.complete' }),
      )
    })

    it('logs the run counts when the meta file write fails', async () => {
      vi.mocked(putArchiveObject).mockRejectedValueOnce(new Error('S3 down'))
      setupDb([[makeExecution('e1'), makeExecution('e2', { testRun: true })]], {
        e1: [],
        e2: [],
      })

      await expect(
        runArchivalLoop(new AbortController().signal),
      ).rejects.toThrow('S3 down')

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'archival.run.meta_write_failed',
          executions_archived: 2,
          real_executions_archived: 1,
          test_executions_archived: 1,
          executions_skipped: 0,
        }),
      )
    })

    it('counts archived test executions separately in the meta file', async () => {
      setupDb(
        [
          [
            makeExecution('e1'),
            makeExecution('e2', { testRun: true }),
            makeExecution('e3', { testRun: true }),
          ],
        ],
        { e1: [], e2: [], e3: [] },
      )

      await runArchivalLoop(new AbortController().signal)

      const metaCall = vi
        .mocked(putArchiveObject)
        .mock.calls.find(([args]) => args.key.startsWith('_meta/runs/'))!

      const payload = JSON.parse(metaCall[0].body as string)
      expect(payload).toMatchObject({
        executionsArchived: 3,
        realExecutionsArchived: 1,
        testExecutionsArchived: 2,
      })
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'archival.run.complete',
          executions_archived: 3,
          real_executions_archived: 1,
          test_executions_archived: 2,
        }),
      )
    })
  })
})
