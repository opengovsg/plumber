import { describe, expect, it } from 'vitest'

import { recordingKnex } from '@/test/recording-knex'
import type { KnexAnswer, RecordedQuery } from '@/test/recording-knex'

import { restoreExecution } from '../restore-execution'
import type { ArchivedPayload } from '../types'

const mockPayload: ArchivedPayload = {
  execution: {
    id: 'exec-1',
    flowId: 'flow-1',
    status: 'success',
    testRun: false,
    internalId: null,
    createdAt: '2025-01-15T00:00:00.000Z',
    updatedAt: '2025-01-15T00:00:00.000Z',
    deletedAt: null,
  },
  steps: [
    {
      id: 'step-1',
      executionId: 'exec-1',
      stepId: 'step-def-1',
      appKey: 'formsg',
      key: 'trigger',
      jobId: null,
      status: 'success',
      dataIn: { foo: 'bar' },
      dataOut: { result: 'ok' },
      errorDetails: null,
      metadata: {},
      createdAt: '2025-01-15T00:00:01.000Z',
      updatedAt: '2025-01-15T00:00:01.000Z',
      deletedAt: null,
    },
  ],
}

const INSERT_EXECUTION = 'insert into executions '
const INSERT_STEPS = 'insert into execution_steps '

const DECREMENT_COUNT =
  'update flows set archived_execution_count = archived_execution_count - '

// Postgres returns no row from `on conflict do nothing` when the row already exists.
const answerInserts =
  ({ executionExists = false, stepExists = false } = {}): KnexAnswer =>
  ({ statement }) => {
    if (statement.startsWith(INSERT_EXECUTION)) {
      return { rows: executionExists ? [] : [{ id: 'exec-1' }] }
    }

    if (statement.startsWith(INSERT_STEPS)) {
      return { rows: stepExists ? [] : [{ id: 'step-1' }] }
    }

    return {}
  }

const startingWith = (queries: RecordedQuery[], prefix: string) =>
  queries.filter(({ statement }) => statement.startsWith(prefix))

describe(restoreExecution, () => {
  it('inserts execution and steps when neither exist', async () => {
    const { db, queries } = recordingKnex(answerInserts())
    const result = await restoreExecution(mockPayload, db)
    expect(result.executionInserted).toBe(true)
    expect(result.stepsInserted).toBe(1)
    expect(startingWith(queries, INSERT_EXECUTION)).toHaveLength(1)
    expect(startingWith(queries, INSERT_STEPS)).toHaveLength(1)
  })

  it('reports executionInserted=false when execution already exists', async () => {
    const { db, queries } = recordingKnex(
      answerInserts({ executionExists: true }),
    )

    const result = await restoreExecution(mockPayload, db)
    expect(result.executionInserted).toBe(false)
    expect(startingWith(queries, INSERT_EXECUTION)).toHaveLength(1)
  })

  it('reports stepsInserted=0 when steps already exist', async () => {
    const { db, queries } = recordingKnex(answerInserts({ stepExists: true }))
    const result = await restoreExecution(mockPayload, db)
    expect(result.stepsInserted).toBe(0)
    expect(startingWith(queries, INSERT_STEPS)).toHaveLength(1)
  })

  it('runs inside a transaction', async () => {
    const { db, queries } = recordingKnex(answerInserts())
    await restoreExecution(mockPayload, db)
    const statements = queries.map(({ statement }) => statement)
    expect(
      statements.filter((statement) => statement === 'BEGIN;'),
    ).toHaveLength(1)
    expect(statements[0]).toBe('BEGIN;')
    expect(statements.at(-1)).toBe('COMMIT;')
  })

  it('sets archiveDisabled on the flow config before restoring', async () => {
    const { db, queries } = recordingKnex(answerInserts())
    await restoreExecution(mockPayload, db)
    const statements = queries.map(({ statement }) => statement)

    const rawIndex = statements.findIndex((statement) =>
      statement.startsWith('UPDATE flows SET config'),
    )

    const rawCall = queries[rawIndex]
    expect(rawCall.statement).toContain('UPDATE flows')
    expect(rawCall.bindings[0]).toBe(JSON.stringify({ archiveDisabled: true }))
    expect(rawCall.bindings[1]).toBe('flow-1')
    expect(rawIndex).toBeLessThan(
      statements.findIndex((statement) =>
        statement.startsWith(INSERT_EXECUTION),
      ),
    )
  })

  it('handles empty steps array', async () => {
    const { db, queries } = recordingKnex(answerInserts())
    const result = await restoreExecution({ ...mockPayload, steps: [] }, db)
    expect(result.stepsInserted).toBe(0)
    expect(startingWith(queries, INSERT_STEPS)).toStrictEqual([])
  })

  it('decrements archived_execution_count when the execution is newly inserted', async () => {
    const { db, queries } = recordingKnex(answerInserts())
    await restoreExecution(mockPayload, db)
    const [decrement] = startingWith(queries, DECREMENT_COUNT)
    expect(decrement.statement).toContain('where id = ')
    expect(decrement.bindings).toStrictEqual([1, 'flow-1', 0])
  })

  it('does not decrement archived_execution_count when the execution already existed', async () => {
    const { db, queries } = recordingKnex(
      answerInserts({ executionExists: true }),
    )

    await restoreExecution(mockPayload, db)
    expect(startingWith(queries, DECREMENT_COUNT)).toStrictEqual([])
  })
})
