import type { IFlowConfig } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { processTrigger } from '../trigger'

const mocks = vi.hoisted(() => ({
  shouldTriggerProceed:
    vi.fn<
      (typeof import('@/services/helpers/should-trigger-proceed'))['shouldTriggerProceed']
    >(),
  incrementMetric:
    vi.fn<(typeof import('@/helpers/metrics'))['incrementMetric']>(),
}))

vi.mock(import('@/helpers/metrics'), () => ({
  incrementMetric: mocks.incrementMetric,
}))

vi.mock(import('@/services/helpers/should-trigger-proceed'), () => ({
  shouldTriggerProceed: mocks.shouldTriggerProceed,
}))

const FLOW_ID = 'fad50966-f810-43d0-a2c2-20759c611a82'
const STEP_ID = '0b1f7a3e-6c2d-4e8f-9a1b-3c5d7e9f1a2b'

const STEP_ROW = {
  id: STEP_ID,
  flow_id: FLOW_ID,
  type: 'trigger',
  app_key: 'webhook',
  key: 'new-submission',
  position: 1,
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

describe(processTrigger, () => {
  let modelQueries: QueryRecording
  let flowConfig: IFlowConfig | null
  // insertAndFetch re-reads the execution step it inserted.
  let insertedExecutionSteps: QueryResultRow[]

  beforeEach(() => {
    flowConfig = null
    mocks.incrementMetric.mockClear()
    insertedExecutionSteps = []
    mocks.shouldTriggerProceed.mockResolvedValue({
      flowId: FLOW_ID,
      stepId: STEP_ID,
      executionId: null,
      executionStep: null,
      shouldExecute: true,
    })

    modelQueries = recordModelQueries(({ sql, statement, bindings }) => {
      if (['BEGIN;', 'COMMIT;', 'ROLLBACK'].includes(statement)) {
        return { rows: [] }
      }

      if (statement.startsWith('select steps.* from steps')) {
        return { rows: bindings.includes(STEP_ID) ? [STEP_ROW] : [] }
      }

      if (statement.startsWith('select flows.* from flows')) {
        const flowRow: QueryResultRow = { id: FLOW_ID, config: flowConfig }

        return { rows: bindings.includes(FLOW_ID) ? [flowRow] : [] }
      }

      if (statement.startsWith('insert into executions')) {
        return { rows: [insertedRow(sql, bindings)] }
      }

      if (statement.startsWith('insert into execution_steps')) {
        const row = insertedRow(sql, bindings)
        insertedExecutionSteps.push(row)

        return { rows: [row] }
      }

      if (
        statement.startsWith('select execution_steps.* from execution_steps')
      ) {
        return {
          rows: insertedExecutionSteps.filter(({ id }) =>
            bindings.includes(id),
          ),
        }
      }
    })
  })

  afterEach(() => {
    modelQueries.restore()
  })

  describe('execution end count', () => {
    const getCountedOutcomes = (): unknown[] =>
      mocks.incrementMetric.mock.calls
        .filter(([name]) => name === 'plumber.executions.ended')
        .map(([, tags]) => tags?.outcome)

    it.each([
      {
        label: 'the saved kind',
        error: { kind: 'config' },
        outcome: 'failure-config',
      },
      {
        label: 'internal without a kind',
        error: { error: 'boom' },
        outcome: 'failure-internal',
      },
    ])('counts a trigger error with $label', async ({ error, outcome }) => {
      await processTrigger({ flowId: FLOW_ID, stepId: STEP_ID, error })

      expect(getCountedOutcomes()).toStrictEqual([outcome])
    })

    it('does not count a trigger error in a test run', async () => {
      await processTrigger({
        flowId: FLOW_ID,
        stepId: STEP_ID,
        error: { kind: 'config' },
        testRun: true,
      })

      expect(getCountedOutcomes()).toStrictEqual([])
    })

    it('does not count a trigger without an error', async () => {
      await processTrigger({ flowId: FLOW_ID, stepId: STEP_ID })

      expect(getCountedOutcomes()).toStrictEqual([])
    })
  })

  describe('Force clogging', () => {
    it('throws UnrecoverableError when flow.config.isForceClogged is true', async () => {
      flowConfig = { isForceClogged: true }

      await expect(
        processTrigger({ flowId: FLOW_ID, stepId: STEP_ID }),
      ).rejects.toThrow(UnrecoverableError)
    })

    it('does not throw when flow.config.isForceClogged is false', async () => {
      flowConfig = { isForceClogged: false }

      await expect(
        processTrigger({ flowId: FLOW_ID, stepId: STEP_ID }),
      ).resolves.toMatchObject({ shouldExecute: true })
    })

    it('does not throw when flow has no config', async () => {
      flowConfig = null

      await expect(
        processTrigger({ flowId: FLOW_ID, stepId: STEP_ID }),
      ).resolves.toMatchObject({ shouldExecute: true })
    })
  })
})
