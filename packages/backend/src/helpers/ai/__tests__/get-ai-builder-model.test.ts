import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appConfig: { isDev: false, appEnv: 'staging' },
  pair: {
    model: { modelId: 'sonnet' },
    haikuModel: { modelId: 'haiku' } as { modelId: string } | undefined,
  },
  getFeatureFlag: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  capture: vi.fn<(message: unknown) => void>(),
}))

vi.mock('@/config/app', () => ({ default: mocks.appConfig }))

vi.mock('@/helpers/pair', () => mocks.pair)

vi.mock('../posthog-client', () => ({
  posthogClient: {
    getFeatureFlag: mocks.getFeatureFlag,
    capture: mocks.capture,
  },
}))

import {
  AI_BUILDER_MODEL_EXPERIMENT_FLAG,
  getAiBuilderModel,
} from '../get-ai-builder-model'

const expectExposure = (variant: string): void => {
  expect(mocks.capture).toHaveBeenCalledExactlyOnceWith({
    distinctId: 'user-1',
    event: '$feature_flag_called',
    properties: {
      $feature_flag: AI_BUILDER_MODEL_EXPERIMENT_FLAG,
      $feature_flag_response: variant,
      [`$feature/${AI_BUILDER_MODEL_EXPERIMENT_FLAG}`]: variant,
      environment: 'staging',
    },
  })
}

describe('getAiBuilderModel', () => {
  beforeEach(() => {
    mocks.appConfig.isDev = false
    mocks.pair.haikuModel = { modelId: 'haiku' }
    mocks.getFeatureFlag.mockReset()
    mocks.capture.mockReset()
  })

  it.each([
    ['haiku', () => mocks.pair.haikuModel],
    ['control', () => mocks.pair.model],
  ])(
    'serves the %s variant and records its exposure',
    async (variant, expectedModel) => {
      mocks.getFeatureFlag.mockResolvedValue(variant)

      const result = await getAiBuilderModel('user-1')

      expect(mocks.getFeatureFlag).toHaveBeenCalledWith(
        AI_BUILDER_MODEL_EXPERIMENT_FLAG,
        'user-1',
        { sendFeatureFlagEvents: false },
      )
      expect(result).toStrictEqual({
        enrolled: true,
        variant,
        model: expectedModel(),
      })
      expectExposure(variant)
    },
  )

  it.each([
    ['an unknown variant', 'test'],
    ['an inactive flag', false],
    ['no result', undefined],
  ])('serves Sonnet unenrolled for %s', async (_label, flagValue) => {
    mocks.getFeatureFlag.mockResolvedValue(flagValue)

    const result = await getAiBuilderModel('user-1')

    expect(result).toStrictEqual({ enrolled: false, model: mocks.pair.model })
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('serves Sonnet unenrolled when the flag call fails', async () => {
    mocks.getFeatureFlag.mockRejectedValue(new Error('network'))

    const result = await getAiBuilderModel('user-1')

    expect(result.enrolled).toBe(false)
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('records no exposure when a late flag result arrives after the timeout', async () => {
    vi.useFakeTimers()

    try {
      mocks.getFeatureFlag.mockReturnValue(
        new Promise((resolve) => setTimeout(() => resolve('haiku'), 1100)),
      )

      const pending = getAiBuilderModel('user-1')
      await vi.advanceTimersByTimeAsync(1000)
      const result = await pending
      await vi.advanceTimersByTimeAsync(200)

      expect(result).toStrictEqual({ enrolled: false, model: mocks.pair.model })
      expect(mocks.capture).not.toHaveBeenCalled()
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
  ])('skips the flag when %s', async (_label, setup: () => void) => {
    setup()
    mocks.getFeatureFlag.mockResolvedValue('haiku')

    const result = await getAiBuilderModel('user-1')

    expect(mocks.getFeatureFlag).not.toHaveBeenCalled()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(result.enrolled).toBe(false)
  })
})
