import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appConfig: { isDev: false },
  pair: {
    model: { modelId: 'sonnet' },
    haikuModel: { modelId: 'haiku' } as { modelId: string } | undefined,
  },
  getFeatureFlag: vi.fn(),
}))

vi.mock('@/config/app', () => ({ default: mocks.appConfig }))
vi.mock('@/helpers/pair', () => mocks.pair)
vi.mock('../posthog-client', () => ({
  posthogClient: { getFeatureFlag: mocks.getFeatureFlag },
}))

import {
  AI_BUILDER_MODEL_EXPERIMENT_FLAG,
  getAiBuilderModel,
} from '../get-ai-builder-model'

describe('getAiBuilderModel', () => {
  beforeEach(() => {
    mocks.appConfig.isDev = false
    mocks.pair.haikuModel = { modelId: 'haiku' }
    mocks.getFeatureFlag.mockReset()
  })

  it('serves Haiku to the haiku variant', async () => {
    mocks.getFeatureFlag.mockResolvedValue('haiku')

    const result = await getAiBuilderModel('user-1')

    expect(mocks.getFeatureFlag).toHaveBeenCalledWith(
      AI_BUILDER_MODEL_EXPERIMENT_FLAG,
      'user-1',
    )
    expect(result).toEqual({ variant: 'haiku', model: mocks.pair.haikuModel })
  })

  it.each([
    ['control', 'control'],
    ['an unknown variant', 'test'],
    ['an inactive flag', false],
    ['no result', undefined],
  ])('serves Sonnet for %s', async (_label, flagValue) => {
    mocks.getFeatureFlag.mockResolvedValue(flagValue)

    const result = await getAiBuilderModel('user-1')

    expect(result).toEqual({ variant: 'control', model: mocks.pair.model })
  })

  it('serves Sonnet when the flag call fails', async () => {
    mocks.getFeatureFlag.mockRejectedValue(new Error('network'))

    const result = await getAiBuilderModel('user-1')

    expect(result.variant).toBe('control')
  })

  it('serves Sonnet when the flag call times out', async () => {
    vi.useFakeTimers()
    try {
      mocks.getFeatureFlag.mockReturnValue(new Promise(() => undefined))

      const pending = getAiBuilderModel('user-1')
      await vi.advanceTimersByTimeAsync(1000)

      expect((await pending).variant).toBe('control')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [
      'Haiku is not configured',
      () => {
        mocks.pair.haikuModel = undefined
      },
    ],
    [
      'running in local dev',
      () => {
        mocks.appConfig.isDev = true
      },
    ],
  ])(
    'records no exposure when %s',
    async (_label, setup: () => void) => {
      setup()
      mocks.getFeatureFlag.mockResolvedValue('haiku')

      const result = await getAiBuilderModel('user-1')

      expect(mocks.getFeatureFlag).not.toHaveBeenCalled()
      expect(result.variant).toBe('control')
    },
  )
})
