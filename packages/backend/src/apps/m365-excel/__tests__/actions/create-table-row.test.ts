import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'

import createTableRowAction from '../../actions/create-table-row'

type ConstructRow =
  (typeof import('../../common/workbook-helpers/tables'))['constructMsGraphValuesArrayForRowWrite']

const importRealConstructRow = async (): Promise<ConstructRow> => {
  const tables = await vi.importActual<
    typeof import('../../common/workbook-helpers/tables')
  >('../../common/workbook-helpers/tables')

  return tables.constructMsGraphValuesArrayForRowWrite
}

let realConstructRow: ConstructRow

// Mock dependencies
const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  request: vi.fn(),
  // runBatch authorizes file access ONCE per batch (every job in a batch shares
  // one connection). Default: access granted; the denial test overrides it.
  validateCanAccessFile:
    vi.fn<
      (typeof import('../../common/file-privacy'))['validateCanAccessFile']
    >(),
  validateFileSharedWithFlow:
    vi.fn<
      (typeof import('../../common/flow-shared-files'))['validateFileSharedWithFlow']
    >(),
  parseAuthData: vi.fn(),
  constructRow: vi.fn(),
  loggerError: vi.fn(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.loggerError,
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  },
}))

vi.mock(import('../../common/workbook-session'), () => ({
  default: {
    acquire: mocks.acquire,
  },
}))

vi.mock(import('../../common/file-privacy'), () => ({
  validateCanAccessFile: mocks.validateCanAccessFile,
}))

vi.mock('../../common/flow-shared-files', () => ({
  validateFileSharedWithFlow: mocks.validateFileSharedWithFlow,
}))

// runBatch passes auth data (via parseAuthData) to validateCanAccessFile.
// Both are mocked here, so the stub `$`'s auth need not be real.
vi.mock(import('../../common/auth-data'), () => ({
  parseAuthData: mocks.parseAuthData,
}))

vi.mock(
  import('../../common/workbook-helpers/tables'),
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../common/workbook-helpers/tables')
      >()

    return {
      ...actual,
      constructMsGraphValuesArrayForRowWrite: mocks.constructRow,
    }
  },
)

// Keep this a true unit test: the test-run rate-limit guard constructs a real
// Redis-backed rate limiter at import time, so stub the whole module out.
vi.mock(import('../../FOR_RELEASE_PERIOD_ONLY'), () => ({
  RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024:
    vi.fn<(userEmail: string, $?: IGlobalVariable) => Promise<undefined>>(),
}))

// 0-indexed header row => header sits at sheet row HEADER_ROW_INDEX + 1 (= 10).
const HEADER_ROW_INDEX = 9
const TABLE_COLUMNS = ['Name', 'Age']

// `identity` overrides the access identity (pipe owner + connection + auth
// data) that runBatch asserts is uniform across a batch. Defaults make every
// job share one identity (the normal case: group affinity pins a batch to one
// connection); the mixed-batch tests vary one dimension to exercise the guard.
const makeGlobalVariable = (
  parameters: Record<string, unknown>,
  identity: {
    email?: string
    connectionId?: string
    tenantKey?: string
    folderId?: string
    flowId?: string
  } = {},
): IGlobalVariable =>
  fromPartial<IGlobalVariable>({
    user: { email: identity.email ?? 'tester@open.gov.sg' },
    auth: {
      connectionId: identity.connectionId ?? 'conn-default',
      data: {
        tenantKey: identity.tenantKey ?? 'tenant',
        folderId: identity.folderId ?? 'FOLDER',
      },
    },
    flow: { id: identity.flowId ?? 'flow-id' },
    step: {
      id: 'step-id',
      appKey: 'm365-excel',
      key: createTableRowAction.key,
      position: 2,
      parameters,
    },
    execution: {
      id: 'execution-id',
      testRun: false,
    },
    setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  })

const rowParameters = (name: string, age: string) => ({
  fileId: 'file-1',
  tableId: '{table-1}',
  columnValues: [
    { columnName: 'Name', value: name },
    { columnName: 'Age', value: age },
  ],
})

// Returns the config object passed to each POST /rows request.
const postCalls = () =>
  mocks.request.mock.calls.filter(([, method]) => method === 'post')

const getCalls = () =>
  mocks.request.mock.calls.filter(([, method]) => method === 'get')

// First-inserted-row table-index returned by the POST (Approach A).
const mockGraph = (firstRowIndex: number) => {
  mocks.request.mockImplementation(
    async (_endpoint: string, method: string) => {
      if (method === 'get') {
        return { data: { rowIndex: HEADER_ROW_INDEX, values: [TABLE_COLUMNS] } }
      }

      return { data: { index: firstRowIndex } }
    },
  )
}

describe('createTableRow runBatch', () => {
  beforeAll(async () => {
    realConstructRow = await importRealConstructRow()
  })

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.acquire.mockResolvedValue({ request: mocks.request })
    mocks.validateCanAccessFile.mockResolvedValue(undefined)
    mocks.validateFileSharedWithFlow.mockResolvedValue(undefined)
    mocks.parseAuthData.mockReturnValue({
      status: 'ok',
      data: { tenantKey: 'tenant', folderId: 'FOLDER' },
    })
    mocks.constructRow.mockImplementation(realConstructRow)
    mockGraph(0)
  })

  it('issues a single multi-row POST and a single header fetch for the whole batch', async () => {
    mockGraph(3)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      { $: makeGlobalVariable(rowParameters('Carol', '50')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    // Header read once, rows written in a single POST.
    expect(getCalls()).toHaveLength(1)
    expect(postCalls()).toHaveLength(1)

    const [, , postConfig] = postCalls()[0]
    expect(postConfig.data.index).toBeNull()
    // Each job contributes one ordered row, in batch order.
    expect(postConfig.data.values).toStrictEqual([
      ['Alice', '30'],
      ['Bob', '40'],
      ['Carol', '50'],
    ])
  })

  it('gives each job its own sheetRowNumber from the first inserted index + offset', async () => {
    // First inserted row is at table-index 3 (relative to the header row).
    mockGraph(3)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      { $: makeGlobalVariable(rowParameters('Carol', '50')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    // sheetRowNumber = HEADER_ROW_INDEX + 1 + (firstIndex + i) + 1
    //               = 9 + 1 + (3 + i) + 1 = 14 + i
    expect(jobs[0].$.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 14, success: true },
    })
    expect(jobs[1].$.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 15, success: true },
    })
    expect(jobs[2].$.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 16, success: true },
    })
  })

  it('sanitises formula injection in row values', async () => {
    const job = {
      $: makeGlobalVariable(rowParameters('=HYPERLINK("http://evil")', '1')),
    }

    await createTableRowAction.runBatch!([job])

    const [, , postConfig] = postCalls()[0]
    expect(postConfig.data.values[0][0]).toBe(`'=HYPERLINK("http://evil")`)
  })

  it('throws and sets no action items if the POST fails (all-or-none)', async () => {
    mocks.request.mockImplementation(
      async (_endpoint: string, method: string) => {
        if (method === 'get') {
          return {
            data: { rowIndex: HEADER_ROW_INDEX, values: [TABLE_COLUMNS] },
          }
        }

        throw new Error('Graph POST failed')
      },
    )

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    await expect(createTableRowAction.runBatch!(jobs)).rejects.toThrow(
      'Graph POST failed',
    )
    expect(jobs[0].$.setActionItem).not.toHaveBeenCalled()
    expect(jobs[1].$.setActionItem).not.toHaveBeenCalled()
  })

  it('isolates a job with invalid params and still writes the valid jobs', async () => {
    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      {
        $: makeGlobalVariable({
          fileId: 'file-1',
          tableId: '{table-1}',
          columnValues: [], // violates .min(1)
        }),
      },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    // The valid job committed; the bad one was reported failed and excluded.
    expect(results[0]).toStrictEqual({ status: 'success' })
    expect(results[1]).toMatchObject({
      status: 'failed',
      error: { kind: 'config' },
    })

    // One POST carrying only the valid job's row.
    expect(postCalls()).toHaveLength(1)
    const [, , postConfig] = postCalls()[0]
    expect(postConfig.data.values).toStrictEqual([['Alice', '30']])

    expect(jobs[0].$.setActionItem).toHaveBeenCalled()
    expect(jobs[1].$.setActionItem).not.toHaveBeenCalled()
  })

  it('isolates a job whose column does not exist and still writes the valid jobs', async () => {
    // First inserted row at table-index 3 (relative to the header row).
    mockGraph(3)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      {
        $: makeGlobalVariable({
          fileId: 'file-1',
          tableId: '{table-1}',
          // Passes the params schema (a valid, non-empty string), but no such
          // column exists in the table - so it survives the per-job parse and
          // fails only at row-build time, against the real table columns.
          columnValues: [{ columnName: 'Nonexistent', value: 'x' }],
        }),
      },
      { $: makeGlobalVariable(rowParameters('Carol', '50')) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    // The bad-column job is isolated; the whole batch is NOT sunk.
    expect(results[0]).toStrictEqual({ status: 'success' })
    expect(results[1]).toMatchObject({
      status: 'failed',
      error: { kind: 'config' },
    })
    // The helper's StepError is recorded as-is, not wrapped in another one.
    expect(
      JSON.parse((results[1] as { error: StepError }).error.message).name,
    ).toBe('Column "Nonexistent" does not exist in your table.')
    expect(results[2]).toStrictEqual({ status: 'success' })

    // One POST carrying only the two valid rows; the un-buildable row is excluded.
    expect(postCalls()).toHaveLength(1)
    const [, , postConfig] = postCalls()[0]
    expect(postConfig.data.values).toStrictEqual([
      ['Alice', '30'],
      ['Carol', '50'],
    ])

    // sheetRowNumber uses the position in the WRITTEN set, not the batch index:
    // the surviving rows are contiguous from firstRowIndex 3, so
    // 9 + 1 + (3 + 0) + 1 = 14 and 9 + 1 + (3 + 1) + 1 = 15.
    expect(jobs[0].$.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 14, success: true },
    })
    expect(jobs[2].$.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 15, success: true },
    })
    expect(jobs[1].$.setActionItem).not.toHaveBeenCalled()
  })

  it('reports every job failed and never touches Graph when all jobs are invalid', async () => {
    const jobs = [
      {
        $: makeGlobalVariable({
          fileId: 'file-1',
          tableId: '{table-1}',
          columnValues: [], // violates .min(1)
        }),
      },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    expect(results[0].status).toBe('failed')
    // No valid jobs => no session, no POST.
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(postCalls()).toHaveLength(0)
    expect(jobs[0].$.setActionItem).not.toHaveBeenCalled()
  })

  it('checks file access once for the whole batch', async () => {
    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      { $: makeGlobalVariable(rowParameters('Carol', '50')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    // One access check authorizes the entire batch (every job shares one
    // connection), and all three rows land in the single POST.
    expect(mocks.validateCanAccessFile).toHaveBeenCalledOnce()
    expect(postCalls()).toHaveLength(1)
    expect(postCalls()[0][2].data.values).toHaveLength(3)
  })

  it('fails the whole batch when the shared file-access check is denied', async () => {
    mocks.validateCanAccessFile.mockReset()

    const denial = new StepError({
      name: 'You need write access to use this file in your pipe.',
      solution: 'Ask the file owner to give you edit access, then try again.',
      kind: 'config',
    })

    mocks.validateCanAccessFile.mockRejectedValue(denial)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    // The batch shares one connection, so access is checked once and a denial
    // isolates every job - no session, no POST, no outputs.
    expect(mocks.validateCanAccessFile).toHaveBeenCalledOnce()
    expect(results.every((r) => r.status === 'failed')).toBe(true)
    results.forEach((r) => expect((r as { error: unknown }).error).toBe(denial))
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(postCalls()).toHaveLength(0)
    jobs.forEach((job) => expect(job.$.setActionItem).not.toHaveBeenCalled())
  })

  describe('shared-file check', () => {
    const notShared = new StepError({
      name: 'This file is not shared with this pipe.',
      solution:
        'Ask the pipe owner to select this file in this step, then try again.',
      kind: 'config',
    })

    it('fails every job and never touches Graph when the file is not shared with the pipe', async () => {
      mocks.validateFileSharedWithFlow.mockRejectedValue(notShared)
      const jobs = [
        { $: makeGlobalVariable(rowParameters('Alice', '30')) },
        { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      ]

      const results = await createTableRowAction.runBatch!(jobs)

      results.forEach((r) => {
        expect(r).toStrictEqual({ status: 'failed', error: notShared })
      })
      expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
      expect(mocks.acquire).not.toHaveBeenCalled()
      expect(mocks.request).not.toHaveBeenCalled()
      jobs.forEach((job) => expect(job.$.setActionItem).not.toHaveBeenCalled())
    })

    it('checks each pipe once and writes only the rows of pipes that share the file', async () => {
      mocks.validateFileSharedWithFlow.mockImplementation(
        async ($: IGlobalVariable) => {
          if ($.flow.id === 'unshared-flow') {
            throw notShared
          }
        },
      )
      const jobs = [
        {
          $: makeGlobalVariable(rowParameters('Alice', '30'), {
            flowId: 'unshared-flow',
          }),
        },
        { $: makeGlobalVariable(rowParameters('Bob', '40')) },
        {
          $: makeGlobalVariable(rowParameters('Carol', '50'), {
            flowId: 'unshared-flow',
          }),
        },
        { $: makeGlobalVariable(rowParameters('Dave', '60')) },
      ]

      const results = await createTableRowAction.runBatch!(jobs)

      expect(results.map((r) => r.status)).toStrictEqual([
        'failed',
        'success',
        'failed',
        'success',
      ])
      expect(mocks.validateFileSharedWithFlow).toHaveBeenCalledTimes(2)
      expect(postCalls()).toHaveLength(1)
      expect(postCalls()[0][2].data.values).toStrictEqual([
        ['Bob', '40'],
        ['Dave', '60'],
      ])
      // The session must come from a job whose pipe shares the file.
      expect(mocks.acquire).toHaveBeenCalledWith(jobs[1].$, 'file-1')
      expect(jobs[0].$.setActionItem).not.toHaveBeenCalled()
      expect(jobs[2].$.setActionItem).not.toHaveBeenCalled()
    })

    it('rethrows a non-StepError so the whole batch retries', async () => {
      const dbError = new Error('connection terminated')
      mocks.validateFileSharedWithFlow.mockRejectedValue(dbError)
      const jobs = [{ $: makeGlobalVariable(rowParameters('Alice', '30')) }]

      await expect(createTableRowAction.runBatch!(jobs)).rejects.toBe(dbError)
      expect(mocks.request).not.toHaveBeenCalled()
    })
  })

  it.each([
    [
      'a plain Error from the access check',
      () => mocks.validateCanAccessFile.mockRejectedValue(new Error('boom')),
      'boom',
    ],
    [
      'malformed auth data',
      () =>
        mocks.parseAuthData.mockReturnValue({
          status: 'malformed',
          error: z.object({ a: z.string() }).safeParse(undefined).error,
        }),
      '✖ Invalid input: expected object, received undefined',
    ],
  ])(
    'wraps %s in an internal StepError for every job',
    async (_, arrange, expectedMessage) => {
      arrange()

      const jobs = [
        { $: makeGlobalVariable(rowParameters('Alice', '30')) },
        { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      ]

      const results = await createTableRowAction.runBatch!(jobs)

      results.forEach((r) => {
        const { error } = r as { status: 'failed'; error: StepError }
        expect(r.status).toBe('failed')
        expect(error).toBeInstanceOf(StepError)
        expect(error.kind).toBe('internal')
        expect(error.cause).toBeInstanceOf(Error)
        expect(error.cause).not.toBeInstanceOf(StepError)
        expect(JSON.parse(error.message).details).toStrictEqual({
          error: expectedMessage,
        })
      })
      expect(mocks.acquire).not.toHaveBeenCalled()
    },
  )

  it('fails every job with a config StepError when the connection is missing', async () => {
    mocks.parseAuthData.mockReturnValue({ status: 'missing' })

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    results.forEach((r) => {
      const { error } = r as { status: 'failed'; error: StepError }
      expect(r.status).toBe('failed')
      expect(error).toBeInstanceOf(StepError)
      expect(error.kind).toBe('config')
    })
    expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
    expect(mocks.loggerError).not.toHaveBeenCalled()
  })

  it('logs malformed auth data once with its own event', async () => {
    mocks.parseAuthData.mockReturnValue({
      status: 'malformed',
      error: z.object({ a: z.string() }).safeParse(undefined).error,
    })

    await createTableRowAction.runBatch!([
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ])

    expect(mocks.loggerError).toHaveBeenCalledOnce()
    expect(mocks.loggerError.mock.calls[0][1]).toMatchObject({
      event: 'm365-excel-malformed-auth-data',
      errorName: 'ZodError',
    })
  })

  it('logs one diagnostic for an unexpected access-check error shared by the batch', async () => {
    mocks.validateCanAccessFile.mockRejectedValue(new Error('boom'))

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    expect(mocks.loggerError).toHaveBeenCalledOnce()
    const [, fields] = mocks.loggerError.mock.calls[0]
    expect(fields).toStrictEqual({
      event: 'm365-excel-create-table-row-unexpected-error',
      errorName: 'Error',
      errorMessage: 'boom',
      flowId: 'flow-id',
      stepId: 'step-id',
      executionId: 'execution-id',
    })
  })

  it('does not log a StepError from the access check', async () => {
    mocks.validateCanAccessFile.mockRejectedValue(
      new StepError({ name: 'Denied', solution: 'Fix it', kind: 'config' }),
    )

    await createTableRowAction.runBatch!([
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
    ])

    expect(mocks.loggerError).not.toHaveBeenCalled()
  })

  it('wraps a non-StepError row-build failure in an internal StepError', async () => {
    const buildError = new Error('unexpected')
    mocks.constructRow
      .mockImplementationOnce(realConstructRow)
      .mockImplementationOnce(() => {
        throw buildError
      })

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    expect(results[0]).toStrictEqual({ status: 'success' })
    const { error } = results[1] as { status: 'failed'; error: StepError }
    expect(results[1].status).toBe('failed')
    expect(error).toBeInstanceOf(StepError)
    expect(error.kind).toBe('internal')
    expect(error.cause).toBe(buildError)
    expect(JSON.parse(error.message).details).toStrictEqual({
      error: 'unexpected',
    })
  })

  it('rethrows a transient access-check error so the whole batch retries', async () => {
    mocks.validateCanAccessFile.mockReset()
    // A transient Graph error surfaces as RetriableError (via the m365 http
    // interceptor). Since one check now covers the whole batch, isolating would
    // permanently fail every job on one blip - so it must THROW and let the
    // worker retry the batch, NOT isolate.
    mocks.validateCanAccessFile.mockRejectedValue(
      new RetriableError({
        error: 'Encountered HTTP 503 from MS',
        delayInMs: 'default',
        delayType: 'step',
        kind: 'internal',
      }),
    )

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    await expect(createTableRowAction.runBatch!(jobs)).rejects.toBeInstanceOf(
      RetriableError,
    )
    // No isolation, no write: the throw routes to the worker's retry path.
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(postCalls()).toHaveLength(0)
  })

  // Group affinity should make a mixed-identity batch impossible (the identity
  // is pinned by the group key), but if it ever happens the batch must NOT be
  // authorized by one job's single access check, nor written under one job's
  // session. The single check consumes email + connection + auth data
  // (tenant/folder), so a mismatch in ANY of those must throw before the check.
  it.each([
    ['connection', { connectionId: 'conn-other' }],
    ['user email', { email: 'someone-else@open.gov.sg' }],
    ['tenant', { tenantKey: 'other-tenant' }],
    ['Plumber folder', { folderId: 'OTHER-FOLDER' }],
  ])(
    'throws if the batch mixes a different %s',
    async (_dimension, identityOverride) => {
      const jobs = [
        { $: makeGlobalVariable(rowParameters('Alice', '30')) },
        { $: makeGlobalVariable(rowParameters('Bob', '40'), identityOverride) },
      ]

      await expect(createTableRowAction.runBatch!(jobs)).rejects.toThrow(
        /different access identities/,
      )
      expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
      expect(mocks.acquire).not.toHaveBeenCalled()
    },
  )

  it('throws if the batch mixes different files or tables', async () => {
    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      {
        $: makeGlobalVariable({
          fileId: 'file-1',
          tableId: '{table-2}', // different table
          columnValues: [{ columnName: 'Name', value: 'Bob' }],
        }),
      },
    ]

    await expect(createTableRowAction.runBatch!(jobs)).rejects.toThrow(
      /different files or tables/,
    )
    expect(mocks.acquire).not.toHaveBeenCalled()
  })

  it('fails the whole batch with a config StepError when the header row is empty', async () => {
    mocks.request.mockImplementation(async () => ({
      data: { rowIndex: HEADER_ROW_INDEX, values: [[]] },
    }))

    const jobs = [{ $: makeGlobalVariable(rowParameters('Alice', '30')) }]

    const error = await createTableRowAction.runBatch!(jobs).catch(
      (error_: unknown) => error_,
    )

    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({ kind: 'config' })
    expect(postCalls()).toHaveLength(0)
  })

  it('is a no-op for an empty batch', async () => {
    await expect(createTableRowAction.runBatch!([])).resolves.toStrictEqual([])
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
})

describe('createTableRow run (single-row delegation)', () => {
  beforeAll(async () => {
    realConstructRow = await importRealConstructRow()
  })

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.acquire.mockResolvedValue({ request: mocks.request })
    mocks.validateCanAccessFile.mockResolvedValue(undefined)
    mocks.validateFileSharedWithFlow.mockResolvedValue(undefined)
    mocks.parseAuthData.mockReturnValue({
      status: 'ok',
      data: { tenantKey: 'tenant', folderId: 'FOLDER' },
    })
    mocks.constructRow.mockImplementation(realConstructRow)
    mockGraph(0)
  })

  it('delegates to runBatch and produces one row with the right sheetRowNumber', async () => {
    const $ = makeGlobalVariable(rowParameters('Solo', '99'))

    await createTableRowAction.run!($)

    expect(postCalls()).toHaveLength(1)
    const [, , postConfig] = postCalls()[0]
    expect(postConfig.data.values).toStrictEqual([['Solo', '99']])
    // 9 + 1 + (0 + 0) + 1 = 11
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: { sheetRowNumber: 11, success: true },
    })
  })

  it('throws a config StepError and writes nothing when the file is not shared with the pipe', async () => {
    const notShared = new StepError({
      name: 'This file is not shared with this pipe.',
      solution:
        'Ask the pipe owner to select this file in this step, then try again.',
      kind: 'config',
    })
    mocks.validateFileSharedWithFlow.mockRejectedValue(notShared)
    const $ = makeGlobalVariable(rowParameters('Solo', '99'))

    await expect(createTableRowAction.run!($)).rejects.toBe(notShared)
    expect(mocks.request).not.toHaveBeenCalled()
    expect($.setActionItem).not.toHaveBeenCalled()
  })
})
