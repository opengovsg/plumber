import { http, HttpResponse } from 'msw'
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
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import { withLock } from '@/helpers/distributed-lock'
import Connection from '@/models/connection'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import type Step from '@/models/step'
import User from '@/models/user'
import {
  actionBatchQueues,
  actionQueuesByName,
  enqueueActionJob,
  mainActionQueue,
} from '@/queues/action'
import { server } from '@/test/msw/server'
import { spyOnSpanTags } from '@/test/spy-on-span-tags'
import {
  appActionBatchWorkers,
  appActionWorkers,
  mainActionWorker,
} from '@/workers/action'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

//
// This is the only end-to-end test that drives the REAL m365-excel
// `createTableRow` action through the REAL BullMQ-Pro batch worker over real
// Redis + Postgres. MSW answers the MS Graph and Postman calls, so the single
// multi-row POST is observable and we never touch the network. Everything else -
// routing (enqueueActionJob), grouping (group affinity by
// `${fileId}::${tableId}::${connectionId}`), the file-access check, the per-file
// lock, the batch processor, per-job execution-step recording, next-step
// enqueueing, for-each bookkeeping - runs for real.
//

// The .env-example private key is a placeholder that cannot sign the OAuth client assertion.
vi.mock('@/apps/m365-excel/common/oauth/token-cache', () => ({
  getAccessToken: vi.fn<
    (typeof import('@/apps/m365-excel/common/oauth/token-cache'))['getAccessToken']
  >(async () => 'itest-access-token'),
}))

// 0-indexed header row => header sits at sheet row HEADER_ROW_INDEX + 1.
const HEADER_ROW_INDEX = 9
const FILE_ID = 'file-1'
const TABLE_ID = '{table-1}'
const TENANT_KEY = 'sg-govt'
const PLUMBER_FOLDER_ID = 'ITEST-FOLDER'
const OWNER_EMAIL = 'tester@open.gov.sg'

// Single-column tables keep the assertions about per-job row data simple.
const COLUMN_NAME = 'Name'

const tenant = getM365TenantInfo(TENANT_KEY)

const batchWorker = appActionBatchWorkers['m365-excel']
const batchQueue = actionBatchQueues['m365-excel']

let userId: string
let connectionId: string
let trackedExecutionIds: string[] = []

//
// Graph stubs
//

const GRAPH_FILE_URL =
  'https://graph.microsoft.com/v1.0/sites/:siteId/drive/items/:fileId'

const rowsPostBodySchema = z.object({
  index: z.number().nullable(),
  values: z.array(z.array(z.string())),
})

interface RowsPost {
  data: z.infer<typeof rowsPostBodySchema>
  urlPathParams: { tableId: string }
}

interface GraphRequests {
  fileInfo: number
  headerRowRange: number
  rowsPosts: RowsPost[]
}

const graphRequests: GraphRequests = {
  fileInfo: 0,
  headerRowRange: 0,
  rowsPosts: [],
}

const fileInfo = (usersWithWriteAccess: string[]) => ({
  sensitivityLabel: {
    id: [...tenant.allowedSensitivityLabelGuids][0],
  },
  parentReference: {
    driveType: 'documentLibrary',
    id: PLUMBER_FOLDER_ID,
    siteId: tenant.sharePointSiteId,
  },
  permissions: [
    { roles: ['owner'], grantedToV2: { user: { email: 'owner@open.gov.sg' } } },
    ...usersWithWriteAccess.map((email) => ({
      roles: ['write'],
      grantedToV2: { user: { email } },
    })),
  ],
})

// Graph asks the caller to retry a 503 after Retry-After seconds. One second keeps the test fast.
const transientGraphError = () =>
  HttpResponse.json(
    { error: { code: 'serviceNotAvailable', message: 'Try again later' } },
    { status: 503, headers: { 'retry-after': '1' } },
  )

const permanentGraphError = () =>
  HttpResponse.json(
    { error: { code: 'InvalidArgument', message: 'Graph POST failed' } },
    { status: 400 },
  )

const mockGraph = ({
  fileInfoResponse = () => HttpResponse.json(fileInfo([OWNER_EMAIL])),
  rowsPostResponse = () => HttpResponse.json({ index: 0 }),
}: {
  fileInfoResponse?: () => Response
  rowsPostResponse?: () => Response
}): void => {
  server.use(
    http.get(`${GRAPH_FILE_URL}/`, () => {
      graphRequests.fileInfo += 1

      return fileInfoResponse()
    }),
    http.post(`${GRAPH_FILE_URL}/workbook/createSession`, () =>
      HttpResponse.json({ id: 'itest-session' }),
    ),
    http.get(
      `${GRAPH_FILE_URL}/workbook/tables/:tableId/headerRowRange`,
      () => {
        graphRequests.headerRowRange += 1

        return HttpResponse.json({
          rowIndex: HEADER_ROW_INDEX,
          values: [[COLUMN_NAME]],
        })
      },
    ),
    http.post(
      `${GRAPH_FILE_URL}/workbook/tables/:tableId/rows`,
      async ({ request, params }) => {
        graphRequests.rowsPosts.push({
          data: rowsPostBodySchema.parse(await request.json()),
          urlPathParams: {
            tableId: decodeURIComponent(String(params.tableId)),
          },
        })

        return rowsPostResponse()
      },
    ),
  )
}

// Every read succeeds; the multi-row insert returns the table-index of the
// first inserted row (Approach A).
const mockGraphSuccess = (firstRowIndex = 0): void => {
  mockGraph({
    rowsPostResponse: () => HttpResponse.json({ index: firstRowIndex }),
  })
}

// Reads succeed, but the row insert fails - this is the single throw/retry
// point, so the whole batch must fail all-or-none.
const mockGraphPostError = (rowsPostResponse: () => Response): void => {
  mockGraph({ rowsPostResponse })
}

const postConfigs = (): RowsPost[] => graphRequests.rowsPosts

//
// Test data
//

interface CreateRowFlow {
  flow: Flow
  createTableRowStep: Step
  forEachStep: Step | undefined
  execution: Execution
}

// Builds a flow containing a single createTableRow step (+ optional preceding
// for-each and following step) and a fresh execution for it.
const buildCreateRowFlow = async (options: {
  rowValue: string
  tableId?: string
  withNextStep?: boolean
  withForEach?: boolean
  // Produces a step whose params fail createTableRow's schema (empty
  // columnValues) while keeping a valid fileId/tableId, so the job still routes
  // to the same batch group but is isolated by runBatch's per-job params parse.
  badParams?: boolean
}): Promise<CreateRowFlow> => {
  const {
    rowValue,
    tableId = TABLE_ID,
    withNextStep = false,
    withForEach = false,
    badParams = false,
  } = options

  let position = 1

  const steps: Record<string, unknown>[] = [
    {
      appKey: 'mock-app',
      key: 'mock-trigger',
      type: 'trigger',
      position: position++,
      status: 'completed',
    },
  ]

  if (withForEach) {
    steps.push({
      appKey: 'toolbox',
      key: 'forEach',
      type: 'action',
      position: position++,
      status: 'completed',
    })
  }

  steps.push({
    appKey: 'm365-excel',
    key: 'createTableRow',
    type: 'action',
    position: position++,
    status: 'completed',
    connectionId,
    parameters: {
      fileId: FILE_ID,
      tableId,
      // Empty columnValues fails parametersSchema's `.min(1)` -> runBatch's
      // per-job params parse throws -> the job is isolated, batch unaffected.
      columnValues: badParams
        ? []
        : [{ columnName: COLUMN_NAME, value: rowValue }],
    },
  })

  if (withNextStep) {
    steps.push({
      appKey: 'mock-app',
      key: 'noop',
      type: 'action',
      position: position++,
      status: 'completed',
    })
  }

  const flow = await Flow.query().insertGraphAndFetch({
    userId,
    name: 'm365-batch-itest',
    steps,
  })

  const execution = await Execution.query().insertAndFetch({
    flowId: flow.id,
    testRun: false,
  })

  trackedExecutionIds.push(execution.id)

  return {
    flow,
    createTableRowStep: flow.steps.find((s) => s.key === 'createTableRow')!,
    forEachStep: flow.steps.find((s) => s.key === 'forEach'),
    execution,
  }
}

const enqueueCreateRowJob = async (options: {
  flow: Flow
  createTableRowStep: Step
  execution: Execution
  metadata?: Record<string, unknown>
  attempts?: number
}) => {
  const { flow, createTableRowStep, execution, metadata, attempts } = options

  return await enqueueActionJob({
    appKey: 'm365-excel',
    actionKey: 'createTableRow',
    jobName: `${execution.id}-${createTableRowStep.id}${
      metadata?.iteration ? `-${metadata.iteration}` : ''
    }`,
    jobData: {
      flowId: flow.id,
      executionId: execution.id,
      stepId: createTableRowStep.id,
      ...(metadata ? { metadata } : {}),
    },
    jobOptions: {
      ...DEFAULT_JOB_OPTIONS,
      ...(attempts ? { attempts } : {}),
    },
  })
}

const createTableRowSteps = async (
  status?: 'success' | 'failure',
): Promise<ExecutionStep[]> => {
  if (trackedExecutionIds.length === 0) {
    return []
  }

  const query = ExecutionStep.query()
    .where('key', 'createTableRow')
    .whereIn('execution_id', trackedExecutionIds)

  if (status) {
    query.where('status', status)
  }

  return query
}

// The main queue groups jobs by pipe, so queued next steps wait in their group, not the wait list.
const countQueuedNextSteps = async (): Promise<number> =>
  (await mainActionQueue.getWaiting()).length +
  (await mainActionQueue.getGroupsJobsCount())

const sleep = async (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

// Workers process asynchronously, so poll for the terminal DB/mock state rather
// than racing a single worker event.
const waitFor = async (
  predicate: () => Promise<boolean> | boolean,
  {
    timeout = 20_000,
    interval = 50,
  }: { timeout?: number; interval?: number } = {},
): Promise<void> => {
  const start = Date.now()
  let lastError: unknown = null

  while (Date.now() - start < timeout) {
    try {
      if (await predicate()) {
        return
      }
    } catch (error) {
      lastError = error
    }

    await sleep(interval)
  }

  throw new Error(
    `waitFor timed out after ${timeout}ms${
      lastError ? `: ${String(lastError)}` : ''
    }`,
  )
}

let addSpanTags: ReturnType<typeof spyOnSpanTags>

describe('m365-excel batch worker (integration)', () => {
  let originalBatchState: WorkerState
  let originalMainState: WorkerState

  beforeAll(async () => {
    originalBatchState = await backupWorker(batchWorker)
    originalMainState = await backupWorker(mainActionWorker)
    await batchWorker.waitUntilReady()
    await mainActionWorker.waitUntilReady()
  })

  beforeEach(async () => {
    trackedExecutionIds = []
    graphRequests.fileInfo = 0
    graphRequests.headerRowRange = 0
    graphRequests.rowsPosts = []
    addSpanTags = spyOnSpanTags()
    // Permanent failures send the pipe owner an error email.
    server.use(
      http.post('https://api.postman.gov.sg/v1/transactional/email/send', () =>
        HttpResponse.json({}),
      ),
    )
    userId = (await User.query().findOne({ email: OWNER_EMAIL }))!.id

    const connection = await Connection.query().insertAndFetch({
      userId,
      key: 'm365-excel',
      formattedData: { tenantKey: TENANT_KEY, folderId: PLUMBER_FOLDER_ID },
      verified: true,
    })

    connectionId = connection.id

    // Pause both workers so we can enqueue every job up front (the batch worker
    // then fetches them all as one batch on resume) and so next-step jobs the
    // batch worker enqueues onto the main queue persist for assertion instead
    // of being consumed.
    await batchWorker.pause()
    await mainActionWorker.pause()
  })

  afterEach(async () => {
    await flushQueue(batchQueue, batchWorker)
    await flushQueue(mainActionQueue, mainActionWorker)
    restoreWorker(batchWorker, originalBatchState)
    restoreWorker(mainActionWorker, originalMainState)
    vi.restoreAllMocks()
  })

  // Close workers + queues so they don't linger in the shared test process and
  // steal jobs from later itest files on the same Redis queues.
  afterAll(async () => {
    await Promise.all(
      [
        mainActionWorker,
        ...Object.values(appActionWorkers),
        ...Object.values(appActionBatchWorkers),
      ].map((w) => w?.close()),
    )
    await Promise.all(Object.values(actionQueuesByName).map((q) => q.close()))
  })

  it('coalesces same-file/table jobs into one batch with a single Graph POST', async () => {
    mockGraphSuccess(0)

    const rowValues = ['Alice', 'Bob', 'Carol']

    const flows = await Promise.all(
      rowValues.map((rowValue) =>
        buildCreateRowFlow({ rowValue, withNextStep: true }),
      ),
    )

    for (const f of flows) {
      await enqueueCreateRowJob(f)
    }

    batchWorker.resume()

    // Each job enqueues its next step after recording its success step.
    await waitFor(
      async () =>
        postConfigs().length === 1 &&
        (await createTableRowSteps('success')).length === rowValues.length &&
        (await countQueuedNextSteps()) >= rowValues.length,
    )

    // One multi-row POST for the whole batch, header read once.
    const posts = postConfigs()
    expect(posts).toHaveLength(1)
    expect(graphRequests.headerRowRange).toBe(1)

    // Each job contributed its own row, in some batch order.
    const [postConfig] = posts
    expect(postConfig.data.index).toBeNull()
    expect(postConfig.data.values).toHaveLength(rowValues.length)
    expect(postConfig.data.values).toStrictEqual(
      expect.arrayContaining(rowValues.map((value) => [value])),
    )

    // Each job recorded its own success step with its own sheetRowNumber.
    // firstRowIndex 0 => HEADER_ROW_INDEX + 1 + (0 + i) + 1 = 11, 12, 13.
    const successSteps = await createTableRowSteps('success')
    expect(successSteps).toHaveLength(rowValues.length)

    const sheetRowNumbers = successSteps
      .map(
        (step) => (step.dataOut as { sheetRowNumber: number }).sheetRowNumber,
      )
      .sort((a, b) => a - b)

    expect(sheetRowNumbers).toStrictEqual([11, 12, 13])

    // Each job enqueued its own next step onto the main queue.
    await expect(countQueuedNextSteps()).resolves.toBe(rowValues.length)

    // Phase 4 span measures on the processed batch.
    expect(addSpanTags).toHaveBeenCalledWith(
      expect.objectContaining({
        'batch.size': rowValues.length,
        'batch.configured_size': 10,
        'batch.fill_ratio': rowValues.length / 10,
        'm365.api_calls_saved': rowValues.length - 1,
      }),
    )
    expect(addSpanTags).toHaveBeenCalledWith(
      expect.objectContaining({ 'batch.outcome': 'success' }),
    )
  }, 30_000)

  it('forms separate batches for different tables in the same file', async () => {
    mockGraphSuccess(0)

    const tableOne = '{table-1}'
    const tableTwo = '{table-2}'

    const jobs = [
      await buildCreateRowFlow({ rowValue: 'A1', tableId: tableOne }),
      await buildCreateRowFlow({ rowValue: 'A2', tableId: tableOne }),
      await buildCreateRowFlow({ rowValue: 'B1', tableId: tableTwo }),
    ]

    for (const f of jobs) {
      await enqueueCreateRowJob(f)
    }

    batchWorker.resume()

    // Two groups => two batches => two POSTs.
    await waitFor(async () => postConfigs().length === 2)
    await sleep(200) // guard against a stray third POST

    const posts = postConfigs()

    const tableOnePost = posts.find(
      (config) => config.urlPathParams.tableId === tableOne,
    )

    const tableTwoPost = posts.find(
      (config) => config.urlPathParams.tableId === tableTwo,
    )

    expect(posts).toHaveLength(2)
    expect(tableOnePost?.data.values).toStrictEqual(
      expect.arrayContaining([['A1'], ['A2']]),
    )
    expect(tableOnePost?.data.values).toHaveLength(2)
    expect(tableTwoPost?.data.values).toStrictEqual([['B1']])
  }, 30_000)

  it('fails the whole batch all-or-none when the Graph POST fails', async () => {
    // A 400 is non-retriable -> the batch fails once (no retry), so the
    // assertion on POST-call count is deterministic.
    mockGraphPostError(permanentGraphError)

    const flows = await Promise.all(
      ['Alice', 'Bob'].map((rowValue) =>
        buildCreateRowFlow({ rowValue, withNextStep: true }),
      ),
    )

    for (const f of flows) {
      await enqueueCreateRowJob(f)
    }

    batchWorker.resume()

    // Every job in the batch gets a failure execution step...
    await waitFor(
      async () =>
        (await createTableRowSteps('failure')).length === flows.length,
    )
    await sleep(200)

    await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
    const failureSteps = await createTableRowSteps('failure')
    expect(failureSteps).toHaveLength(flows.length)

    for (const step of failureSteps) {
      expect(step.errorDetails).not.toBeNull()
    }

    // ...no next steps are enqueued...
    await expect(countQueuedNextSteps()).resolves.toBe(0)

    // ...and the single multi-row POST is not retried (non-retriable error).
    expect(postConfigs()).toHaveLength(1)
    expect(addSpanTags).toHaveBeenCalledWith(
      expect.objectContaining({ 'batch.outcome': 'failed' }),
    )
  }, 30_000)

  it('retries the whole batch on a retriable Graph error', async () => {
    // A 503 becomes a RetriableError (step delay), which drives the normal
    // retry path.
    mockGraphPostError(transientGraphError)

    const flows = await Promise.all(
      ['Alice', 'Bob'].map((rowValue) => buildCreateRowFlow({ rowValue })),
    )

    for (const f of flows) {
      await enqueueCreateRowJob({ ...f, attempts: 2 })
    }

    batchWorker.resume()

    // attempts: 2 => the batch is retried, so runBatch (and its POST) runs more
    // than once. Note: on retry bullmq-pro does not necessarily re-coalesce the
    // batch (each job can come back as its own batch), so the POST count can
    // exceed the attempt count - we only assert that a retry happened. Exact
    // batch-retry semantics are pinned down in the per-file-lock phase.
    await waitFor(async () => postConfigs().length >= 2, { timeout: 25_000 })
    await sleep(200)

    expect(postConfigs().length).toBeGreaterThanOrEqual(2)
    // Still all-or-none: no successes, no next steps.
    await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
    await expect(countQueuedNextSteps()).resolves.toBe(0)
  }, 30_000)

  it('retries the whole batch when the shared access check fails transiently', async () => {
    // A transient access-check error (Graph 429/5xx -> RetriableError) must NOT
    // permanently isolate the batch; it throws so the batch retries, like a
    // transient write failure.
    mockGraph({ fileInfoResponse: transientGraphError })

    const flows = await Promise.all(
      ['Alice', 'Bob'].map((rowValue) => buildCreateRowFlow({ rowValue })),
    )

    for (const f of flows) {
      await enqueueCreateRowJob({ ...f, attempts: 2 })
    }

    batchWorker.resume()

    // The access check is re-run because the batch is retried (attempts: 2). No
    // POST ever happens (access never passes), and the jobs are NOT isolated as
    // permanent failures on the first transient error.
    await waitFor(async () => graphRequests.fileInfo >= 2, {
      timeout: 25_000,
    })
    await sleep(200)

    expect(graphRequests.fileInfo).toBeGreaterThanOrEqual(2)
    expect(postConfigs()).toHaveLength(0)
    await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
    await expect(countQueuedNextSteps()).resolves.toBe(0)
  }, 30_000)

  describe('for-each of createTableRow as the last step', () => {
    const ITERATIONS = 3

    // Seeds the for-each step's execution step with an all-null iterationStatus
    // map, mirroring what the real toolbox for-each step writes before fanning
    // out its iterations.
    const seedForEachStep = async (
      execution: Execution,
      forEachStep: Step,
    ): Promise<void> => {
      const iterationStatus: Record<string, null> = {}

      for (let i = 1; i <= ITERATIONS; i++) {
        iterationStatus[`iteration_${i}`] = null
      }

      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: forEachStep.id,
        appKey: 'toolbox',
        key: 'forEach',
        status: 'success',
        dataIn: {},
        dataOut: { iterations: ITERATIONS },
        metadata: { iterations: ITERATIONS, iterationStatus },
      })
    }

    const enqueueIterations = async (
      flow: CreateRowFlow,
      attempts?: number,
    ): Promise<void> => {
      for (let i = 1; i <= ITERATIONS; i++) {
        await enqueueCreateRowJob({
          flow: flow.flow,
          createTableRowStep: flow.createTableRowStep,
          execution: flow.execution,
          metadata: {
            iteration: i,
            iterations: ITERATIONS,
            isLastIteration: i === ITERATIONS,
          },
          attempts,
        })
      }
    }

    const getForEachIterationStatus = async (
      executionId: string,
    ): Promise<Record<string, string | null>> => {
      const forEachStep = await ExecutionStep.query()
        .where('execution_id', executionId)
        .where('app_key', 'toolbox')
        .where('key', 'forEach')
        .first()

      if (!forEachStep) {
        throw new Error(`forEach step not found for execution ${executionId}`)
      }

      return (
        forEachStep.metadata as {
          iterationStatus: Record<string, string | null>
        }
      ).iterationStatus
    }

    const allIterationsAre = async (
      executionId: string,
      status: 'success' | 'failure',
    ): Promise<boolean> => {
      const iterationStatus = await getForEachIterationStatus(executionId)

      return Object.values(iterationStatus).every((s) => s === status)
    }

    it('resolves the execution to success exactly once when all iterations succeed', async () => {
      mockGraphSuccess(0)
      const setStatusSpy = vi.spyOn(Execution, 'setStatus')

      const flow = await buildCreateRowFlow({
        rowValue: 'iter',
        withForEach: true,
      })

      await seedForEachStep(flow.execution, flow.forEachStep!)
      await enqueueIterations(flow)

      batchWorker.resume()

      await waitFor(async () => {
        const execution = await Execution.query().findById(flow.execution.id)

        return execution!.status === 'success'
      })
      await waitFor(
        async () =>
          (await createTableRowSteps('success')).length === ITERATIONS,
      )

      // One batch -> one POST with all iteration rows.
      const posts = postConfigs()
      expect(posts).toHaveLength(1)
      expect(posts[0].data.values).toHaveLength(ITERATIONS)

      // Every iteration slot was filled with 'success'.
      const iterationStatus = await getForEachIterationStatus(flow.execution.id)
      expect(Object.values(iterationStatus)).toStrictEqual(
        Array(ITERATIONS).fill('success'),
      )

      // Each iteration recorded its own success step.
      await expect(createTableRowSteps('success')).resolves.toHaveLength(
        ITERATIONS,
      )

      // The execution was marked success exactly once (no premature/duplicate
      // completion).
      const successCalls = setStatusSpy.mock.calls.filter(
        ([id, status]) => id === flow.execution.id && status === 'success',
      )

      expect(successCalls).toHaveLength(1)
    }, 30_000)

    it('patches every iteration to failure and resolves the execution to failure when the batch fails', async () => {
      // Non-retriable -> the batch fails immediately and the worker's failed
      // handler marks the (single, shared) execution failed.
      mockGraphPostError(permanentGraphError)

      const flow = await buildCreateRowFlow({
        rowValue: 'iter',
        withForEach: true,
      })

      await seedForEachStep(flow.execution, flow.forEachStep!)
      await enqueueIterations(flow)

      batchWorker.resume()

      // The execution resolves to failure - it must not hang at null.
      await waitFor(async () => {
        const execution = await Execution.query().findById(flow.execution.id)

        return execution!.status === 'failure'
      })
      // The execution can fail before every iteration is recorded and patched.
      await waitFor(
        async () =>
          (await createTableRowSteps('failure')).length === ITERATIONS &&
          (await allIterationsAre(flow.execution.id, 'failure')),
      )

      // Every iteration slot was patched to 'failure' (else the for-each hangs).
      const iterationStatus = await getForEachIterationStatus(flow.execution.id)
      expect(Object.values(iterationStatus)).toStrictEqual(
        Array(ITERATIONS).fill('failure'),
      )

      // Each iteration recorded a failure step; no successes, no next steps.
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(
        ITERATIONS,
      )
      await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
      await expect(countQueuedNextSteps()).resolves.toBe(0)
    }, 30_000)

    it('fails every iteration and writes nothing when the shared file-access check is denied', async () => {
      // File access is authorized ONCE for the whole batch (every iteration
      // shares the pipe owner + connection + file), so a denial fails EVERY
      // iteration rather than isolating one. The denial is permanent, so the
      // iterations ride the resolve path (setAsFailed, no retry), NOT the
      // all-or-none throw - and runBatch returns before any POST.
      mockGraph({
        fileInfoResponse: () =>
          HttpResponse.json(fileInfo(['someone-else@open.gov.sg'])),
      })

      const flow = await buildCreateRowFlow({
        rowValue: 'iter',
        withForEach: true,
      })

      await seedForEachStep(flow.execution, flow.forEachStep!)
      await enqueueIterations(flow)

      batchWorker.resume()

      // The execution resolves to failure - it must not hang at null.
      await waitFor(async () => {
        const execution = await Execution.query().findById(flow.execution.id)

        return execution!.status === 'failure'
      })
      // The execution fails on the first iteration, before the rest are isolated.
      await waitFor(
        async () =>
          (await createTableRowSteps('failure')).length === ITERATIONS &&
          (await allIterationsAre(flow.execution.id, 'failure')) &&
          (await batchQueue.getFailed()).length === ITERATIONS,
      )

      // No POST: runBatch returns before acquiring the session when the shared
      // access check is denied.
      expect(postConfigs()).toHaveLength(0)

      // Every iteration recorded a failure step and had its slot patched to
      // 'failure' (no slot left null, so the for-each does not hang); no
      // successes, no next steps.
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(
        ITERATIONS,
      )
      await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
      const iterationStatus = await getForEachIterationStatus(flow.execution.id)
      expect(Object.values(iterationStatus)).toStrictEqual(
        Array(ITERATIONS).fill('failure'),
      )
      await expect(countQueuedNextSteps()).resolves.toBe(0)

      // Resolve-path isolation: each iteration is setAsFailed (UnrecoverableError
      // -> no retry), so all land on the batch queue's failed set.
      await expect(batchQueue.getFailed()).resolves.toHaveLength(ITERATIONS)
    }, 30_000)
  })

  describe('per-file lock', () => {
    // The key getLockKey derives for FILE_ID.
    const LOCK_KEY = `${tenant.id}:${FILE_ID}`

    // Holds the REAL distributed lock for `key` (via withLock) until released -
    // standing in for a concurrent operation on the same file (a non-batch m365
    // action on the per-app queue, or a second partial batch). `acquired`
    // resolves once the lock is held; `release()` frees it and waits for the
    // holder to settle.
    const holdLock = (
      key: string,
    ): {
      acquired: Promise<void>
      release: () => Promise<void>
    } => {
      let signalAcquired!: () => void

      const acquired = new Promise<void>((resolve) => {
        signalAcquired = resolve
      })

      let signalRelease!: () => void

      const releaseRequested = new Promise<void>((resolve) => {
        signalRelease = resolve
      })

      const holder = withLock(
        key,
        async () => {
          signalAcquired()
          await releaseRequested
        },
        {
          onContention: () => {
            throw new Error('holdLock: unexpected contention while acquiring')
          },
        },
      )

      return {
        acquired,
        release: async () => {
          signalRelease()
          await holder
        },
      }
    }

    // attemptsMade for each member job, read straight from Redis. Re-queueing a
    // contended batch via moveToDelayed must NOT touch this - unlike the old
    // RetriableError path, which incremented it (and ran exponential backoff) on
    // every contention cycle and would eventually fail the jobs.
    const attemptsMadeFor = async (
      ids: (string | undefined)[],
    ): Promise<number[]> => {
      const jobs = await Promise.all(
        ids.map((id) => (id ? batchQueue.getJob(id) : undefined)),
      )

      return jobs.map((job) => job?.attemptsMade ?? -1)
    }

    it('serializes against a held lock: no write while held, then processes on release', async () => {
      mockGraphSuccess(0)

      // Pre-hold the lock so the batch worker loses the race.
      const held = holdLock(LOCK_KEY)
      await held.acquired

      try {
        const flows = await Promise.all(
          ['Alice', 'Bob'].map((rowValue) => buildCreateRowFlow({ rowValue })),
        )

        const jobIds: (string | undefined)[] = []

        for (const f of flows) {
          jobIds.push((await enqueueCreateRowJob(f)).id)
        }

        batchWorker.resume()

        // While the lock is held the batch cannot write: every acquire attempt
        // loses, so each member is re-queued onto `delayed` (moveToDelayed)
        // before reaching the Graph POST. No POST, no execution step (no spurious
        // failure), no next step - and crucially nothing failed and NO attempt
        // consumed.
        await sleep(1000)
        expect(postConfigs()).toHaveLength(0)
        await expect(createTableRowSteps()).resolves.toHaveLength(0)
        await expect(countQueuedNextSteps()).resolves.toBe(0)
        await expect(batchQueue.getFailed()).resolves.toHaveLength(0)
        await expect(attemptsMadeFor(jobIds)).resolves.toStrictEqual([0, 0])
      } finally {
        // Release -> a subsequent retry acquires the lock and processes.
        await held.release()
      }

      // After release every job completes successfully, with no failure step
      // ever recorded (the contention re-queues never recorded one).
      await waitFor(
        async () => (await createTableRowSteps('success')).length === 2,
      )
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(0)
      expect(postConfigs().length).toBeGreaterThanOrEqual(1)
    }, 30_000)

    it('sustained contention re-queues without consuming attempts or failing', async () => {
      mockGraphSuccess(0)

      const held = holdLock(LOCK_KEY)
      await held.acquired

      try {
        const flows = await Promise.all(
          ['Alice', 'Bob'].map((rowValue) => buildCreateRowFlow({ rowValue })),
        )

        const jobIds: (string | undefined)[] = []

        for (const f of flows) {
          jobIds.push((await enqueueCreateRowJob(f)).id)
        }

        batchWorker.resume()

        // Hold across many re-queue cycles (the delay is 250-1000ms). Throughout,
        // every member stays at attemptsMade 0 and nothing fails - the old
        // RetriableError path would have climbed attemptsMade toward
        // MAXIMUM_JOB_ATTEMPTS (10) and eventually failed the jobs here.
        for (let i = 0; i < 6; i++) {
          await sleep(500)
          await expect(attemptsMadeFor(jobIds)).resolves.toStrictEqual([0, 0])
          await expect(batchQueue.getFailed()).resolves.toHaveLength(0)
        }

        await expect(createTableRowSteps()).resolves.toHaveLength(0)
      } finally {
        await held.release()
      }

      // Once the lock frees the members are processed - proving the group was
      // never wedged by the delay cycles (moveToDelayed keeps group concurrency
      // correct) - and complete successfully with no failure step.
      await waitFor(
        async () => (await createTableRowSteps('success')).length === 2,
      )
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(0)
    }, 30_000)
  })

  describe('partial-batch failure isolation', () => {
    it('isolates a bad-params job and still commits the healthy jobs in one POST', async () => {
      mockGraphSuccess(0)

      // Two healthy jobs + one whose params fail validation. All share the same
      // file+table group, so they coalesce into one batch.
      const good = await Promise.all(
        ['Alice', 'Bob'].map((rowValue) =>
          buildCreateRowFlow({ rowValue, withNextStep: true }),
        ),
      )

      const bad = await buildCreateRowFlow({ rowValue: 'bad', badParams: true })

      for (const f of [...good, bad]) {
        await enqueueCreateRowJob(f)
      }

      batchWorker.resume()

      // The healthy jobs commit (success) and the bad one fails - exactly one
      // POST carrying only the healthy rows.
      await waitFor(
        async () =>
          (await createTableRowSteps('success')).length === good.length &&
          (await createTableRowSteps('failure')).length === 1 &&
          (await countQueuedNextSteps()) >= good.length,
      )
      await sleep(200)

      const posts = postConfigs()
      expect(posts).toHaveLength(1)
      expect(posts[0].data.values).toHaveLength(good.length)
      expect(posts[0].data.values).toStrictEqual(
        expect.arrayContaining([['Alice'], ['Bob']]),
      )

      // Each healthy job recorded success + enqueued its next step; the bad job
      // recorded a single failure step and enqueued nothing.
      await expect(createTableRowSteps('success')).resolves.toHaveLength(
        good.length,
      )
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(1)
      await expect(countQueuedNextSteps()).resolves.toBe(good.length)

      expect(addSpanTags).toHaveBeenCalledWith(
        expect.objectContaining({
          'batch.outcome': 'partial',
          'batch.succeeded_count': good.length,
          'batch.failed_count': 1,
        }),
      )

      // The isolated job is a NORMAL failed job (setAsFailed with
      // UnrecoverableError -> no retry), so it lands on the batch queue's failed
      // set and is bulk-retriable via the existing failed-job retry surface.
      await expect(batchQueue.getFailed()).resolves.toHaveLength(1)
    }, 30_000)

    it('fails every job and writes nothing when the shared file-access check is denied', async () => {
      // File access is authorized ONCE for the whole batch (every job shares the
      // pipe owner + connection + file), so a denial fails EVERY job and writes
      // nothing - it is NOT isolated to one job. The denial is permanent, so the
      // jobs are setAsFailed (no retry), not thrown for an all-or-none retry.
      mockGraph({
        fileInfoResponse: () =>
          HttpResponse.json(fileInfo(['someone-else@open.gov.sg'])),
      })

      const flows = await Promise.all(
        ['Alice', 'Bob', 'Carol'].map((rowValue) =>
          buildCreateRowFlow({ rowValue, withNextStep: true }),
        ),
      )

      for (const f of flows) {
        await enqueueCreateRowJob(f)
      }

      batchWorker.resume()

      await waitFor(
        async () =>
          (await createTableRowSteps('failure')).length === flows.length,
      )
      await sleep(200)

      // No POST at all: runBatch returns before the session acquire when the
      // shared access check is denied.
      expect(postConfigs()).toHaveLength(0)
      await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
      await expect(createTableRowSteps('failure')).resolves.toHaveLength(
        flows.length,
      )
      await expect(countQueuedNextSteps()).resolves.toBe(0)
      // Every job isolated-failed (no retry), so all show on the failed set.
      await expect(batchQueue.getFailed()).resolves.toHaveLength(flows.length)
      expect(addSpanTags).toHaveBeenCalledWith(
        expect.objectContaining({
          'batch.outcome': 'failed',
          'batch.succeeded_count': 0,
          'batch.failed_count': flows.length,
        }),
      )
    }, 30_000)

    it('writes nothing and fails every job when the whole batch is bad', async () => {
      mockGraphSuccess(0)

      const flows = await Promise.all(
        ['a', 'b'].map((rowValue) =>
          buildCreateRowFlow({ rowValue, badParams: true }),
        ),
      )

      for (const f of flows) {
        await enqueueCreateRowJob(f)
      }

      batchWorker.resume()

      await waitFor(
        async () =>
          (await createTableRowSteps('failure')).length === flows.length,
      )
      await sleep(200)

      // No Graph POST at all (no healthy jobs to write).
      expect(postConfigs()).toHaveLength(0)
      await expect(createTableRowSteps('success')).resolves.toHaveLength(0)
      await expect(countQueuedNextSteps()).resolves.toBe(0)
      // Every job isolated-failed (no retry), so all show on the failed set.
      await expect(batchQueue.getFailed()).resolves.toHaveLength(flows.length)
      expect(addSpanTags).toHaveBeenCalledWith(
        expect.objectContaining({
          'batch.outcome': 'failed',
          'batch.succeeded_count': 0,
          'batch.failed_count': flows.length,
        }),
      )
    }, 30_000)
  })
})
