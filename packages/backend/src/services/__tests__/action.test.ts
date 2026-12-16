import type { IFlowConfig, IRawAction } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// Avoid cyclic imports when loading the m365-excel app
import apps from '@/apps'
import StepError from '@/errors/step'
import globalVariable from '@/helpers/global-variable'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'
import { spyOnLogger } from '@/test/spy-on-logger'

import {
  processAction,
  setActionOutputError,
  UNPUBLISHED_PIPE_RUN_EVENT,
} from '../action'

const mocks = vi.hoisted(() => ({
  getStepContext:
    vi.fn<
      (typeof import('@/helpers/compute-for-each-parameters'))['getStepContext']
    >(),
}))

// Wraps the real step context, so a test can place the step in a for-each.
vi.mock('@/helpers/compute-for-each-parameters', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/helpers/compute-for-each-parameters')
    >()

  return {
    ...actual,
    getStepContext: mocks.getStepContext.mockImplementation(
      actual.getStepContext,
    ),
  }
})

// IMPORTANT: ioredis-mock cannot run redlock's Lua scripts, so this stands in for a lock that another worker holds.
vi.mock('@/helpers/distributed-lock', () => {
  const withLock: (typeof import('@/helpers/distributed-lock'))['withLock'] =
    async (lockKey, _run, { onContention }) => await onContention(lockKey)

  return { withLock }
})

const FLOW_ID = 'flow-id'
const STEP_ID = 'step-id'
const EXECUTION_ID = 'execution-id'

const OPTIONS = {
  flowId: FLOW_ID,
  stepId: STEP_ID,
  executionId: EXECUTION_ID,
}

const m365Excel = apps['m365-excel']

const STEP_ROW = {
  id: STEP_ID,
  flow_id: FLOW_ID,
  type: 'action',
  app_key: m365Excel.key,
  key: 'getCellValues',
  position: 2,
  parameters: {},
  config: {},
}

const INSERT_COLUMNS = /\((?<columns>[^)]*)\) values/u

// Echoes an insert's row back, as Postgres does for `returning *`.
const insertedRow = (sql: string, bindings: readonly unknown[]) => {
  const columns = INSERT_COLUMNS.exec(sql)?.groups?.columns.split(', ') ?? []

  return Object.fromEntries(
    columns.map((column, i) => [column.replaceAll('"', ''), bindings[i]]),
  )
}

const findStepAction = (): IRawAction => {
  const action = m365Excel.actions?.find(({ key }) => key === STEP_ROW.key)

  if (!action) {
    throw new Error(`m365-excel has no ${STEP_ROW.key} action`)
  }

  return action
}

describe(processAction, () => {
  let modelQueries: QueryRecording
  let flowConfig: IFlowConfig | null
  let flowActive: boolean
  // insertAndFetch re-reads the execution step it inserted.
  let insertedExecutionSteps: QueryResultRow[]

  beforeEach(() => {
    flowConfig = null
    flowActive = true
    insertedExecutionSteps = []
    vi.spyOn(findStepAction(), 'run').mockResolvedValue(undefined)

    modelQueries = recordModelQueries(({ sql, statement, bindings }) => {
      if (statement.startsWith('select flows.* from flows')) {
        const flowRow: QueryResultRow = {
          id: FLOW_ID,
          active: flowActive,
          config: flowConfig,
          user_id: 'user-id',
        }

        return { rows: bindings.includes(FLOW_ID) ? [flowRow] : [] }
      }

      if (statement.startsWith('select users.* from users')) {
        return {
          rows: bindings.includes('user-id')
            ? [{ id: 'user-id', email: 'test@example.com' }]
            : [],
        }
      }

      if (statement.startsWith('select executions.* from executions')) {
        return {
          rows: bindings.includes(EXECUTION_ID)
            ? [{ id: EXECUTION_ID, flow_id: FLOW_ID, test_run: false }]
            : [],
        }
      }

      if (statement.startsWith('insert into execution_steps')) {
        const row = insertedRow(sql, bindings)
        insertedExecutionSteps.push(row)

        return { rows: [row] }
      }

      // Also answers the prior execution steps lookup: none succeeded yet.
      if (
        statement.startsWith('select execution_steps.* from execution_steps')
      ) {
        return {
          rows: insertedExecutionSteps.filter(({ id }) =>
            bindings.includes(id),
          ),
        }
      }

      if (!statement.startsWith('select steps.* from steps')) {
        return
      }

      if (statement.includes(' steps.id = ')) {
        return { rows: bindings.includes(STEP_ID) ? [STEP_ROW] : [] }
      }

      // The step is the pipe's last step, so no step follows it.
      if (bindings.includes(STEP_ROW.position + 1)) {
        return { rows: [] }
      }

      return { rows: bindings.includes(FLOW_ID) ? [STEP_ROW] : [] }
    })
  })

  afterEach(() => {
    modelQueries.restore()
    vi.restoreAllMocks()
  })

  describe('Force clogging', () => {
    it('throws an UnrecoverableError when flow.config.isForceClogged is true', async () => {
      flowConfig = { isForceClogged: true }

      await expect(processAction(OPTIONS)).rejects.toThrow(
        'Pipe flow-id has been force clogged',
      )
    })

    it('does not throw UnrecoverableError when flow.config.isForceClogged is false', async () => {
      flowConfig = { isForceClogged: false }

      const result = await processAction(OPTIONS)
      expect(result.executionError).toBeNull()
    })

    it('does not throw error when flow has no config', async () => {
      flowConfig = null

      const result = await processAction(OPTIONS)
      expect(result.executionError).toBeNull()
    })
  })

  describe('Action run', () => {
    it('runs the action as a method of its action command', async () => {
      const action = findStepAction()

      const run = vi
        .spyOn(action, 'run')
        .mockImplementation(function runOnAction(this: IRawAction) {
          return this === action
            ? Promise.resolve()
            : Promise.reject(
                new Error('run was called without its action command'),
              )
        })

      const result = await processAction(OPTIONS)

      expect(run).toHaveBeenCalledOnce()
      expect(result.executionError).toBeNull()
    })
  })

  describe('Test run file lock contention', () => {
    it('records an internal StepError', async () => {
      const { queue } = m365Excel

      if (!queue) {
        throw new Error('m365-excel has no queue config')
      }

      vi.spyOn(queue, 'getLockKey').mockResolvedValue('lock-key')

      const result = await processAction({ ...OPTIONS, testRun: true })

      expect(result.executionError).toBeInstanceOf(StepError)
      expect(result.executionError).toMatchObject({ kind: 'internal' })
    })
  })

  describe('Blocked run', () => {
    it('records the blocked failure without waiting on a contended file lock', async () => {
      mocks.getStepContext.mockReturnValueOnce({
        forEachStepPosition: -1,
        stepPositions: {},
        isForEachStep: true,
        isLastStep: false,
      })

      const { queue } = m365Excel

      if (!queue) {
        throw new Error('m365-excel has no queue config')
      }

      vi.spyOn(queue, 'getLockKey').mockResolvedValue('lock-key')

      const result = await processAction(OPTIONS)

      expect(result.executionError).toBeInstanceOf(StepError)
      expect(result.executionError).toMatchObject({ kind: 'config' })
    })
  })

  describe('Unpublished pipe', () => {
    it('runs the action and logs a warning', async () => {
      flowActive = false
      const logger = spyOnLogger()
      const run = vi.spyOn(findStepAction(), 'run').mockResolvedValue(undefined)

      const result = await processAction(OPTIONS)

      expect(run).toHaveBeenCalledOnce()
      expect(result.executionError).toBeNull()
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: UNPUBLISHED_PIPE_RUN_EVENT,
          flowId: FLOW_ID,
          stepId: STEP_ID,
        }),
      )
    })

    it('does not log a test run', async () => {
      flowActive = false
      const logger = spyOnLogger()

      await processAction({ ...OPTIONS, testRun: true })

      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: UNPUBLISHED_PIPE_RUN_EVENT }),
      )
    })
  })
})

describe(setActionOutputError, () => {
  it.each<[string, Error]>([
    [
      'an array',
      z.object({ a: z.string() }).safeParse(undefined).error as z.ZodError,
    ],
    ['a number', new Error('404')],
    ['a string', new Error('"x"')],
    ['null', new Error('null')],
  ])('stores the raw message when it parses to %s', async (_, error: Error) => {
    const $ = await globalVariable({ app: m365Excel })

    setActionOutputError($, error)

    expect($.actionOutput.error).toStrictEqual({ error: error.message })
  })

  it('stores the parsed object when the message is a JSON object', async () => {
    const $ = await globalVariable({ app: m365Excel })

    const error = new StepError({
      name: 'Bad input',
      solution: 'Fix it',
      kind: 'config',
    })

    setActionOutputError($, error)

    expect($.actionOutput.error).toStrictEqual(JSON.parse(error.message))
  })

  it.each([
    ['an object', { a: 1 }],
    ['an array', [1]],
  ])('drops a parsed message field that is %s', async (_, message) => {
    const $ = await globalVariable({ app: m365Excel })

    setActionOutputError(
      $,
      new Error(JSON.stringify({ message, kind: 'internal' })),
    )

    expect($.actionOutput.error).toStrictEqual({ kind: 'internal' })
  })

  it('keeps a parsed message field that is a string', async () => {
    const $ = await globalVariable({ app: m365Excel })

    setActionOutputError(
      $,
      new Error(JSON.stringify({ message: 'oops', kind: 'internal' })),
    )

    expect($.actionOutput.error).toStrictEqual({
      message: 'oops',
      kind: 'internal',
    })
  })
})
