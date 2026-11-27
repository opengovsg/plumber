import type { Knex } from 'knex'
import { Settings as LuxonSettings } from 'luxon'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { recordQueries } from '@/test/recording-knex'
import type { RecordedQuery } from '@/test/recording-knex'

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

const EXECUTIONS_SELECT = 'select executions.id as id'
const STEPS_SELECT = 'select execution_steps.id'

const DELETED_FLOWS =
  'flow_id in (select id from flows where deleted_at is not null)'

const ANTI_JOIN =
  'left join flows as f_tex on executions.id = f_tex.test_execution_id'

const ANTI_JOIN_FILTER = 'f_tex.test_execution_id is null'

const NON_TEST_BRANCH =
  /\(test_run = \$(?<testRun>\d+) and executions\.created_at < \$(?<cutoff>\d+) and status in \(\$(?<first>\d+), \$(?<second>\d+)\)\)/u

const TEST_BRANCH =
  /\(test_run = \$(?<testRun>\d+) and executions\.created_at < \$(?<cutoff>\d+)\)/u

const CURSOR =
  /\(executions\.created_at, executions\.id\) > \(\$(?<createdAt>\d+)::timestamptz, \$(?<id>\d+)::uuid\)/u

let readerQueries: RecordedQuery[] = []
let writerQueries: RecordedQuery[] = []

// Answers each executions SELECT with the next batch, and each step SELECT by its execution id.
// Rows without a cursorCreatedAt get their createdAt in Postgres text form.
const setupDb = (
  batches: (ExecutionRow & { cursorCreatedAt?: string })[][],
  stepsByExecutionId: Record<string, ExecutionStepRow[] | Error> = {},
) => {
  let batchIndex = 0

  readerQueries = recordQueries(archivalDbReader, ({ statement, bindings }) => {
    if (statement.startsWith(EXECUTIONS_SELECT)) {
      const batch = batches[batchIndex] ?? []
      batchIndex += 1

      return {
        rows: batch.map((row) => ({
          cursorCreatedAt: '2024-01-01 00:00:00+00',
          ...row,
        })),
      }
    }

    if (statement.startsWith(STEPS_SELECT)) {
      const steps = stepsByExecutionId[String(bindings[0])] ?? []

      if (steps instanceof Error) {
        throw steps
      }

      return { rows: steps }
    }

    throw new Error(`unexpected reader query: ${statement}`)
  })

  writerQueries = recordQueries(archivalDb)
}

const executionSelects = () =>
  readerQueries.filter(({ statement }) =>
    statement.startsWith(EXECUTIONS_SELECT),
  )

const firstExecutionSelect = () => {
  const [select] = executionSelects()

  return select
}

// Maps each `$n` placeholder that `pattern` names to the value bound to it.
const branchBindings = (
  query: RecordedQuery,
  pattern: RegExp,
): Record<string, Knex.Value | undefined> =>
  Object.fromEntries(
    Object.entries(pattern.exec(query.statement)?.groups ?? {}).map(
      ([name, index]) => [name, query.bindings[Number(index) - 1]],
    ),
  )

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
    expect(executionSelects()).toHaveLength(1)
  })

  it('fetches full batches until one comes back empty', async () => {
    archivalConfig.archiveBatchSize = 1
    setupDb([[makeExecution('e1')], [makeExecution('e2')], []])

    await runArchivalLoop(new AbortController().signal)

    expect(archiveExecution).toHaveBeenCalledTimes(2)
    expect(executionSelects()).toHaveLength(3)
    expect(branchBindings(executionSelects()[2], CURSOR)).toStrictEqual({
      createdAt: '2024-01-01 00:00:00+00',
      id: 'e2',
    })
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
      readerQueries.filter(({ statement }) =>
        statement.startsWith(STEPS_SELECT),
      ),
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

      expect(firstExecutionSelect().statement).toContain(
        'order by executions.created_at asc, executions.id asc',
      )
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

      const [first, second] = executionSelects()
      expect(first.statement).not.toMatch(CURSOR)
      expect(branchBindings(second, CURSOR)).toStrictEqual({
        createdAt: tiedAt,
        id: 'e3',
      })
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
      expect(executionSelects()).toHaveLength(1)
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
    it('uses strict less-than so active-flow executions exactly at the cutoff are not selected', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      expect(firstExecutionSelect().statement).toMatch(NON_TEST_BRANCH)
    })

    it('sets the cutoff to retentionDays days before now', async () => {
      setupDb([[]])

      const before = new Date()
      before.setDate(before.getDate() - 90)

      await runArchivalLoop(new AbortController().signal)

      const after = new Date()
      after.setDate(after.getDate() - 90)

      const { cutoff } = branchBindings(firstExecutionSelect(), NON_TEST_BRANCH)

      expect(cutoff).toBeInstanceOf(Date)
      const cutoffMs = cutoff instanceof Date ? cutoff.getTime() : Number.NaN
      expect(cutoffMs).toBeGreaterThanOrEqual(before.getTime() - 100)
      expect(cutoffMs).toBeLessThanOrEqual(after.getTime() + 100)
    })

    it('does not apply the cutoff to deleted-flow executions', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      // The deleted-flows branch is only the subquery filter, with no created_at condition.
      expect(firstExecutionSelect().statement).toContain(
        `where ((${DELETED_FLOWS}) or (`,
      )
    })
  })

  it('uses archivalDbReader for eligibility + execution_steps, archivalDb for the DELETE', async () => {
    const batch = [makeExecution('e1')]
    setupDb([batch])

    await runArchivalLoop(new AbortController().signal)

    // Reads use the replica
    const readerStatements = readerQueries.map(({ statement }) => statement)
    expect(readerStatements).toContainEqual(
      expect.stringContaining('from executions '),
    )
    expect(readerStatements).toContainEqual(
      expect.stringContaining('from execution_steps '),
    )
    expect(writerQueries).toStrictEqual([])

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

      const { statement } = firstExecutionSelect()
      expect(statement).toContain(`where ((${DELETED_FLOWS}) or (`)
      expect(statement).not.toContain(`where ${DELETED_FLOWS} and`)
    })

    it('uses a simple whereIn(flow_id, deleted flows) query when flag is true', async () => {
      archivalConfig.archiveDeletedFlowsOnly = true
      setupDb([[]])

      await runArchivalLoop(new AbortController().signal)

      // No three-branch WHERE — skipped entirely for the fast path
      const { statement } = firstExecutionSelect()
      expect(statement).toContain(`where ${DELETED_FLOWS} and`)
      expect(statement).not.toContain('test_run =')
    })

    it('uses a subquery on flows.deleted_at for the filter', async () => {
      archivalConfig.archiveDeletedFlowsOnly = true
      setupDb([[]])

      await runArchivalLoop(new AbortController().signal)

      expect(firstExecutionSelect().statement).toContain(DELETED_FLOWS)
    })

    describe('archiveTestRuns', () => {
      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, uses a two-branch eligibility query', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        // Callback-based query — NOT the simple whereIn fast path
        // Two branches: deleted-flows + test-active
        expect(firstExecutionSelect().statement).toMatch(
          /where \(\(flow_id in \(select id from flows where deleted_at is not null\)\) or \(test_run = \$\d+ and executions\.created_at < \$\d+\)\) and/u,
        )
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, test branch selects test_run=true with cutoff', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        expect(
          branchBindings(firstExecutionSelect(), TEST_BRANCH),
        ).toStrictEqual({ testRun: true, cutoff: expect.any(Date) })
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=false, still uses simple whereIn (unchanged)', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = false
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        const { statement } = firstExecutionSelect()
        expect(statement).toContain(`where ${DELETED_FLOWS} and`)
        expect(statement).not.toContain('test_run =')
      })

      it('with archiveDeletedFlowsOnly=true and archiveTestRuns=true, test_execution_id anti-join still applies', async () => {
        archivalConfig.archiveDeletedFlowsOnly = true
        archivalConfig.archiveTestRuns = true
        setupDb([[]])

        await runArchivalLoop(new AbortController().signal)

        const { statement } = firstExecutionSelect()
        expect(statement).toContain(ANTI_JOIN)
        expect(statement).toContain(ANTI_JOIN_FILTER)
      })
    })
  })

  describe('eligibility WHERE clause', () => {
    it('has three branches: deleted-flows, non-test-active, test-active', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const { statement } = firstExecutionSelect()
      expect(statement).toContain(`where ((${DELETED_FLOWS}) or (`)
      expect(statement).toMatch(NON_TEST_BRANCH)
      expect(statement).toMatch(TEST_BRANCH)
      expect(statement.split(' or (test_run = ')).toHaveLength(3)
    })

    it('includes non-test executions on active flows with terminal statuses', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      expect(
        branchBindings(firstExecutionSelect(), NON_TEST_BRANCH),
      ).toStrictEqual({
        testRun: false,
        cutoff: expect.any(Date),
        first: 'success',
        second: 'failure',
      })
    })

    it('selects test executions on active flows by test_run + cutoff only', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const select = firstExecutionSelect()
      expect(branchBindings(select, TEST_BRANCH)).toStrictEqual({
        testRun: true,
        cutoff: expect.any(Date),
      })
      // test_execution_id protection is a global top-level guard, not per-branch
      expect(TEST_BRANCH.exec(select.statement)?.[0]).not.toContain(
        'test_execution_id',
      )
    })
  })

  describe('test_execution_id guard', () => {
    it('excludes flows.test_execution_id rows via LEFT JOIN anti-join at the top level', async () => {
      setupDb([[]])
      await runArchivalLoop(new AbortController().signal)

      const { statement } = firstExecutionSelect()
      expect(statement).toContain(ANTI_JOIN)
      expect(statement).toContain(`)) and ${ANTI_JOIN_FILTER} and`)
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
