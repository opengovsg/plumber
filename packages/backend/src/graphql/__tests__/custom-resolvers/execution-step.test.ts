import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import resolver from '@/graphql/custom-resolvers/execution-step'
import ExecutionStep from '@/models/execution-step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'
import type Context from '@/types/express/context'

const STEP_ID = '9b0f5b8e-2c4a-4d43-9d0e-6a1f3c2b7e51'

const mocks = vi.hoisted(() => ({
  triggers: [
    {
      key: 'trigger1',
      getDataOutMetadata: (_: unknown) => ({
        stringField: 'trigger1-metadata',
      }),
    },
    {
      key: 'trigger2',
      getDataOutMetadata: (_: unknown) => ({
        stringField: 'trigger2-metadata',
      }),
    },
  ],
  actions: [
    {
      key: 'action1',
      getDataOutMetadata: (_: unknown) => ({
        stringField: 'action1-metadata',
      }),
    },
    {
      key: 'action2',
      getDataOutMetadata: (_: unknown) => ({
        stringField: 'action2-metadata',
      }),
    },
  ],
}))

vi.mock('@/models/app', () => ({
  default: {
    findOneByKey: () => ({
      triggers: mocks.triggers,
      actions: mocks.actions,
    }),
  },
}))

describe('execution step', () => {
  let executionStep: ExecutionStep
  let stepQueries: QueryRecording
  // The step the execution step ran, as its row.
  let stepRow: QueryResultRow

  beforeEach(() => {
    executionStep = ExecutionStep.fromJson(
      { stepId: STEP_ID, appKey: 'testApp' },
      { skipValidation: true },
    )
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      statement.startsWith('select steps.* from steps') &&
      bindings.includes(STEP_ID)
        ? { rows: [stepRow] }
        : undefined,
    )
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('dataOut metadata', () => {
    it('gets metadata from the appropriate trigger', async () => {
      stepRow = {
        id: STEP_ID,
        app_key: 'testApp',
        key: 'trigger1',
        type: 'trigger',
      }

      const result = await resolver.dataOutMetadata(
        executionStep,
        {},
        null as unknown as Context,
      )

      expect(result).toStrictEqual({ stringField: 'trigger1-metadata' })
    })

    it('gets metadata from the appropriate action', async () => {
      stepRow = {
        id: STEP_ID,
        app_key: 'testApp',
        key: 'action1',
        type: 'action',
      }

      const result = await resolver.dataOutMetadata(
        executionStep,
        {},
        null as unknown as Context,
      )

      expect(result).toStrictEqual({ stringField: 'action1-metadata' })
    })

    it.each([true, false])(
      'does not get confused between actions and triggers with the same key',
      async (isTrigger) => {
        mocks.triggers = [
          {
            key: 'same-key',
            getDataOutMetadata: (_: unknown) => ({
              stringField: 'trigger-metadata',
            }),
          },
        ]
        mocks.actions = [
          {
            key: 'same-key',
            getDataOutMetadata: (_: unknown) => ({
              stringField: 'action-metadata',
            }),
          },
        ]
        stepRow = {
          id: STEP_ID,
          app_key: 'testApp',
          key: 'same-key',
          type: isTrigger ? 'trigger' : 'action',
        }

        const result = await resolver.dataOutMetadata(
          executionStep,
          {},
          null as unknown as Context,
        )

        expect(result).toStrictEqual({
          stringField: isTrigger ? 'trigger-metadata' : 'action-metadata',
        })
      },
    )

    it.each([true, false])(
      'returns null if there is no matching action or trigger',
      async (isTrigger) => {
        stepRow = {
          id: STEP_ID,
          app_key: 'testApp',
          key: 'does-not-exist',
          type: isTrigger ? 'trigger' : 'action',
        }

        const result = await resolver.dataOutMetadata(
          executionStep,
          {},
          null as unknown as Context,
        )

        expect(result).toBeNull()
      },
    )

    it('should return null if appKey is different', async () => {
      stepRow = {
        id: STEP_ID,
        app_key: 'differentApp',
        key: 'trigger1',
        type: 'trigger',
      }

      const result = await resolver.dataOutMetadata(
        executionStep,
        {},
        null as unknown as Context,
      )

      expect(result).toBeNull()
    })
  })
})
