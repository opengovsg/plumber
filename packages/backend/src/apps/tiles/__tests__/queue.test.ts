// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import { afterEach, describe, expect, it, vi } from 'vitest'

import tilesApp from '..'

const mocks = vi.hoisted(() => ({
  stepQueryResult: vi.fn(),
}))

vi.mock(import('@/models/step'), () => ({
  default: {
    query: vi.fn(() => ({
      findById: vi.fn(() => ({
        throwIfNotFound: mocks.stepQueryResult,
      })),
    })),
  },
}))

describe('Queue config', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('sets group ID to the file ID', async () => {
    mocks.stepQueryResult.mockResolvedValueOnce({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'findSingleRow',
      appKey: 'tiles',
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
    mocks.stepQueryResult.mockResolvedValueOnce({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'createRow',
      appKey: 'tiles',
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
      type: 'concurrency',
      concurrency: 1,
    })
  })
})
