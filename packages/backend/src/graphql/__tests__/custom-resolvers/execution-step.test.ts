import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import resolver from '@/graphql/custom-resolvers/execution-step'
import type ExecutionStep from '@/models/execution-step'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  $relatedQuery: vi.fn(),
  triggers: [
    {
      key: 'trigger1',
      getDataOutMetadata: (_: any) => ({
        stringField: 'trigger1-metadata',
      }),
    },
    {
      key: 'trigger2',
      getDataOutMetadata: (_: any) => ({
        stringField: 'trigger2-metadata',
      }),
    },
  ],
  actions: [
    {
      key: 'action1',
      getDataOutMetadata: (_: any) => ({
        stringField: 'action1-metadata',
      }),
    },
    {
      key: 'action2',
      getDataOutMetadata: (_: any) => ({
        stringField: 'action2-metadata',
      }),
    },
  ],
}))

vi.mock(import('@/models/app'), () => ({
  default: {
    findOneByKey: () => ({
      triggers: mocks.triggers,
      actions: mocks.actions,
    }),
  },
}))

describe('execution step', () => {
  let executionStep: ExecutionStep

  beforeEach(() => {
    executionStep = fromPartial<ExecutionStep>({
      $relatedQuery: mocks.$relatedQuery,
      appKey: 'testApp',
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('dataOut metadata', () => {
    it('gets metadata from the appropriate trigger', async () => {
      mocks.$relatedQuery.mockReturnValueOnce({
        appKey: 'testApp',
        key: 'trigger1',
        isTrigger: true,
        isAction: false,
      })

      const result = await resolver.dataOutMetadata(
        executionStep,
        {},
        null as unknown as Context,
      )

      expect(result).toStrictEqual({ stringField: 'trigger1-metadata' })
    })

    it('gets metadata from the appropriate action', async () => {
      mocks.$relatedQuery.mockReturnValueOnce({
        appKey: 'testApp',
        key: 'action1',
        isTrigger: false,
        isAction: true,
      })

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
            getDataOutMetadata: (_: any) => ({
              stringField: 'trigger-metadata',
            }),
          },
        ]
        mocks.actions = [
          {
            key: 'same-key',
            getDataOutMetadata: (_: any) => ({
              stringField: 'action-metadata',
            }),
          },
        ]
        mocks.$relatedQuery.mockReturnValueOnce({
          appKey: 'testApp',
          key: 'same-key',
          isTrigger,
          isAction: !isTrigger,
        })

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
        mocks.$relatedQuery.mockReturnValueOnce({
          appKey: 'testApp',
          key: 'does-not-exist',
          isTrigger,
          isAction: !isTrigger,
        })

        const result = await resolver.dataOutMetadata(
          executionStep,
          {},
          null as unknown as Context,
        )

        expect(result).toBeNull()
      },
    )

    it('should return null if appKey is different', async () => {
      mocks.$relatedQuery.mockReturnValueOnce({
        appKey: 'differentApp',
        key: 'trigger1',
        isTrigger: true,
        isAction: false,
      })

      const result = await resolver.dataOutMetadata(
        executionStep,
        {},
        null as unknown as Context,
      )

      expect(result).toBeNull()
    })
  })
})
