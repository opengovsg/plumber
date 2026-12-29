// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import type { QueryResultRow } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import tilesApp from '..'

let stepQueries: QueryRecording | undefined

// Answers the job's Step.query().findById() with the stored step row (snake_case, as Postgres returns it).
const answerStep = (row: QueryResultRow) => {
  stepQueries = recordModelQueries(({ statement, bindings }) =>
    statement.startsWith('select steps.* from steps') &&
    bindings.includes('test-step-id')
      ? { rows: [{ id: 'test-step-id', ...row }] }
      : undefined,
  )
}

describe('Queue config', () => {
  afterEach(() => {
    stepQueries?.restore()
    stepQueries = undefined
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('sets group ID to the file ID', async () => {
    answerStep({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'findSingleRow',
      app_key: 'tiles',
    })

    const groupConfig = await tilesApp.queue!.getGroupConfigForJob!({
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-step-id',
    })

    expect(groupConfig).toStrictEqual({
      id: 'mock-table-id-findSingleRow',
    })
  })

  it('sets group ID to undefined', async () => {
    answerStep({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'createRow',
      app_key: 'tiles',
    })

    const groupConfig = await tilesApp.queue!.getGroupConfigForJob!({
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-step-id',
    })

    expect(groupConfig).toStrictEqual(undefined)
  })

  it('sets group concurrency to 1', () => {
    expect(tilesApp.queue!.groupLimits).toStrictEqual({
      purpose: 'api-limit',
      type: 'concurrency',
      concurrency: 1,
    })
  })
})
