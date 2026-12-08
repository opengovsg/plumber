import type { IGlobalVariable, IJSONObject } from '@plumber/types'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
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
import { z } from 'zod'

import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import createHttpClient from '@/helpers/http-client'
import { logger } from '@/helpers/logger'
import { errorOnUnhandledInternetRequest } from '@/test/msw/unhandled-frame'

import createTableRowAction from '../../actions/create-table-row'
import { validateCanAccessFile } from '../../common/file-privacy'
import { validateFileSharedWithFlow } from '../../common/flow-shared-files'
import { constructMsGraphValuesArrayForRowWrite } from '../../common/workbook-helpers/tables'
import WorkbookSession from '../../common/workbook-session'
import { clearSessionIdFromRedis } from '../../common/workbook-session/redis'

// runBatch authorizes file access ONCE per batch (every job in a batch shares
// one connection). Default: access granted; the denial test overrides it.
vi.mock(import('../../common/file-privacy'), () => ({
  validateCanAccessFile:
    vi.fn<
      (typeof import('../../common/file-privacy'))['validateCanAccessFile']
    >(),
}))

vi.mock(import('../../common/flow-shared-files'), () => ({
  validateFileSharedWithFlow:
    vi.fn<
      (typeof import('../../common/flow-shared-files'))['validateFileSharedWithFlow']
    >(),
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
      constructMsGraphValuesArrayForRowWrite: vi.fn<
        typeof actual.constructMsGraphValuesArrayForRowWrite
      >(actual.constructMsGraphValuesArrayForRowWrite),
    }
  },
)

// Keep this a true unit test: the test-run rate-limit guard constructs a real
// Redis-backed rate limiter at import time, so stub the whole module out.
vi.mock(import('../../FOR_RELEASE_PERIOD_ONLY'), () => ({
  RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024:
    vi.fn<
      (typeof import('../../FOR_RELEASE_PERIOD_ONLY'))['RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024']
    >(),
}))

// 0-indexed header row => header sits at sheet row HEADER_ROW_INDEX + 1 (= 10).
const HEADER_ROW_INDEX = 9
const TABLE_COLUMNS = ['Name', 'Age']

const TENANT_KEY = 'sg-govt'
const AUTH_DATA = { tenantKey: TENANT_KEY, folderId: 'FOLDER' }
const MALFORMED_AUTH_DATA = { folderId: 'FOLDER' }

const GRAPH_WORKBOOK_URL =
  'https://graph.microsoft.com/v1.0/sites/:sharePointSiteId/drive/items/:fileId/workbook'

// `identity` overrides the access identity (pipe owner + connection + auth
// data) that runBatch asserts is uniform across a batch. Defaults make every
// job share one identity (the normal case: group affinity pins a batch to one
// connection); the mixed-batch tests vary one dimension to exercise the guard.
const makeGlobalVariable = (
  parameters: Record<string, unknown>,
  identity: {
    email?: string
    connectionId?: string
    authData?: IJSONObject | null
    flowId?: string
  } = {},
): IGlobalVariable => {
  const $ = {
    user: { email: identity.email ?? 'tester@open.gov.sg' },
    auth: {
      connectionId: identity.connectionId ?? 'conn-default',
      data: identity.authData === undefined ? AUTH_DATA : identity.authData,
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
  } as unknown as IGlobalVariable

  $.http = createHttpClient({
    $,
    baseURL: 'https://graph.microsoft.com',
    beforeRequest: [],
  })

  return $
}

const rowWriteSchema = z.object({
  index: z.number().nullable(),
  values: z.array(z.array(z.string().nullable())),
})

let headerReads: number
let rowWrites: z.infer<typeof rowWriteSchema>[]

const graphServer = setupServer(
  http.post(`${GRAPH_WORKBOOK_URL}/createSession`, () =>
    HttpResponse.json({ id: 'session-id' }),
  ),
)

const answerHeaderRead = (values: string[][]) =>
  http.get(`${GRAPH_WORKBOOK_URL}/tables/:tableId/headerRowRange`, () => {
    headerReads += 1

    return HttpResponse.json({ rowIndex: HEADER_ROW_INDEX, values })
  })

const rowParameters = (name: string, age: string) => ({
  fileId: 'file-1',
  tableId: '{table-1}',
  columnValues: [
    { columnName: 'Name', value: name },
    { columnName: 'Age', value: age },
  ],
})

// First-inserted-row table-index returned by the POST (Approach A).
const mockGraph = (firstRowIndex: number) => {
  graphServer.use(
    answerHeaderRead([TABLE_COLUMNS]),
    http.post(
      `${GRAPH_WORKBOOK_URL}/tables/:tableId/rows`,
      async ({ request }) => {
        rowWrites.push(rowWriteSchema.parse(await request.json()))

        return HttpResponse.json({ index: firstRowIndex })
      },
    ),
  )
}

const spyOnAcquire = () => vi.spyOn(WorkbookSession, 'acquire')
const spyOnLoggerError = () => vi.spyOn(logger, 'error').mockReturnValue(logger)

// The spy's calls expose only winston's last overload, so parse them.
const errorLogCall = z.tuple([z.string(), z.record(z.string(), z.unknown())])

let acquire: ReturnType<typeof spyOnAcquire>
let loggerError: ReturnType<typeof spyOnLoggerError>

const registerGraphHooks = () => {
  beforeAll(() => {
    graphServer.listen({
      onUnhandledFrame: (unhandled) =>
        errorOnUnhandledInternetRequest(unhandled),
    })
  })

  beforeEach(() => {
    vi.resetAllMocks()
    headerReads = 0
    rowWrites = []
    acquire = spyOnAcquire()
    loggerError = spyOnLoggerError()
    vi.mocked(validateCanAccessFile).mockResolvedValue(undefined)
    vi.mocked(validateFileSharedWithFlow).mockResolvedValue(undefined)
    mockGraph(0)
  })

  afterEach(async () => {
    graphServer.resetHandlers()
    vi.restoreAllMocks()
    await clearSessionIdFromRedis(getM365TenantInfo(TENANT_KEY), 'file-1')
  })

  afterAll(() => {
    graphServer.close()
  })
}

describe('createTableRow runBatch', () => {
  registerGraphHooks()

  it('issues a single multi-row POST and a single header fetch for the whole batch', async () => {
    mockGraph(3)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      { $: makeGlobalVariable(rowParameters('Carol', '50')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    // Header read once, rows written in a single POST.
    expect(headerReads).toBe(1)
    // Each job contributes one ordered row, in batch order.
    expect(rowWrites).toStrictEqual([
      {
        index: null,
        values: [
          ['Alice', '30'],
          ['Bob', '40'],
          ['Carol', '50'],
        ],
      },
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

    const [{ values }] = rowWrites
    expect(values[0][0]).toBe(`'=HYPERLINK("http://evil")`)
  })

  it('throws and sets no action items if the POST fails (all-or-none)', async () => {
    graphServer.use(
      http.post(`${GRAPH_WORKBOOK_URL}/tables/:tableId/rows`, () =>
        HttpResponse.json(
          { error: { code: 'serviceNotAvailable' } },
          { status: 503 },
        ),
      ),
    )

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    await expect(createTableRowAction.runBatch!(jobs)).rejects.toThrow(
      'Microsoft Excel is unavailable',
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
    expect(rowWrites).toStrictEqual([
      { index: null, values: [['Alice', '30']] },
    ])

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
    expect(rowWrites).toStrictEqual([
      {
        index: null,
        values: [
          ['Alice', '30'],
          ['Carol', '50'],
        ],
      },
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
    expect(acquire).not.toHaveBeenCalled()
    expect(rowWrites).toHaveLength(0)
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
    // connection), and all three rows land in the single POST. acquire makes
    // the second check, as defensive depth for the session.
    expect(validateCanAccessFile).toHaveBeenCalledTimes(2)
    expect(rowWrites).toHaveLength(1)
    expect(rowWrites[0].values).toHaveLength(3)
  })

  it('fails the whole batch when the shared file-access check is denied', async () => {
    vi.mocked(validateCanAccessFile).mockReset()

    const denial = new StepError({
      name: 'You need write access to use this file in your pipe.',
      solution: 'Ask the file owner to give you edit access, then try again.',
      kind: 'config',
    })

    vi.mocked(validateCanAccessFile).mockRejectedValue(denial)

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    // The batch shares one connection, so access is checked once and a denial
    // isolates every job - no session, no POST, no outputs.
    expect(validateCanAccessFile).toHaveBeenCalledOnce()
    expect(results.every((r) => r.status === 'failed')).toBe(true)
    results.forEach((r) => expect((r as { error: unknown }).error).toBe(denial))
    expect(acquire).not.toHaveBeenCalled()
    expect(rowWrites).toHaveLength(0)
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
      vi.mocked(validateFileSharedWithFlow).mockRejectedValue(notShared)
      const jobs = [
        { $: makeGlobalVariable(rowParameters('Alice', '30')) },
        { $: makeGlobalVariable(rowParameters('Bob', '40')) },
      ]

      const results = await createTableRowAction.runBatch!(jobs)

      results.forEach((r) => {
        expect(r).toStrictEqual({ status: 'failed', error: notShared })
      })
      expect(validateCanAccessFile).not.toHaveBeenCalled()
      expect(acquire).not.toHaveBeenCalled()
      expect(headerReads).toBe(0)
      expect(rowWrites).toHaveLength(0)
      jobs.forEach((job) => expect(job.$.setActionItem).not.toHaveBeenCalled())
    })

    it('checks each pipe once and writes only the rows of pipes that share the file', async () => {
      vi.mocked(validateFileSharedWithFlow).mockImplementation(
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
      // The last check is WorkbookSession.acquire's own, for the pipe it opens the session with.
      expect(
        vi
          .mocked(validateFileSharedWithFlow)
          .mock.calls.map(([{ flow }]) => flow.id),
      ).toStrictEqual(['unshared-flow', 'flow-id', 'flow-id'])
      expect(rowWrites).toStrictEqual([
        {
          index: null,
          values: [
            ['Bob', '40'],
            ['Dave', '60'],
          ],
        },
      ])
      // The session must come from a job whose pipe shares the file.
      expect(acquire).toHaveBeenCalledWith(jobs[1].$, 'file-1')
      expect(jobs[0].$.setActionItem).not.toHaveBeenCalled()
      expect(jobs[2].$.setActionItem).not.toHaveBeenCalled()
    })

    it('rethrows a non-StepError so the whole batch retries', async () => {
      const dbError = new Error('connection terminated')
      vi.mocked(validateFileSharedWithFlow).mockRejectedValue(dbError)
      const jobs = [{ $: makeGlobalVariable(rowParameters('Alice', '30')) }]

      await expect(createTableRowAction.runBatch!(jobs)).rejects.toBe(dbError)
      expect(rowWrites).toHaveLength(0)
    })
  })

  it.each([
    [
      'a plain Error from the access check',
      () => {
        vi.mocked(validateCanAccessFile).mockRejectedValue(new Error('boom'))

        return AUTH_DATA
      },
      'boom',
    ],
    [
      'malformed auth data',
      () => MALFORMED_AUTH_DATA,
      '✖ Invalid input: expected string, received undefined\n  → at tenantKey',
    ],
  ])(
    'wraps %s in an internal StepError for every job',
    async (_, arrange, expectedMessage) => {
      const authData = arrange()

      const jobs = [
        { $: makeGlobalVariable(rowParameters('Alice', '30'), { authData }) },
        { $: makeGlobalVariable(rowParameters('Bob', '40'), { authData }) },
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
      expect(acquire).not.toHaveBeenCalled()
    },
  )

  it('fails every job with a config StepError when the connection is missing', async () => {
    const jobs = [
      {
        $: makeGlobalVariable(rowParameters('Alice', '30'), { authData: null }),
      },
      { $: makeGlobalVariable(rowParameters('Bob', '40'), { authData: null }) },
    ]

    const results = await createTableRowAction.runBatch!(jobs)

    results.forEach((r) => {
      const { error } = r as { status: 'failed'; error: StepError }
      expect(r.status).toBe('failed')
      expect(error).toBeInstanceOf(StepError)
      expect(error.kind).toBe('config')
    })
    expect(validateCanAccessFile).not.toHaveBeenCalled()
    expect(loggerError).not.toHaveBeenCalled()
  })

  it('logs malformed auth data once with its own event', async () => {
    const authData = MALFORMED_AUTH_DATA

    await createTableRowAction.runBatch!([
      { $: makeGlobalVariable(rowParameters('Alice', '30'), { authData }) },
      { $: makeGlobalVariable(rowParameters('Bob', '40'), { authData }) },
    ])

    expect(loggerError).toHaveBeenCalledOnce()
    expect(errorLogCall.parse(loggerError.mock.calls[0])[1]).toMatchObject({
      event: 'm365-excel-malformed-auth-data',
      errorName: 'ZodError',
    })
  })

  it('logs one diagnostic for an unexpected access-check error shared by the batch', async () => {
    vi.mocked(validateCanAccessFile).mockRejectedValue(new Error('boom'))

    const jobs = [
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
      { $: makeGlobalVariable(rowParameters('Bob', '40')) },
    ]

    await createTableRowAction.runBatch!(jobs)

    expect(loggerError).toHaveBeenCalledOnce()
    const [, fields] = errorLogCall.parse(loggerError.mock.calls[0])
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
    vi.mocked(validateCanAccessFile).mockRejectedValue(
      new StepError({ name: 'Denied', solution: 'Fix it', kind: 'config' }),
    )

    await createTableRowAction.runBatch!([
      { $: makeGlobalVariable(rowParameters('Alice', '30')) },
    ])

    expect(loggerError).not.toHaveBeenCalled()
  })

  it('wraps a non-StepError row-build failure in an internal StepError', async () => {
    const buildError = new Error('unexpected')

    const { constructMsGraphValuesArrayForRowWrite: realConstructRow } =
      await vi.importActual<
        typeof import('../../common/workbook-helpers/tables')
      >('../../common/workbook-helpers/tables')

    vi.mocked(constructMsGraphValuesArrayForRowWrite)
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
    vi.mocked(validateCanAccessFile).mockReset()
    // A transient Graph error surfaces as RetriableError (via the m365 http
    // interceptor). Since one check now covers the whole batch, isolating would
    // permanently fail every job on one blip - so it must THROW and let the
    // worker retry the batch, NOT isolate.
    vi.mocked(validateCanAccessFile).mockRejectedValue(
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
    expect(acquire).not.toHaveBeenCalled()
    expect(rowWrites).toHaveLength(0)
  })

  // Group affinity should make a mixed-identity batch impossible (the identity
  // is pinned by the group key), but if it ever happens the batch must NOT be
  // authorized by one job's single access check, nor written under one job's
  // session. The single check consumes email + connection + auth data
  // (tenant/folder), so a mismatch in ANY of those must throw before the check.
  it.each([
    ['connection', { connectionId: 'conn-other' }],
    ['user email', { email: 'someone-else@open.gov.sg' }],
    ['tenant', { authData: { ...AUTH_DATA, tenantKey: 'sg-moe' } }],
    [
      'Plumber folder',
      { authData: { ...AUTH_DATA, folderId: 'OTHER-FOLDER' } },
    ],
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
      expect(validateCanAccessFile).not.toHaveBeenCalled()
      expect(acquire).not.toHaveBeenCalled()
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
    expect(acquire).not.toHaveBeenCalled()
  })

  it('fails the whole batch with a config StepError when the header row is empty', async () => {
    graphServer.use(answerHeaderRead([[]]))

    const jobs = [{ $: makeGlobalVariable(rowParameters('Alice', '30')) }]

    const error = await createTableRowAction.runBatch!(jobs).catch(
      (error_: unknown) => error_,
    )

    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({ kind: 'config' })
    expect(rowWrites).toHaveLength(0)
  })

  it('is a no-op for an empty batch', async () => {
    await expect(createTableRowAction.runBatch!([])).resolves.toStrictEqual([])
    expect(acquire).not.toHaveBeenCalled()
  })
})

describe('createTableRow run (single-row delegation)', () => {
  registerGraphHooks()

  it('delegates to runBatch and produces one row with the right sheetRowNumber', async () => {
    const $ = makeGlobalVariable(rowParameters('Solo', '99'))

    await createTableRowAction.run!($)

    expect(rowWrites).toStrictEqual([{ index: null, values: [['Solo', '99']] }])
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
    vi.mocked(validateFileSharedWithFlow).mockRejectedValue(notShared)
    const $ = makeGlobalVariable(rowParameters('Solo', '99'))

    await expect(createTableRowAction.run!($)).rejects.toBe(notShared)
    expect(rowWrites).toHaveLength(0)
    expect($.setActionItem).not.toHaveBeenCalled()
  })
})
