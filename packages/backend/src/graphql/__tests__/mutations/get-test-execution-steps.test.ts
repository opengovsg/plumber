import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import getTestExecutionSteps from '@/graphql/queries/get-test-execution-steps'
import type Context from '@/types/express/context'

const context = fromPartial<Context>({
  currentUser: {
    withAccessibleFlows: vi.fn(() => ({
      withGraphFetched: vi.fn(() => ({
        findById: vi.fn(() => ({
          throwIfNotFound: vi.fn<
            () => { id: string; steps: { id: string; status: string }[] }
          >(() => ({
            id: 'flow-id',
            steps: [
              {
                id: 'step-id-1',
                status: 'completed',
              },
              {
                id: 'step-id-2',
                status: 'incomplete',
              },
              {
                id: 'step-id-3',
                status: 'incomplete',
              },
              {
                id: 'step-id-4',
                status: 'completed',
              },
            ],
          })),
        })),
      })),
    })),
  },
})

vi.mock(import('@/helpers/get-test-execution-steps'), () => ({
  getTestExecutionSteps: vi.fn(() => [
    {
      isFailed: false,
      stepId: 'step-id-1',
    },
    {
      isFailed: true,
      stepId: 'step-id-2',
    },
    {
      isFailed: false,
      stepId: 'step-id-3',
    },
    {
      isFailed: true,
      stepId: 'step-id-4',
    },
  ]),
}))

describe('Get test execution steps mutation', () => {
  it('should return all execution steps', async () => {
    const result = await getTestExecutionSteps(
      {},
      { flowId: 'flow-id' },
      context,
    )

    expect(result!.map((r) => r!.stepId)).toStrictEqual([
      'step-id-1',
      'step-id-2',
      'step-id-3',
      'step-id-4',
    ])
  })
})
