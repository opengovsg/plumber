/**
 * Business rule: a system-added app must refuse to use a connection whose key
 * differs from the app's key.
 */
import type { IActionJobData, IGlobalVariable } from '@plumber/types'
import { type JobPro, UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { Request, Response } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { UserFacingError } from '@/errors/user-facing-error'
import getDynamicData from '@/graphql/queries/get-dynamic-data'
import Connection from '@/models/connection'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import * as actionQueueModule from '@/queues/action'
import { processAction } from '@/services/action'
import testStep from '@/services/test-step'
import Context from '@/types/express/context'
import { makeActionWorker } from '@/workers/helpers/make-action-worker'

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  executeStatement: vi.fn(),
  getTables: vi.fn(),
  fetchAll: vi.fn(),
  endSession: vi.fn(),
  acquireWorkbook: vi.fn(),
  validateCanAccessFile: vi.fn(),
  workerProcessors: [] as Array<(job: unknown) => Promise<unknown>>,
  workerListeners: {} as Record<string, (...args: unknown[]) => unknown>,
}))

vi.mock('@/apps/databricks/auth/create-client', () => ({
  createSession: mocks.createSession,
}))

vi.mock('@/apps/m365-excel/common/workbook-session', () => ({
  default: { acquire: mocks.acquireWorkbook },
}))

vi.mock('@/apps/m365-excel/common/file-privacy', () => ({
  validateCanAccessFile: mocks.validateCanAccessFile,
}))

vi.mock('@/helpers/generate-error-email', () => ({
  isErrorEmailAlreadySent: vi.fn(async () => false),
  sendErrorEmail: vi.fn(async () => ({})),
}))

vi.mock('@/helpers/tracer', () => ({
  default: {
    scope: () => ({ active: () => ({ addTags: vi.fn() }) }),
    wrap: (_name: string, callback: unknown) => callback,
  },
}))

// Captures the real action worker's processor and event listeners without
// connecting a BullMQ worker to Redis.
vi.mock('@taskforcesh/bullmq-pro', async (importActual) => {
  const actual = await importActual<typeof import('@taskforcesh/bullmq-pro')>()

  return {
    ...actual,
    WorkerPro: Object.assign(
      function (_queueName: string, processor: (job: unknown) => unknown) {
        mocks.workerProcessors.push(processor as never)

        return {
          on: (event: string, listener: (...args: unknown[]) => unknown) => {
            mocks.workerListeners[event] = listener
          },
          close: vi.fn(),
          rateLimitGroup: vi.fn(),
        }
      },
      { RateLimitError: actual.WorkerPro.RateLimitError },
    ),
  }
})

const GUARD_NAME = "This step's connection belongs to a different app."
const GUARD_SOLUTION = 'Choose a connection for this app.'

describe('system-added connection use', () => {
  let owner: User
  let context: Context
  let flow: Flow

  const DATABRICKS_ACTION = {
    appKey: 'databricks',
    key: 'createDatabricksTableRow',
    parameters: {
      tableName: 'my_table',
      rowData: [{ columnName: 'name', columnValue: 'alice' }],
    },
  }

  const EXCEL_ACTION = {
    appKey: 'm365-excel',
    key: 'createTableRow',
    parameters: {
      fileId: 'file-1',
      tableId: '{table-1}',
      columnValues: [{ columnName: 'Name', value: 'alice' }],
    },
  }

  async function seedActionStep(
    action: { appKey: string; key: string; parameters: object },
    connectionKey: string,
    { withForEach = false } = {},
  ): Promise<Step> {
    const connection = await Connection.query().insertAndFetch({
      userId: owner.id,
      key: connectionKey,
      formattedData: { screenName: 'victim_schema' },
      verified: true,
      draft: false,
    })

    const steps: Array<Record<string, unknown>> = [
      {
        appKey: 'webhook',
        key: 'catchRawWebhook',
        type: 'trigger',
        status: 'completed',
      },
    ]

    if (withForEach) {
      steps.push({
        appKey: 'toolbox',
        key: 'forEach',
        type: 'action',
        status: 'completed',
      })
    }

    steps.push({
      ...action,
      type: 'action',
      status: 'completed',
      connectionId: connection.id,
    })
    flow = await Flow.query().insertGraphAndFetch({
      userId: owner.id,
      name: 'System-added flow',
      steps: steps.map((step, index) => ({ ...step, position: index + 1 })),
    })

    return flow.steps.find((step) => step.appKey === action.appKey)!
  }

  const seedDatabricksStep = (connectionKey: string) =>
    seedActionStep(DATABRICKS_ACTION, connectionKey)

  function expectGuardStepError(error: unknown) {
    expect(error).toBeInstanceOf(StepError)
    expect(JSON.parse((error as StepError).message)).toMatchObject({
      name: GUARD_NAME,
      solution: GUARD_SOLUTION,
      kind: 'internal',
    })
  }

  async function runAction(step: Step) {
    const execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: false,
    })

    return processAction({
      flowId: flow.id,
      stepId: step.id,
      executionId: execution.id,
    })
  }

  beforeEach(async () => {
    mocks.fetchAll.mockResolvedValue([])
    mocks.executeStatement.mockResolvedValue({ fetchAll: mocks.fetchAll })
    mocks.getTables.mockResolvedValue({ fetchAll: mocks.fetchAll })
    mocks.endSession.mockResolvedValue(undefined)
    mocks.createSession.mockResolvedValue({
      session: {
        executeStatement: mocks.executeStatement,
        getTables: mocks.getTables,
      },
      endSession: mocks.endSession,
      credentials: { catalog: 'itest_catalog' },
    })
    vi.spyOn(actionQueueModule, 'enqueueActionJob').mockResolvedValue(
      undefined as never,
    )

    owner = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    context = {
      req: null as unknown as Request,
      res: null as unknown as Response,
      currentUser: owner,
      isAdminOperation: false,
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    mocks.workerProcessors.length = 0
  })

  describe('action run', () => {
    it('fails a databricks step bound to a slack connection as internal', async () => {
      const step = await seedDatabricksStep('slack')

      const error = await runAction(step).catch((err: unknown) => err)

      expectGuardStepError(error)
      expect(mocks.createSession).not.toHaveBeenCalled()
    })

    it('runs a databricks step bound to a databricks connection', async () => {
      const step = await seedDatabricksStep('databricks')

      const result = await runAction(step)

      expect(mocks.createSession).toHaveBeenCalledTimes(1)
      expect(mocks.executeStatement).toHaveBeenCalled()
      expect(result.executionStep.status).toBe('success')
      expect(result.executionStep.errorDetails).toBeFalsy()
    })

    it('fails an m365-excel step bound to a slack connection before any Graph call', async () => {
      const step = await seedActionStep(EXCEL_ACTION, 'slack')

      const error = await runAction(step).catch((err: unknown) => err)

      expectGuardStepError(error)
      expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
      expect(mocks.acquireWorkbook).not.toHaveBeenCalled()
    })
  })

  describe('action worker inside a for-each', () => {
    it('fails the iteration and the execution', async () => {
      const step = await seedActionStep(DATABRICKS_ACTION, 'slack', {
        withForEach: true,
      })

      const forEachStep = flow.steps.find((s) => s.key === 'forEach')!

      const execution = await Execution.query().insertAndFetch({
        flowId: flow.id,
        testRun: false,
      })

      const forEachExecutionStep = await ExecutionStep.query().insertAndFetch({
        executionId: execution.id,
        stepId: forEachStep.id,
        appKey: 'toolbox',
        key: 'forEach',
        status: 'success',
        dataOut: {},
        metadata: { iterationStatus: { iteration_1: null } },
      })

      makeActionWorker({
        appKey: 'databricks',
        queueName: '{databricks-itest}',
        queueConfig: { isQueueDelayable: false, workerType: 'action' },
      })

      const job = {
        id: 'job-1',
        data: {
          flowId: flow.id,
          executionId: execution.id,
          stepId: step.id,
          metadata: { iteration: 1 },
        },
        opts: {},
        attemptsMade: 1,
        attemptsStarted: 1,
      } as unknown as JobPro<IActionJobData>

      const error = await mocks.workerProcessors.at(-1)!(job).catch(
        (err: unknown) => err,
      )

      await mocks.workerListeners.failed(job, error)

      expect(error).toBeInstanceOf(UnrecoverableError)
      expectGuardStepError((error as Error).cause)
      expect(mocks.createSession).not.toHaveBeenCalled()

      const forEachRow = await ExecutionStep.query().findById(
        forEachExecutionStep.id,
      )

      expect(forEachRow?.metadata?.iterationStatus).toEqual({
        iteration_1: 'failure',
      })
      const finalExecution = await Execution.query().findById(execution.id)
      expect(finalExecution?.status).toBe('failure')
    })
  })

  describe('test run', () => {
    it('refuses a databricks step bound to a slack connection with a readable error', async () => {
      const step = await seedDatabricksStep('slack')

      await expect(testStep({ stepId: step.id })).rejects.toThrow(
        new UserFacingError(`${GUARD_NAME} ${GUARD_SOLUTION}`),
      )
      expect(mocks.createSession).not.toHaveBeenCalled()
    })
  })

  // Old app versions let a step switch apps and keep its old connection.
  describe('legacy steps with a connection from another app', () => {
    it('runs a step of an app without auth', async () => {
      const step = await seedActionStep(
        {
          appKey: 'calculator',
          key: 'roundToDecimalPlaces',
          parameters: { value: '1.25', op: 'roundOff', toDecimalPlaces: '1' },
        },
        'slack',
      )

      const result = await runAction(step)

      expect(result.executionStep.status).toBe('success')
    })

    it('runs a user-added app step with the old connection data', async () => {
      const step = await seedActionStep(
        { appKey: 'telegram-bot', key: 'sendMessage', parameters: {} },
        'slack',
      )

      const run = vi.fn(async () => ({}))
      vi.spyOn(Step.prototype, 'getActionCommand').mockReturnValue({
        run,
      } as never)

      const result = await runAction(step)

      expect(result.executionStep.status).toBe('success')
      const [$] = run.mock.calls[0] as unknown as [IGlobalVariable]
      expect($.auth.data).toEqual({ screenName: 'victim_schema' })
    })
  })

  describe('dynamic data', () => {
    const listTableNames = (stepId: string) =>
      getDynamicData(
        {},
        { stepId, key: 'databricks-list-table-names', parameters: {} },
        context,
        undefined as never,
      )

    it('refuses a databricks step bound to a slack connection', async () => {
      const step = await seedDatabricksStep('slack')

      await expect(listTableNames(step.id)).rejects.toThrow(
        new UserFacingError(`${GUARD_NAME} ${GUARD_SOLUTION}`),
      )
      expect(mocks.createSession).not.toHaveBeenCalled()
    })

    it('lists tables for a databricks step bound to a databricks connection', async () => {
      const step = await seedDatabricksStep('databricks')

      await listTableNames(step.id)

      expect(mocks.createSession).toHaveBeenCalledTimes(1)
    })
  })
})
