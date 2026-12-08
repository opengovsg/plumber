import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import getTestExecutionSteps from '@/graphql/queries/get-test-execution-steps'
import ExecutionStep from '@/models/execution-step'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  getTestExecutionSteps:
    vi.fn<
      (typeof import('@/helpers/get-test-execution-steps'))['getTestExecutionSteps']
    >(),
}))

vi.mock(import('@/helpers/get-test-execution-steps'), () => ({
  getTestExecutionSteps: mocks.getTestExecutionSteps,
}))

const FLOW_ID = 'flow-id'

const FLOW_STEP_ROWS = [
  { id: 'step-id-1', flow_id: FLOW_ID, status: 'completed' },
  { id: 'step-id-2', flow_id: FLOW_ID, status: 'incomplete' },
  { id: 'step-id-3', flow_id: FLOW_ID, status: 'incomplete' },
  { id: 'step-id-4', flow_id: FLOW_ID, status: 'completed' },
]

const testExecutionStep = (stepId: string, isFailed: boolean) =>
  ExecutionStep.fromJson(
    { stepId, status: isFailed ? 'failure' : 'success' },
    { skipValidation: true },
  )

describe('Get test execution steps mutation', () => {
  let context: Context
  let modelQueries: QueryRecording

  beforeEach(() => {
    const res = buildExpressResponse()

    context = {
      req: res.req,
      res,
      currentUser: User.fromJson({ id: 'user-id' }, { skipValidation: true }),
      isAdminOperation: false,
    }
    modelQueries = recordModelQueries(({ statement, bindings }) => {
      if (
        statement.startsWith('select flows.*') &&
        bindings.includes(FLOW_ID)
      ) {
        return { rows: [{ id: FLOW_ID }] }
      }

      if (statement.startsWith('select steps.* from steps')) {
        return { rows: FLOW_STEP_ROWS }
      }
    })
    mocks.getTestExecutionSteps.mockResolvedValue([
      testExecutionStep('step-id-1', false),
      testExecutionStep('step-id-2', true),
      testExecutionStep('step-id-3', false),
      testExecutionStep('step-id-4', true),
    ])
  })

  afterEach(() => {
    modelQueries.restore()
  })

  it('should return all execution steps', async () => {
    const result = await getTestExecutionSteps({}, { flowId: FLOW_ID }, context)

    expect(result!.map((r) => r!.stepId)).toStrictEqual([
      'step-id-1',
      'step-id-2',
      'step-id-3',
      'step-id-4',
    ])
  })
})
